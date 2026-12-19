"""End-to-end multi-book pipeline for Cambridge IELTS 16–20:
1. Download raw audio, word timings, and answers from TaroFlink
2. Fetch & parse official speaker-labeled audioscripts from ieltstrainingonline.com
3. Strip narration, locate keypoints, align dialogues to official speaker turns, merge tiny monologue lines
4. Slice per-sentence MP3s with bidirectional silence snapping
5. Run Codex (default: gpt-6.2-sol, high) on merged turns to pick high-frequency words & phrases
6. Write index.json, section JSONs, review.html, issues.json, and validate strictly
"""

import argparse
from concurrent.futures import ThreadPoolExecutor, as_completed
from difflib import SequenceMatcher
import html as html_lib
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
from urllib.parse import quote
import urllib.request

from build import Part, cut, read_parts
from common import (MAX_BLANKS, acoustics_file, audio_files, book_id, book_out,
                    book_raw, book_review, master_file, read_json, write_json)
from download import fetch
from group_turns import merge_section, monologue_groups
from llm_blanks import CODEX, PROMPT_TEMPLATE, apply_blanks, parse_json_array
from segment import Line, POST_BUFFER, PRE_BUFFER
from validate import validate

CACHE_ROOT = Path(__file__).resolve().parent / ".llm_cache"
UA = {"User-Agent": "Mozilla/5.0"}


def http_get_text(url: str) -> str:
    req = urllib.request.Request(url, headers=UA)
    with urllib.request.urlopen(req, timeout=20) as resp:
        return resp.read().decode("utf-8", "ignore")


def find_audioscript_url(book: int, test: int) -> str:
    # Try known direct pattern first
    direct_candidates = [
        f"https://ieltstrainingonline.com/audioscripts-cambridge-ielts-0{book}-listening-test-0{test}/",
        f"https://ieltstrainingonline.com/audioscripts-cambridge-ielts-{book}-listening-test-0{test}/",
        f"https://ieltstrainingonline.com/audio-script-cambridge-ielts-{book}-listening-test-0{test}/",
        f"https://ieltstrainingonline.com/audio-script-cambridge-ielts-0{book}-listening-test-0{test}/",
    ]
    for u in direct_candidates:
        try:
            body = http_get_text(u)
            if "PART 1" in body or "SECTION 1" in body:
                return u
        except Exception:
            pass
    # Fallback: discover from the practice page
    practice_candidates = [
        f"https://ieltstrainingonline.com/practice-cam-{book}-listening-test-0{test}-with-answer-and-audioscripts/",
        f"https://ieltstrainingonline.com/practice-cam-{book}-listening-test-0{test}-with-answer-and-transcript/",
    ]
    for pu in practice_candidates:
        try:
            body = http_get_text(pu)
            links = re.findall(r'https://ieltstrainingonline\.com/[^"\']*audioscript[^"\']*', body, re.I)
            for link in links:
                if f"{book}" in link and f"0{test}" in link:
                    return link
            if "PART 1" in body or "SECTION 1" in body:
                return pu
        except Exception:
            pass
    raise RuntimeError(f"Could not find official audioscript URL for Cam {book} Test {test}")


def parse_official_parts(raw_html: str) -> dict[int, list[dict]]:
    cleaned = re.sub(r"(?s)<(script|style).*?</\1>", "", raw_html)
    paras = [
        re.sub(r"\s+", " ", html_lib.unescape(re.sub(r"<[^>]+>", " ", x))).strip()
        for x in re.split(r"</p>|<br\s*/?>|</h\d>", cleaned)
    ]
    parts: dict[int, list[dict]] = {}
    cur = None
    for p in paras:
        if not p:
            continue
        m = re.search(r"\b(?:PART|SECTION)\s+([1-4])\b", p)
        if m and len(p) < 60:
            cur = int(m.group(1))
            parts[cur] = []
            continue
        if cur is None:
            continue
        if "Advertisements" in p and len(p) < 30:
            continue
        if p.startswith(("You will hear", "That is the end of", "Now listen", "Before you hear", "First, you have")):
            continue
        p = re.sub(r"^https?://\S+\s+", "", p)
        if p.startswith("Advertisements "):
            p = p[len("Advertisements "):]
        if re.match(r"^(?:Share this|Related|Leave a Reply|Previous|Next)", p):
            cur = None
            continue
        m_sp = re.match(r"^([A-Z]{2,}(?:\s+[A-Z]{2,})?):?\s+(.+)$", p)
        if m_sp:
            parts[cur].append({"speaker": m_sp.group(1), "text": m_sp.group(2)})
        elif parts[cur]:
            parts[cur][-1]["text"] += " " + p
    return parts


