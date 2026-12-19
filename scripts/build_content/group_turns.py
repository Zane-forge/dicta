"""Group dialogue sentences by speaker turns (via GPT 6.1 high) and merge tiny monologue lines,
then re-slice all audio with bidirectional silence snapping and re-validate."""

import argparse
from concurrent.futures import ThreadPoolExecutor, as_completed
import json
from pathlib import Path
import re
import shutil
import subprocess
import sys

from build import Part, cut
from common import MAX_BLANKS, OUT, RAW, REVIEW, audio_files, read_json, write_json
from llm_blanks import CODEX, EFFORT, MODEL, CACHE_DIR, parse_json_array, rebuild_review
from segment import Line, POST_BUFFER, PRE_BUFFER
from validate import validate

TURN_PROMPT = """# Role & Objective
你是资深雅思听力教研专家。下面是一篇雅思听力对话（Section 1 或 Section 3）按标点切出来的句子列表（带起止秒数）。
唯一交付物：把**同一个说话人连续说的话**合并成一条“对话轮次”，输出严格 JSON 数组。

# Success Criteria & Done Definition
- 严格覆盖从 `0` 到 `{max_idx}` 的每一个句子编号，不漏、不重、按顺序连续分组（例如 `[[0, 1], [2, 3, 4], [5]]`）。
- 同一说话人连续说出的句子合并在同一个分组里（**双方说多少切多少**，绝不把同一人说的两三个短句拆成多条）。
- 仅当**同一说话人单轮持续超过约 15 秒**时，才在该轮内的自然语义停顿处拆成 2 段（每段约 8–13 秒）。
- 两人交替说话时必须在换人处分开；但若某人只是极短的 1–2 词附和（如 "Yeah." / "Right."），若它被语音识别粘在前后句里且明显属于独立换人，按真实换人切分。

<output_contract>
- 仅输出合法 JSON 二维整数数组（无任何解释或 markdown 围栏），示例：
  [[0, 1], [2, 3, 4], [5, 6]]
</output_contract>

<context>
{lines}
</context>
"""


