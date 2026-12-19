"""Re-select `frequent` blanks for all Cam20 sections using Codex gpt-6.1-sol (high)."""

import argparse
from concurrent.futures import ThreadPoolExecutor, as_completed
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
from urllib.parse import quote

from common import MAX_BLANKS, OUT, RAW, REVIEW, audio_files, read_json, write_json
from validate import validate

CODEX = shutil.which("codex") or "/Applications/ChatGPT.app/Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS/codex"
MODEL = "gpt-6.1-sol"
EFFORT = "high"
CACHE_DIR = Path(__file__).resolve().parent / ".llm_cache"

PROMPT_TEMPLATE = """# Role & Objective
你是资深雅思听力精听教研专家。唯一交付物：为下面一篇雅思听力原文的每一句挑选适合精听训练的“高频单词或短语空位”，以严格 JSON 数组输出。

# Success Criteria & Done Definition
- 为值得练的句子挑选 1–2 个（长句最多 3 个）高价值“高频词或高频短语”空位；没有高价值词的短句/过渡句输出空数组 `[]`（宁缺毋滥，全篇目标约 45%–60% 的句子有空）。
- 每个空位的 `phrase` 必须是对应原句中**逐字完全一致的连续子串**（区分大小写，不得改写，不得包含句尾逗号/句号/问号）。
- 固定搭配和短语必须合成一个空，且控制在 **1–3 个词**（不要把 4–5 个词的半句话整段挖掉，不要顺带挖开头的 `a/an/the`）。

<instructions>
- 优先挑选：
  1. 雅思听力高频固定搭配、动词短语、常用名词短语（1–3 词，如 `marketing campaigns`、`metabolic rates`、`volunteer scheme`、`book online`、`cursive writing`、`take up`、`occurred to`）。
  2. 带连字符的常见复合词或搭配（如 `well-maintained`、`full-time`、`short-term`、`twenty-one`）。
  3. 雅思高频场景/学术核心实词（名词、核心动词、形容词，如 `association`、`stylish`、`handwriting`、`equipment`、`environment`）。
- 严禁挑选（以下一律不挖）：
  1. **专有名词**：人名、地名、机构名、品牌名、街道名（如 `Steve Wainwright`、`Elmley Town Council`、`Cambridge`）。
  2. **特殊形式**：网址、邮箱、邮编、房间/证件编号、纯数字编号（如 `bargaintickets.com`、`BA2 7AY`）。
  3. **冷门辨音拼写词**：生僻疾病名、罕见术语或仅考拼写辨音的生僻词。
  4. **功能词与口语废话**：冠词/介词/连词/代词/助动词，以及 `well/yeah/really/certainly/some/others/few/good/later/before/never/anymore/things/going/think/probably` 等低价值词。
- 若某句已标注 `[已有考点: ...]`，不要与已有考点重叠，且该句总空数（已有考点 + 新增空）不得超过 3 个。
</instructions>

<output_contract>
- 仅输出合法 JSON 数组（不要输出任何解释或 markdown 围栏），每个有空的句子输出一项（无空的句子可省略或输出 `"blanks": []`）：
  [{{"index": 0, "blanks": ["phrase1", "phrase2"]}}]
</output_contract>

<context>
{lines}
</context>
"""


def build_prompt(section: dict) -> str:
    rows = []
    for s in section["sentences"]:
        kps = [b["answer"] for b in s["blanks"] if b["kind"] == "keypoint"]
        tag = f" [已有考点: {', '.join(kps)}]" if kps else ""
        rows.append(f"{s['index']}. {s['text']}{tag}")
    return PROMPT_TEMPLATE.format(lines="\n".join(rows))


def parse_json_array(raw_text: str) -> list:
    text = raw_text.strip()
    if text.startswith("```"):
        text = re.sub(r"^```(?:json)?\s*|\s*```$", "", text, flags=re.S).strip()
    start = text.find("[")
    end = text.rfind("]")
    if start == -1 or end == -1:
        raise ValueError(f"No JSON array found in output: {text[:200]}")
    return json.loads(text[start:end + 1])


def call_codex(sid: str, section: dict, force: bool = False) -> tuple[str, list, int]:
    CACHE_DIR.mkdir(parents=True, exist_ok=True)
    cache_file = CACHE_DIR / f"{sid}.json"
    log_file = CACHE_DIR / f"{sid}.log"
    if cache_file.is_file() and not force:
        return sid, read_json(cache_file), 0
    prompt = build_prompt(section)
    out_file = CACHE_DIR / f"{sid}.raw.txt"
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
    data = parse_json_array(out_file.read_text(encoding="utf-8"))
    write_json(cache_file, data)
    tokens = 0
    m = re.search(r"tokens used\s+([\d,]+)", log_file.read_text(encoding="utf-8", errors="ignore"))
    if m:
        tokens = int(m.group(1).replace(",", ""))
    return sid, data, tokens