def fetch_official_turns(book: int, raw_dir: Path, force: bool = False) -> dict[str, list[dict]]:
    out_file = raw_dir / "official_turns.json"
    if out_file.is_file() and not force:
        return read_json(out_file)
    official: dict[str, list[dict]] = {}
    for test in range(1, 5):
        url = find_audioscript_url(book, test)
        body = http_get_text(url)
        parts = parse_official_parts(body)
        for sec in (1, 3):
            sid = f"t{test}s{sec}"
            turns = parts.get(sec, [])
            print(f"  [official {sid}] {len(turns)} speaker turns from {url}", flush=True)
            official[sid] = turns
    out_file.parent.mkdir(parents=True, exist_ok=True)
    write_json(out_file, official)
    return official


def _words(text: str) -> list[str]:
    return [
        "ok" if w == "okay" else w
        for w in re.findall(r"[a-z0-9']+", text.lower().replace("’", "'"))
    ]


def align_dialogue_turns(sentences: list[dict], turns: list[dict], max_dur: float = 15.0) -> list[list[int]]:
    if not turns:
        return monologue_groups(sentences, min_words=5, max_dur=14.0)
    s_words, s_owner = [], []
    for s in sentences:
        ws = _words(s["text"])
        s_words.extend(ws)
        s_owner.extend([s["index"]] * len(ws))
    t_words, t_owner = [], []
    for tid, tr in enumerate(turns):
        ws = _words(tr["text"])
        t_words.extend(ws)
        t_owner.extend([tid] * len(ws))

    sm = SequenceMatcher(None, s_words, t_words, autojunk=False)
    votes: dict[int, dict[int, int]] = {s["index"]: {} for s in sentences}
    for i, j, n in sm.get_matching_blocks():
        for k in range(n):
            si = s_owner[i + k]
            ti = t_owner[j + k]
            votes[si][ti] = votes[si].get(ti, 0) + 1

    assigned = []
    last_t = 0
    for s in sentences:
        v = votes[s["index"]]
        if v:
            valid = {ti: c for ti, c in v.items() if ti >= last_t}
            best = max((valid or v).items(), key=lambda kv: (kv[1], -kv[0]))[0]
            if best >= last_t:
                last_t = best
        assigned.append(last_t)

    raw_groups = []
    for s, ti in zip(sentences, assigned):
        if raw_groups and raw_groups[-1][0] == ti:
            raw_groups[-1][1].append(s["index"])
        else:
            raw_groups.append((ti, [s["index"]]))

    by_idx = {s["index"]: s for s in sentences}
    final_groups = []
    for _, idxs in raw_groups:
        # Recursively split any single-speaker turn > max_dur cleanly at sentence boundaries
        stack = [idxs]
        while stack:
            chunk = stack.pop(0)
            dur = by_idx[chunk[-1]]["end"] - by_idx[chunk[0]]["start"]
            if dur > max_dur and len(chunk) >= 2:
                mid_t = (by_idx[chunk[0]]["start"] + by_idx[chunk[-1]]["end"]) / 2
                best_k = min(range(1, len(chunk)), key=lambda k: abs(by_idx[chunk[k]]["start"] - mid_t))
                stack.insert(0, chunk[best_k:])
                stack.insert(0, chunk[:best_k])
            else:
                final_groups.append(chunk)
    return final_groups


def build_llm_prompt(section: dict) -> str:
    rows = []
    for s in section["sentences"]:
        kps = [b["answer"] for b in s["blanks"] if b["kind"] == "keypoint"]
        tag = f" [已有考点: {', '.join(kps)}]" if kps else ""
        rows.append(f"{s['index']}. {s['text']}{tag}")
    return PROMPT_TEMPLATE.format(lines="\n".join(rows))