def call_turns(sid: str, section: dict, force: bool = False) -> tuple[str, list[list[int]], int]:
    CACHE_DIR.mkdir(parents=True, exist_ok=True)
    cache_file = CACHE_DIR / f"turns_{sid}.json"
    log_file = CACHE_DIR / f"turns_{sid}.log"
    if cache_file.is_file() and not force:
        return sid, read_json(cache_file), 0
    rows = [
        f"{s['index']}. [{s['start']:.2f}-{s['end']:.2f}s] {s['text']}"
        for s in section["sentences"]
    ]
    prompt = TURN_PROMPT.format(max_idx=len(section["sentences"]) - 1, lines="\n".join(rows))
    out_file = CACHE_DIR / f"turns_{sid}.raw.txt"
    cmd = [
        CODEX, "exec",
        "-m", MODEL,
        "-c", f'model_reasoning_effort="{EFFORT}"',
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
        raise RuntimeError(f"{sid}: codex failed ({res.returncode}): {tail}")
    groups = parse_json_array(out_file.read_text(encoding="utf-8"))
    groups = normalize_groups(groups, len(section["sentences"]))
    write_json(cache_file, groups)
    tokens = 0
    m = re.search(r"tokens used\s+([\d,]+)", log_file.read_text(encoding="utf-8", errors="ignore"))
    if m:
        tokens = int(m.group(1).replace(",", ""))
    return sid, groups, tokens


def normalize_groups(groups: list, total: int) -> list[list[int]]:
    """Ensure groups strictly partition 0..total-1 in ascending contiguous order."""
    cleaned = []
    expected = 0
    for g in groups:
        if not isinstance(g, list) or not g:
            continue
        nums = [x for x in g if isinstance(x, int) and expected <= x < total]
        if not nums:
            continue
        # Fill any gap before nums[0] into the previous group or a new group
        if nums[0] > expected:
            gap = list(range(expected, nums[0]))
            if cleaned:
                cleaned[-1].extend(gap)
            else:
                cleaned.append(gap)
            expected = nums[0]
        # Force contiguous range
        end_idx = max(nums)
        cleaned.append(list(range(expected, end_idx + 1)))
        expected = end_idx + 1
    if expected < total:
        tail = list(range(expected, total))
        if cleaned:
            cleaned[-1].extend(tail)
        else:
            cleaned.append(tail)
    return cleaned


def monologue_groups(sentences: list[dict], min_words: int = 5, max_dur: float = 14.0) -> list[list[int]]:
    """Merge very short sentences (<5 words) with adjacent sentence in monologues."""
    groups: list[list[int]] = [[s["index"]] for s in sentences]
    by_idx = {s["index"]: s for s in sentences}

    def g_words(g):
        return sum(len(by_idx[i]["text"].split()) for i in g)

    def g_dur(g):
        return by_idx[g[-1]]["end"] - by_idx[g[0]]["start"]

    i = 0
    while i < len(groups):
        if g_words(groups[i]) < min_words and len(groups) > 1:
            # Prefer merging with next if first, else with whichever neighbor yields shorter total duration
            can_prev = i > 0 and (by_idx[groups[i][-1]]["end"] - by_idx[groups[i - 1][0]]["start"]) <= max_dur
            can_next = i + 1 < len(groups) and (by_idx[groups[i + 1][-1]]["end"] - by_idx[groups[i][0]]["start"]) <= max_dur
            if can_next and (not can_prev or g_dur(groups[i + 1]) <= g_dur(groups[i - 1])):
                groups[i + 1] = groups[i] + groups[i + 1]
                groups.pop(i)
                continue
            elif can_prev:
                groups[i - 1] = groups[i - 1] + groups[i]
                groups.pop(i)
                continue
        i += 1
    return groups


def merge_section(section: dict, groups: list[list[int]]) -> dict:
    sid = section["id"]
    orig = {s["index"]: s for s in section["sentences"]}
    new_sentences = []
    seq = 1
    for new_idx, idxs in enumerate(groups):
        members = [orig[i] for i in idxs]
        # Clean stray trailing narration in t2s3 last line if present
        texts = []
        offset = 0
        key_blanks = []
        freq_blanks = []
        for m in members:
            t = m["text"]
            if texts:
                offset += 1  # space separator
            for b in m["blanks"]:
                shifted = dict(
                    b,
                    charStart=b["charStart"] + offset,
                    charEnd=b["charEnd"] + offset,
                )
                if b["kind"] == "keypoint":
                    key_blanks.append(shifted)
                else:
                    freq_blanks.append(shifted)
            texts.append(t)
            offset += len(t)
        full_text = " ".join(texts)

        # Keep all keypoints first (up to MAX_BLANKS), then fill remaining slots with best frequent blanks
        chosen = []
        for b in key_blanks:
            if len(chosen) >= MAX_BLANKS:
                break
            if not any(c["charStart"] < b["charEnd"] and c["charEnd"] > b["charStart"] for c in chosen):
                chosen.append(b)
        # Prioritize multi-word phrases and longer high-value words among frequent blanks
        freq_blanks.sort(key=lambda b: (len(b["answer"].split()) > 1, len(b["answer"])), reverse=True)
        for b in freq_blanks:
            if len(chosen) >= MAX_BLANKS:
                break
            if not any(c["charStart"] < b["charEnd"] and c["charEnd"] > b["charStart"] for c in chosen):
                chosen.append(b)
        chosen.sort(key=lambda b: b["charStart"])
        for b in chosen:
            b["id"] = f"{sid}-b{seq:03d}"
            seq += 1

        new_sentences.append(dict(
            index=new_idx,
            audio=f"audio/{sid}/{new_idx:03d}.mp3",
            start=members[0]["start"],
            end=members[-1]["end"],
            text=full_text,
            blanks=chosen,
        ))
    return dict(section, sentences=new_sentences)


def to_part(section: dict, raw: Path) -> Part:
    candidates = [raw / p for p in audio_files(section["test"], section["section"])]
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


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out", type=Path, default=OUT)
    parser.add_argument("--raw", type=Path, default=RAW)
    parser.add_argument("--review", type=Path, default=REVIEW)
    parser.add_argument("--ffmpeg", default="ffmpeg")
    parser.add_argument("--workers", type=int, default=4)
    parser.add_argument("--force", action="store_true")
    args = parser.parse_args()

    index = read_json(args.out / "index.json")
    sids = [m["id"] for m in index["sections"]]
    # Snapshot pre-grouped sections in cache so re-running is idempotent
    CACHE_DIR.mkdir(parents=True, exist_ok=True)
    base_sections = {}
    for sid in sids:
        snap = CACHE_DIR / f"pregroup_{sid}.json"
        if not snap.is_file():
            write_json(snap, read_json(args.out / f"{sid}.json"))
        base_sections[sid] = read_json(snap)

    dialogue_sids = [sid for sid in sids if base_sections[sid]["section"] in (1, 3)]
    groups_map = {}
    total_tokens = 0
    with ThreadPoolExecutor(max_workers=args.workers) as pool:
        futs = {pool.submit(call_turns, sid, base_sections[sid], args.force): sid for sid in dialogue_sids}
        for fut in as_completed(futs):
            sid, groups, tokens = fut.result()
            groups_map[sid] = groups
            total_tokens += tokens
            print(f"[{sid}] {len(base_sections[sid]['sentences'])} -> {len(groups)} turns ({tokens} tokens)", flush=True)

    for sid in sids:
        if sid not in groups_map:
            groups_map[sid] = monologue_groups(base_sections[sid]["sentences"])
            print(f"[{sid}] {len(base_sections[sid]['sentences'])} -> {len(groups_map[sid])} sentences (monologue)", flush=True)

    # Clear old audio slices so stale high-index MP3s don't linger
    audio_root = args.out / "audio"
    if audio_root.is_dir():
        shutil.rmtree(audio_root)

    updated_metas = []
    updated_sections = []
    for meta in index["sections"]:
        sid = meta["id"]
        merged = merge_section(base_sections[sid], groups_map[sid])
        write_json(args.out / f"{sid}.json", merged)
        part = to_part(merged, args.raw)
        cut(args.ffmpeg, part, args.out)
        updated_sections.append(merged)
        blanks = [b for s in merged["sentences"] for b in s["blanks"]]
        updated_metas.append(dict(
            meta,
            sentenceCount=len(merged["sentences"]),
            blankCount=len(blanks),
            keyPointCount=sum(b["kind"] == "keypoint" for b in blanks),
        ))
    write_json(args.out / "index.json", dict(book="cam20", sections=updated_metas))
    rebuild_review(args.out, args.raw, args.review, updated_sections)

    errors = validate(args.out, check_audio=True)
    if errors:
        print("\n".join(errors), file=sys.stderr)
        sys.exit(1)
    print(f"Done! All 16 sections regrouped, re-sliced & validated. Dialogue turn tokens: {total_tokens}")


if __name__ == "__main__":
    main()