def find_span(text: str, phrase: str) -> tuple[int, int] | None:
    p = phrase.strip(" .,;:?!\"'()[]{}")
    if not p or len(p.split()) > 4:
        return None
    # Reject URLs/emails/obvious special codes
    if re.search(r"(@|https?://|\.(?:com|org|net|co\.uk)\b)", p, re.I):
        return None
    pat = re.compile(r"(?<!\w)" + re.escape(p) + r"(?!\w)")
    m = pat.search(text)
    if not m:
        pat_i = re.compile(r"(?<!\w)" + re.escape(p) + r"(?!\w)", re.I)
        m = pat_i.search(text)
    return m.span() if m else None


def apply_blanks(section: dict, llm_rows: list) -> dict:
    sid = section["id"]
    by_idx = {}
    for row in llm_rows:
        if isinstance(row, dict) and isinstance(row.get("index"), int):
            blanks = row.get("blanks") or []
            phrases = [b["phrase"] if isinstance(b, dict) else b for b in blanks if isinstance(b, (str, dict))]
            by_idx[row["index"]] = [p for p in phrases if isinstance(p, str)]

    seq = 1
    for s in section["sentences"]:
        text = s["text"]
        # Keep existing keypoints untouched
        kept = [b for b in s["blanks"] if b["kind"] == "keypoint"]
        for phrase in by_idx.get(s["index"], []):
            if len(kept) >= MAX_BLANKS:
                break
            span = find_span(text, phrase)
            if not span:
                continue
            a, b = span
            if any(k["charStart"] < b and k["charEnd"] > a for k in kept):
                continue
            literal = text[a:b]
            kept.append(dict(
                id="",
                kind="frequent",
                questionNo=None,
                charStart=a,
                charEnd=b,
                answer=literal,
                accepted=[],
            ))
        kept.sort(key=lambda x: x["charStart"])
        for blank in kept:
            blank["id"] = f"{sid}-b{seq:03d}"
            seq += 1
        s["blanks"] = kept
    return section


def relative_url(path: Path, base: Path) -> str:
    return quote(Path(os.path.relpath(path.resolve(), base.resolve())).as_posix())


def rebuild_review(out: Path, raw: Path, review: Path, sections: list[dict]):
    issues_path = review / "issues.json"
    all_issues = read_json(issues_path) if issues_path.is_file() else []
    by_sid = {}
    for iss in all_issues:
        by_sid.setdefault(iss.get("section"), []).append(iss)
    entries = []
    for sec in sections:
        sid = sec["id"]
        candidates = [raw / p for p in audio_files(sec["test"], sec["section"])]
        original = next((p for p in candidates if p.is_file()), candidates[0])
        entries.append(dict(
            id=sid,
            title=sec["title"],
            sentences=sec["sentences"],
            original=relative_url(original, review),
            content=relative_url(out, review) + "/",
            issues=by_sid.get(sid, []),
        ))
    payload = json.dumps(entries, ensure_ascii=False, allow_nan=False).replace("<", "\\u003c")
    template = Path(__file__).with_name("review.html").read_text(encoding="utf-8")
    (review / "review.html").write_text(template.replace("__REVIEW_DATA__", payload), encoding="utf-8")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out", type=Path, default=OUT)
    parser.add_argument("--raw", type=Path, default=RAW)
    parser.add_argument("--review", type=Path, default=REVIEW)
    parser.add_argument("--workers", type=int, default=4)
    parser.add_argument("--force", action="store_true")
    args = parser.parse_args()

    index = read_json(args.out / "index.json")
    sids = [m["id"] for m in index["sections"]]
    sections = {sid: read_json(args.out / f"{sid}.json") for sid in sids}

    total_tokens = 0
    results = {}
    with ThreadPoolExecutor(max_workers=args.workers) as pool:
        futs = {pool.submit(call_codex, sid, sections[sid], args.force): sid for sid in sids}
        for fut in as_completed(futs):
            sid, data, tokens = fut.result()
            results[sid] = data
            total_tokens += tokens
            print(f"[{sid}] done ({len(data)} annotated sentences, {tokens} tokens)", flush=True)

    updated_metas = []
    updated_sections = []
    for meta in index["sections"]:
        sid = meta["id"]
        sec = apply_blanks(sections[sid], results[sid])
        write_json(args.out / f"{sid}.json", sec)
        updated_sections.append(sec)
        blanks = [b for s in sec["sentences"] for b in s["blanks"]]
        updated_metas.append(dict(
            meta,
            sentenceCount=len(sec["sentences"]),
            blankCount=len(blanks),
            keyPointCount=sum(b["kind"] == "keypoint" for b in blanks),
        ))
    write_json(args.out / "index.json", dict(book="cam20", sections=updated_metas))
    rebuild_review(args.out, args.raw, args.review, updated_sections)

    errors = validate(args.out, check_audio=True)
    if errors:
        print("\n".join(errors), file=sys.stderr)
        sys.exit(1)
    print(f"All {len(sids)} sections updated & validated! Total tokens used: {total_tokens}")


if __name__ == "__main__":
    main()