def call_codex_blanks(
    book: int, sid: str, section: dict, model: str, effort: str, force: bool = False
) -> tuple[str, list, int]:
    cache_dir = CACHE_ROOT / book_id(book)
    cache_dir.mkdir(parents=True, exist_ok=True)
    cache_file = cache_dir / f"{sid}.json"
    log_file = cache_dir / f"{sid}.log"
    if cache_file.is_file() and not force:
        return sid, read_json(cache_file), 0
    prompt = build_llm_prompt(section)
    out_file = cache_dir / f"{sid}.raw.txt"
    cmd = [
        CODEX, "exec",
        "-m", model,
        "-c", f'model_reasoning_effort="{effort}"',
        "-s", "read-only",
        "--skip-git-repo-check",
        "-C", "/tmp",
        prompt,
        "-o", str(out_file),
    ]
    with open(log_file, "w", encoding="utf-8") as err:
        res = subprocess.run(cmd, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=err)
    if res.returncode != 0:
        tail = log_file.read_text(encoding="utf-8", errors="ignore")[-400:]
        raise RuntimeError(f"cam{book} {sid}: codex failed ({res.returncode}): {tail}")
    data = parse_json_array(out_file.read_text(encoding="utf-8"))
    write_json(cache_file, data)
    tokens = 0
    m = re.search(r"tokens used\s+([\d,]+)", log_file.read_text(encoding="utf-8", errors="ignore"))
    if m:
        tokens = int(m.group(1).replace(",", ""))
    return sid, data, tokens


def relative_url(path: Path, base: Path) -> str:
    return quote(Path(os.path.relpath(path.resolve(), base.resolve())).as_posix())


def write_book_review(book: int, sections: list[dict], issues_by_sid: dict, raw: Path, out: Path, review: Path):
    review.mkdir(parents=True, exist_ok=True)
    entries = []
    all_issues = []
    for sec in sections:
        sid = sec["id"]
        candidates = [raw / p for p in audio_files(sec["test"], sec["section"], book)]
        original = next((p for p in candidates if p.is_file()), candidates[0])
        sec_issues = issues_by_sid.get(sid, [])
        all_issues.extend(sec_issues)
        entries.append(dict(
            id=sid,
            title=sec["title"],
            sentences=sec["sentences"],
            original=relative_url(original, review),
            content=relative_url(out, review) + "/",
            issues=sec_issues,
        ))
    payload = json.dumps(entries, ensure_ascii=False, allow_nan=False).replace("<", "\\u003c")
    template = Path(__file__).with_name("review.html").read_text(encoding="utf-8")
    (review / "review.html").write_text(template.replace("__REVIEW_DATA__", payload), encoding="utf-8")
    write_json(review / "issues.json", all_issues)


def to_part(section: dict, raw: Path, book: int) -> Part:
    candidates = [raw / p for p in audio_files(section["test"], section["section"], book)]
    original = next((p for p in candidates if p.is_file()), candidates[0])
    lines = []
    sents = section["sentences"]
    for i, s in enumerate(sents):
        prev_end = sents[i - 1]["end"] if i > 0 else 0.0
        next_start = sents[i + 1]["start"] if i + 1 < len(sents) else s["end"] + 1.0
        clip_start = max(prev_end, s["start"] - PRE_BUFFER)
        clip_end = min(next_start, s["end"] + POST_BUFFER)
        lines.append(Line(s, [], clip_start, clip_end))
    meta = {k: section[k] for k in ("id", "test", "section", "title")}
    return Part(meta, lines, original, [])


