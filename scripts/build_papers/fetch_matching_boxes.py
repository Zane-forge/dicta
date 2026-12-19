#!/usr/bin/env python3
"""Fetch and cross-verify the remaining 21 matching option boxes from Sol's verified public URLs."""

from __future__ import annotations

import html
import json
import re
import urllib.request
from pathlib import Path
from typing import Any

BOXES_PATH = Path("raw_data/matching_boxes.json")
MANIFEST_PATH = Path("raw_data/missing_groups_manifest.json")

RANGE_RE = re.compile(r"\b([A-Z])\s*[–-]\s*([A-Z])\b")
SINGLE_LETTER_RE = re.compile(r"^([A-Z])[.):]?$")
INLINE_OPTION_RE = re.compile(r"^([A-Z])(?:\s*[.):]|\s{1,4})\s*(.+)$")


def fetch_lines(url: str, cache: dict[str, list[str]]) -> list[str]:
    clean_url = url.split("#", 1)[0]
    if clean_url in cache:
        return cache[clean_url]
    req = urllib.request.Request(clean_url, headers={"User-Agent": "Mozilla/5.0"})
    raw = urllib.request.urlopen(req, timeout=20).read().decode("utf-8", "ignore")
    # Remove script/style blocks first
    raw = re.sub(r"<(script|style)[^>]*>.*?</\1>", "", raw, flags=re.I | re.S)
    # Put newlines on block/cell boundaries, keep inline tags (strong/em/span) together
    raw = re.sub(r"</?(?:p|div|tr|td|th|li|br|h[1-6]|section|article)[^>]*>", "\n", raw, flags=re.I)
    raw = re.sub(r"<[^>]+>", " ", raw)
    plain = html.unescape(raw).replace("\xa0", " ")
    lines = [re.sub(r"\s+", " ", line).strip() for line in plain.splitlines()]
    lines = [line for line in lines if line]
    cache[clean_url] = lines
    return lines


def expected_letters(instruction: str, fallback_answers: list[str]) -> list[str]:
    m = RANGE_RE.search(instruction)
    if m:
        start, end = ord(m.group(1)), ord(m.group(2))
        if start < end and end - start <= 12:
            return [chr(c) for c in range(start, end + 1)]
    hi = max(fallback_answers)
    return [chr(c) for c in range(ord("A"), ord(hi) + 1)]


def parse_box_from_lines(
    lines: list[str], first_q: int, last_q: int, letters: list[str]
) -> tuple[list[dict[str, str]] | None, str | None]:
    q_header_re = re.compile(rf"Questions?\s+{first_q}\s*[–-]\s*{last_q}\b", re.I)
    anchor_indices = [i for i, line in enumerate(lines) if q_header_re.search(line)]
    if not anchor_indices:
        # Fallback: locate 'next to (Questions) first-last'
        alt_re = re.compile(rf"next\s+to\s+(?:Questions?\s+)?{first_q}\s*[–-]\s*{last_q}\b", re.I)
        anchor_indices = [i for i, line in enumerate(lines) if alt_re.search(line)]

    for start_idx in anchor_indices:
        window = lines[start_idx : min(len(lines), start_idx + 80)]
        # Grab optional stem line (first question sentence right after header)
        lead_prompt: str | None = None
        for wline in window[1:6]:
            if wline.endswith("?") and len(wline) > 15:
                lead_prompt = wline
                break

        # Scan sequentially for letters[0], letters[1], ..., letters[-1]
        found: list[dict[str, str]] = []
        pos = 1
        target_idx = 0
        while pos < len(window) and target_idx < len(letters):
            want = letters[target_idx]
            line = window[pos]

            m_single = SINGLE_LETTER_RE.match(line)
            if m_single and m_single.group(1) == want:
                # Collect text from the next line(s) until next letter or question number
                if pos + 1 < len(window):
                    text_parts = [window[pos + 1]]
                    pos += 2
                    # Append continuation lines if they are not the next letter and not a question number
                    next_letter = letters[target_idx + 1] if target_idx + 1 < len(letters) else None
                    while pos < len(window):
                        nxt = window[pos]
                        if next_letter and (
                            SINGLE_LETTER_RE.match(nxt)
                            or re.match(rf"^{next_letter}(?:[.):]|\s)", nxt)
                        ):
                            break
                        if re.match(rf"^{first_q}\b", nxt):
                            break
                        if re.match(r"^(?:Questions?\s+\d|PART\s+\d)", nxt, re.I):
                            break
                        # Stop if we hit box footer / item heading after last letter
                        if target_idx == len(letters) - 1:
                            break
                        text_parts.append(nxt)
                        pos += 1
                    found.append({"key": want, "text": " ".join(text_parts).strip()})
                    target_idx += 1
                    continue

            m_inline = INLINE_OPTION_RE.match(line)
            if m_inline and m_inline.group(1) == want and len(m_inline.group(2)) >= 3:
                # Avoid matching "A-H" or "A, B or C" inside instruction lines
                rest = m_inline.group(2).strip()
                if not re.match(r"^[–-]\s*[A-Z]\b", rest) and not rest.startswith(","):
                    found.append({"key": want, "text": rest})
                    target_idx += 1
                    pos += 1
                    continue

            pos += 1

        if len(found) == len(letters) and all(len(o["text"]) >= 2 for o in found):
            return found, lead_prompt

    return None, None