def build_book(book: int, ffmpeg: str, model: str, effort: str, workers: int,
               skip_audio: bool = False, force_download: bool = False, force_llm: bool = False):
    bid = book_id(book)
    raw = book_raw(book)
    out = book_out(book)
    review = book_review(book)
    repo = "TaroFlink/ielts-listening-practice"

    print(f"=== [{bid}] Step 1/5: Downloading TaroFlink raw data ===", flush=True)
    for test in range(1, 5):
        fetch(repo, raw, [master_file(test, book)], force_download)
        for part in range(1, 5):
            fetch(repo, raw, [acoustics_file(test, part, book)], force_download)
            fetch(repo, raw, audio_files(test, part, book), force_download)

    print(f"=== [{bid}] Step 2/5: Fetching official speaker-labeled audioscripts ===", flush=True)
    official_turns = fetch_official_turns(book, raw, force=force_download)

    print(f"=== [{bid}] Step 3/5: Segmenting, locating keypoints, aligning speaker turns ===", flush=True)
    parts = read_parts(raw, PRE_BUFFER, POST_BUFFER, book=book)
    merged_sections: dict[str, dict] = {}
    issues_by_sid: dict[str, list] = {}
    for part in parts:
        sid = part.meta["id"]
        issues_by_sid[sid] = part.issues
        base_sec = dict(part.meta, sentences=part.sentences)
        if part.meta["section"] in (1, 3):
            groups = align_dialogue_turns(base_sec["sentences"], official_turns.get(sid, []))
        else:
            groups = monologue_groups(base_sec["sentences"], min_words=5, max_dur=14.0)
        merged = merge_section(base_sec, groups)
        merged_sections[sid] = merged
        kps = sum(1 for s in merged["sentences"] for b in s["blanks"] if b["kind"] == "keypoint")
        print(f"  [{sid}] {len(base_sec['sentences'])} -> {len(merged['sentences'])} turns/lines, {kps} keypoints", flush=True)

    print(f"=== [{bid}] Step 4/5: Running {model} ({effort}) for high-frequency blanks ===", flush=True)
    sids = [p.meta["id"] for p in parts]
    llm_results = {}
    total_tokens = 0
    with ThreadPoolExecutor(max_workers=workers) as pool:
        futs = {
            pool.submit(call_codex_blanks, book, sid, merged_sections[sid], model, effort, force_llm): sid
            for sid in sids
        }
        for fut in as_completed(futs):
            sid, data, tokens = fut.result()
            llm_results[sid] = data
            total_tokens += tokens
            print(f"  [{sid}] LLM blanked ({len(data)} lines annotated, {tokens} tokens)", flush=True)

    print(f"=== [{bid}] Step 5/5: Writing JSON, slicing audio, building review & validating ===", flush=True)
    out.mkdir(parents=True, exist_ok=True)
    if not skip_audio:
        audio_root = out / "audio"
        if audio_root.is_dir():
            shutil.rmtree(audio_root)

    metas = []
    final_sections = []
    for part in parts:
        sid = part.meta["id"]
        sec = apply_blanks(merged_sections[sid], llm_results[sid])
        write_json(out / f"{sid}.json", sec)
        if not skip_audio:
            cut(ffmpeg, to_part(sec, raw, book), out)
        final_sections.append(sec)
        blanks = [b for s in sec["sentences"] for b in s["blanks"]]
        metas.append(dict(
            part.meta,
            sentenceCount=len(sec["sentences"]),
            blankCount=len(blanks),
            keyPointCount=sum(b["kind"] == "keypoint" for b in blanks),
        ))
    write_json(out / "index.json", dict(book=bid, sections=metas))
    write_book_review(book, final_sections, issues_by_sid, raw, out, review)

    errors = validate(out, check_audio=not skip_audio, expected_book=bid)
    if errors:
        print("\n".join(errors), file=sys.stderr)
        sys.exit(1)
    tot_s = sum(m["sentenceCount"] for m in metas)
    tot_b = sum(m["blankCount"] for m in metas)
    tot_k = sum(m["keyPointCount"] for m in metas)
    print(f"=== [{bid}] COMPLETE & VALIDATED: 16 sections, {tot_s} turns/lines, {tot_b} blanks ({tot_k} keypoints), {total_tokens} LLM tokens ===")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--book", type=int, required=True, choices=[16, 17, 18, 19, 20])
    parser.add_argument("--ffmpeg", default="ffmpeg")
    parser.add_argument("--model", default="gpt-6.2-sol")
    parser.add_argument("--effort", default="high")
    parser.add_argument("--workers", type=int, default=4)
    parser.add_argument("--skip-audio", action="store_true")
    parser.add_argument("--force-download", action="store_true")
    parser.add_argument("--force-llm", action="store_true")
    args = parser.parse_args()
    build_book(
        args.book,
        ffmpeg=args.ffmpeg,
        model=args.model,
        effort=args.effort,
        workers=args.workers,
        skip_audio=args.skip_audio,
        force_download=args.force_download,
        force_llm=args.force_llm,
    )


if __name__ == "__main__":
    main()