def main() -> None:
    boxes: dict[str, Any] = json.loads(BOXES_PATH.read_text(encoding="utf-8"))
    manifest = {
        item["groupId"]: item
        for item in json.loads(MANIFEST_PATH.read_text(encoding="utf-8"))
        if item["kind"] == "matching"
    }
    cache: dict[str, list[str]] = {}

    updated = 0
    failed: list[str] = []

    for gid, entry in boxes.items():
        if entry.get("status") == "verified" and entry.get("options"):
            continue
        meta = manifest[gid]
        answers = [str(q["target_answer"]).strip().upper() for q in meta["questions"]]
        letters = expected_letters(entry["instruction"], answers)

        # Prefer ieltstrainingonline.com first, then engnovate.com
        sources = sorted(
            entry.get("sources") or [],
            key=lambda u: 0 if "ieltstrainingonline.com" in u else 1 if "engnovate.com" in u else 2,
        )
        extracted = None
        lead_prompt = None
        used_url = None
        for url in sources:
            if ".pdf" in url.lower():
                continue
            try:
                lines = fetch_lines(url, cache)
                opts, lead = parse_box_from_lines(lines, meta["firstQuestion"], meta["lastQuestion"], letters)
                if opts:
                    extracted = opts
                    lead_prompt = lead
                    used_url = url
                    break
            except Exception as exc:
                print(f"  WARN {gid} ({url}): {exc}")

        if not extracted:
            failed.append(gid)
            print(f"FAIL {gid} (wanted {letters[0]}..{letters[-1]})")
            continue

        keys = {o["key"] for o in extracted}
        missing_ans = [a for a in answers if a not in keys]
        if missing_ans:
            failed.append(gid)
            print(f"FAIL {gid}: missing answer keys {missing_ans}")
            continue

        entry["status"] = "verified"
        entry["options"] = extracted
        if lead_prompt:
            entry["leadPrompt"] = lead_prompt
        entry["notes"] = f"从 {used_url} 提取并与本机 {len(answers)} 题标准答案交叉校验通过。"
        updated += 1
        print(f"OK   {gid} ({len(extracted)} opts: {extracted[0]['key']}..{extracted[-1]['key']}) <- {used_url}")

    BOXES_PATH.write_text(json.dumps(boxes, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    verified_total = sum(1 for v in boxes.values() if v.get("status") == "verified" and v.get("options"))
    print(f"\nDone: newly extracted {updated}, failed {len(failed)}, total verified {verified_total}/{len(boxes)}")
    if failed:
        print("Failed IDs:", failed)


if __name__ == "__main__":
    main()
