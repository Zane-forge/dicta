"""Build CET content from verified snapshots. Run without arguments for a batch build."""
import argparse
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
import fcntl
import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
from pathlib import Path
from tempfile import TemporaryDirectory

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))
from catalog_io import merge_rows, read_json, write_json

ROOT = HERE.parents[1]
RAW = ROOT / "raw_data/cet_verified"
OUT = ROOT / "public/content"
CACHE = HERE / "blanks_cache"
FFMPEG = shutil.which("ffmpeg") or str(Path.home() / ".local/bin/ffmpeg")
CODEX = shutil.which("codex") or "/Applications/ChatGPT.app/Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS/codex"
LAYOUT = {
    "cet4": [(7, "news"), (15, "conversation"), (25, "passage")],
    "cet6": [(8, "conversation"), (15, "passage"), (25, "lecture")],
}
LABELS = {"news": ("短篇新闻", "News Report"), "conversation": ("长对话", "Conversation"),
          "passage": ("听力篇章", "Passage"), "lecture": ("讲座与报道", "Recording")}
# Reviewed in the silence immediately before the first material announcement.
STARTS = {
    "cet4-2024-12-1": [36.86, 451.92, 864.86],
    "cet4-2024-12-2": [37.85, 444.75, 851.37],
    "cet4-2025-06-1": [41.37, 462.86, 864.29],
    "cet4-2025-06-2": [41.64, 463.65, 871.09],
    "cet4-2025-12-1": [39.76, 425.09, 816.65],
    "cet4-2025-12-2": [39.95, 470.55, 868.68],
    "cet4-2026-06-1": [39.55, 462.99, 867.18],
    "cet4-2026-06-2": [39.76, 447.42, 830.32],
    "cet6-2024-12-1": [130.23, 570.12, 976.52],
    "cet6-2024-12-2": [131.12, 553.58, 992.27],
    "cet6-2025-06-1": [52.21, 463.05, 859.48],
    "cet6-2025-06-2": [51.89, 476.50, 885.45],
    "cet6-2025-12-1": [35.47, 449.82, 833.90],
    "cet6-2025-12-2": [35.99, 464.21, 868.74],
    "cet6-2026-06-1": [36.03, 435.53, 822.93],
    "cet6-2026-06-2": [37.27, 449.90, 862.57],
}


def inspect_audio(audio):
    result = subprocess.run([FFMPEG, "-hide_banner", "-nostats", "-i", audio, "-af",
                             "silencedetect=n=-38dB:d=0.04", "-f", "null", "-"],
                            capture_output=True, text=True, check=True)
    times = re.findall(r"time=(\d+):(\d+):([\d.]+)", result.stderr)
    if not times:
        raise ValueError(f"{audio}: ffmpeg did not report decoded duration")
    h, m, sec = map(float, times[-1])
    duration = h * 3600 + m * 60 + sec
    return duration, [(float(end) - float(length), float(end)) for end, length in
            re.findall(r"silence_end: ([\d.]+) \| silence_duration: ([\d.]+)", result.stderr)]


def silences(audio):
    return inspect_audio(audio)[1]


def section_start(paper_id, part, practice, first, pauses):
    if paper_id in STARTS:
        start = STARTS[paper_id][part - 1]
        if start >= first or not any(a <= start <= b < first for a, b in pauses):
            raise ValueError(f"{paper_id} part {part}: reviewed start outside pre-announcement pause")
        return start
    # Locate the pause BEFORE the announcement, independently of Directions length.
    candidates = [(a, b) for a, b in pauses if b-a >= .4 and first-6 <= b <= first-1.45]
    if not candidates:
        raise ValueError(f"{paper_id} part {part}: review announcement boundary in STARTS")
    a, b = min(candidates, key=lambda gap: abs(gap[1] - min(first-2, max(first-4, practice))))
    return round(max(a, b-.22), 2)


def cut(audio, target, start, end):
    if start < 0 or end <= start:
        raise ValueError(f"{target}: invalid cut {start}..{end}")
    target.parent.mkdir(parents=True, exist_ok=True)
    subprocess.run([FFMPEG, "-nostdin", "-loglevel", "error", "-xerror", "-ss", str(start),
                    "-i", audio, "-t", f"{end-start:.4f}", "-map", "0:a:0", "-map_metadata", "-1",
                    "-c:a", "libmp3lame", "-q:a", "3", target], check=True)


def sentence_window(sentence, pauses):
    # Prefer a nearby quiet point on either side. Fall back to a speech buffer
    # where annotated utterances overlap or the speaker does not pause.
    start, end = sentence["start"], sentence["end"]
    def buffered(t, padding):
        target = t + padding
        lo, hi = (t - .4, t) if padding < 0 else (t, t + .45)
        points = []
        for a, b in pauses:
            left, right = max(lo, a + .015), min(hi, b - .015)
            if left <= right:
                points.append(min(max(target, left), right))
        return round(min(points, key=lambda p: abs(p - target)) if points else target, 3)

    return buffered(start, -.12), buffered(end, .15)


# These three abbreviated titles form separate source sentences. The following
# surname begins before its annotated start. Share a short buffer at the join.
TITLE_JOINS = {2: (1360.32, 1360.44), 11: (1445.077, 1445.12), 15: (1479.472, 1479.52)}


def media_window(paper_id, passage_index, s, pauses):
    a, b = sentence_window(s, pauses)
    if paper_id == "cet6-2026-06-2" and passage_index == 6:
        if s["index"] in TITLE_JOINS:
            b = TITLE_JOINS[s["index"]][1]
        if s["index"] - 1 in TITLE_JOINS:
            a = TITLE_JOINS[s["index"] - 1][0]
    return a, b


def choose_blanks(name, sentences, evidence, refresh):
    if not refresh:
        return read_json(CACHE / f"{name}.json")
    prompt = ("为四六级精听选择高频实词或固定搭配，逐字匹配，每空1–3词，每句0–3空。"
              "覆盖45%–60%的句子。每道题的依据句中至少一句有空。"
              "禁止人名地名品牌、纯数字、选项字母和单独功能词。选择小写词组。"
              '只输出合法 JSON 数组 [{"index":0,"blanks":["phrase"]}]。\n')
    prompt += "各题依据句索引：" + json.dumps(evidence) + "\n"
    prompt += "\n".join(f"{s['index']} {s['text']}" for s in sentences)
    with TemporaryDirectory() as tmp:
        feedback = ""
        for attempt in range(3):
            target = Path(tmp) / f"{attempt}.txt"
            subprocess.run([CODEX, "exec", "-m", "gpt-6.1-sol", "-c", 'model_reasoning_effort="medium"',
                            "-s", "read-only", "--skip-git-repo-check", "-C", "/tmp", "-o", target, "-"],
                           input=prompt + feedback, text=True, check=True)
            raw = target.read_text()
            try:
                rows = json.loads(raw[raw.find("["):raw.rfind("]") + 1])
                apply_blanks(name, [dict(s, blanks=[]) for s in sentences], rows, evidence)
                return rows
            except ValueError as err:
                if attempt == 2:
                    raise
                feedback = f"\n上次输出未通过校验：{err}。请重新输出完整数组。"


FUNCTION_WORDS = set("""
    a b c d an the is am are was were be been being have has had having do does did doing
    would will shall should can could may might must if then than also so nor yet because
    into up down out off through over under between among about before after during until
    since without within not who whom whose which what where when why how there here my
    your our their her his us them me him herself himself myself ourselves themselves
    yourself yourselves itself it its to of in on at by from with and or but for as that
    this those these he she i we you they
""".split())


def has_blankable_vocab(text):
    words = re.findall(r"\b[a-z][a-z'-]*\b", text)
    return any(len(w) >= 3 and w not in FUNCTION_WORDS for w in words)


def apply_blanks(sid, sentences, rows, evidence):
    covered = set()
    total = 0
    seen = set()
    if not isinstance(rows, list):
        raise ValueError(f"{sid}: expected an array")
    for row in rows:
        if not isinstance(row, dict) or not isinstance(row.get("blanks"), list) or "index" not in row:
            raise ValueError(f"{sid}: invalid blank row {row}")
        i, phrases = row["index"], row["blanks"]
        if type(i) is not int or not 0 <= i < len(sentences) or i in seen or len(phrases) > 3:
            raise ValueError(f"{sid}: invalid blank row {row}")
        seen.add(i)
        if not phrases:
            continue
        covered.add(i)
        s = sentences[i]
        for phrase in phrases:
            if not isinstance(phrase, str) or phrase != phrase.lower():
                raise ValueError(f"{sid}/{i}: expected lowercase vocabulary, got {phrase!r}")
            match = re.search(r"(?<!\w)" + re.escape(phrase) + r"(?!\w)", s["text"])
            if phrase.lower() in FUNCTION_WORDS:
                raise ValueError(f"{sid}/{i}: function word or option letter")
            if not match or not re.fullmatch(r"[A-Za-z][A-Za-z'-]*(?: [A-Za-z][A-Za-z'-]*){0,2}", phrase):
                raise ValueError(f"{sid}/{i}: invalid phrase {phrase!r}")
            a, b = match.span()
            if any(k["charStart"] < b and a < k["charEnd"] for k in s["blanks"]):
                raise ValueError(f"{sid}/{i}: overlapping blanks")
            total += 1
            s["blanks"].append(dict(id=f"{sid}-b{total:03}", kind="frequent", questionNo=None,
                                    charStart=a, charEnd=b, answer=phrase, accepted=[]))
        s["blanks"].sort(key=lambda blank: blank["charStart"])
    for number, refs in evidence.items():
        if any(has_blankable_vocab(sentences[i]["text"]) for i in refs):
            if covered.isdisjoint(refs):
                raise ValueError(f"{sid} Q{number}: missing blank in evidence {refs}")
        else:
            neighbors = {j for i in refs for j in (i - 1, i, i + 1) if 0 <= j < len(sentences)}
            if covered.isdisjoint(neighbors):
                raise ValueError(f"{sid} Q{number}: missing blank near non-blankable evidence {refs}")
    if not .40 <= len(covered)/len(sentences) <= .65:
        raise ValueError(f"{sid}: review evidence and blank coverage {len(covered)}/{len(sentences)}")
    return total


def build_question(q, mapping, sentences, paper_id, book, sid, rel):
    refs = []
    for e in sorted(q["evidence"], key=lambda e: (e["passageIndex"], e["sentenceIndex"])):
        i = mapping[paper_id, e["passageIndex"], e["sentenceIndex"]]
        s = sentences[i]
        if (s["text"], s["start"], s["end"]) != (e["text"], rel(e["startSec"]), rel(e["endSec"])):
            raise ValueError(f"{paper_id} Q{q['number']}: evidence mismatch")
        refs.append(dict(bookId=book, sectionId=sid, sentenceIndex=i))
    if not refs or set(q["options"]) != set("ABCD") or q["answer"] not in q["options"]:
        raise ValueError(f"{paper_id} Q{q['number']}: invalid choice")
    start, end = (rel(q["audio"][k]) for k in ("startSec", "endSec"))
    return dict(numbers=[q["number"]], selectCount=1, prompt=q["prompt"],
                options=[dict(key=k, text=q["options"][k]) for k in "ABCD"], answers=[q["answer"]],
                clipStart=start, clipEnd=end, clips=[dict(label="答案依据", start=start, end=end)],
                transcript=" ".join(sentences[r["sentenceIndex"]]["text"] for r in refs), trapDetail=None,
                distractors=[], sentenceRefs=refs)


def section_end(paper_id, annotated, pauses, duration):
    # The provider rounds some windows into the final answer silence.
    if annotated > duration:
        raise ValueError(f"{paper_id}: source end {annotated} exceeds decoded duration {duration}")
    endings = [b for a, b in pauses if b - a >= 2 and abs(b - annotated) <= .3]
    if len(endings) != 1:
        raise ValueError(f"{paper_id}: review final answer pause near {annotated}")
    end = max(annotated, endings[0])
    if end > duration:
        raise ValueError(f"{paper_id}: final pause ends after recording at {end}")
    return end


def build_section(stage, data, passages, windows, questions, part, kind, audio, pauses, length, start, end, args):
    exam, year, month, test = (data[k] for k in ("exam", "year", "month", "variant"))
    book = f"{exam}y{year}{month:02}"
    paper_id = data["id"]
    sid = f"t{test}s{part}"
    first, last = passages[0]["questionRange"][0], passages[-1]["questionRange"][1]
    source_end = windows[passages[-1]["questionRange"][0]]["end"]
    duration = round(end-start, 2)

    def rel(t):
        if not start <= t <= end:
            raise ValueError(f"{paper_id}/{sid}: timestamp {t} outside {start}..{end}")
        return round(t-start, 2)
    stem = f"{book}-t{test}-p{part}"
    meta = dict(id=f"{stem}-q{first}-{last}", bookId=book, bookNumber=year*100+month,
                exam=exam, year=year, month=month, variant=test, materialType=kind,
                test=test, part=part, firstQuestion=first, lastQuestion=last)
    section_audio = f"{book}/audio/{stem}.mp3"
    cuts = []
    sentences, blocks, mapping, evidence = [], [], {}, {}
    notes = []
    practice_start = windows[first]["start"]
    if start - practice_start > 5:
        notes.append(f"首篇窗口 {practice_start:.3f} 秒含 Directions，从引语前静音 {start:.2f} 秒切入")

    for n, passage in enumerate(passages, 1):
        lo, hi = passage["questionRange"]
        window = windows[lo]
        lines = passage["sentences"]
        if window["range"] != [lo, hi]:
            raise ValueError(f"{paper_id}: passagePractice range {lo}")
        passage_start = start if n == 1 else min(window["start"], lines[0]["start"])
        passage_end = end if n == len(passages) else window["end"]
        if not 0 <= window["start"] < window["end"] <= length or not start <= passage_start < passage_end <= end:
            raise ValueError(f"{paper_id}: invalid passage window {window}")
        if n > 1 and passage_start < window["start"]:
            notes.append(f"Q{lo}–{hi} 篇章从 {window['start']:.3f} 前移至首句 {passage_start:.3f} 秒")
        for s in lines:
            if not passage_start <= s["start"] < s["end"] <= passage_end:
                raise ValueError(f"{paper_id}: sentence outside passage {lo}..{hi}: {s}")
            i = len(sentences)
            mapping[paper_id, passage["index"], s["index"]] = i
            path = f"audio/{sid}/{i:03}.mp3"
            if stage:
                a, b = media_window(paper_id, passage["index"], s, pauses)
                cuts.append((stage / book / path, max(a, start), min(b, end)))
            sentences.append(dict(index=i, audio=path, start=rel(s["start"]), end=rel(s["end"]),
                                  text=s["text"], blanks=[]))
        items = [build_question(questions[j], mapping, sentences, paper_id, book, sid, rel)
                 for j in range(lo, hi+1)]
        for q in items:
            indices = [ref["sentenceIndex"] for ref in q["sentenceRefs"]]
            if not all(q["clipStart"] <= sentences[i]["start"] < sentences[i]["end"] <= q["clipEnd"] for i in indices):
                raise ValueError(f"{paper_id} Q{q['numbers'][0]}: evidence outside clip")
            evidence[q["numbers"][0]] = indices
        blocks.append(dict(kind="choice", firstQuestion=lo, lastQuestion=hi,
                           instruction=f"{LABELS[kind][1]} {n} · Questions {lo}–{hi}", promptDisplay="spoken",
                           passageAudio=dict(start=0 if n == 1 else rel(passage_start), end=rel(passage_end)), questions=items))
    name = f"{book}_{sid}"
    gap = next((a, b) for a, b in pauses if a <= start <= b)
    audit = dict(paper=paper_id, part=part, sourceStart=windows[first]["start"], start=start,
                 gap=gap, first=passages[0]["sentences"][0]["start"], end=end, sourceEnd=source_end,
                 length=length, refs=evidence, sentences=len(sentences), notes=notes)
    if args.check_cuts:
        return None, None, audit
    cache = CACHE / f"{name}.json"
    refresh = args.refresh_blanks or ((args.refresh_missing_blanks or args.blanks_only) and not cache.exists())
    rows = choose_blanks(name, sentences, evidence, refresh)
    total = apply_blanks(sid, sentences, rows, evidence)
    audit.update(blanks=total, covered=sum(bool(s["blanks"]) for s in sentences))
    if refresh:
        write_json(cache, rows)
    if args.blanks_only:
        return None, None, audit
    cut(audio, stage / "papers" / section_audio, start, end)
    for target, a, b in cuts:
        cut(audio, target, a, b)
    base = dict(id=sid, test=test, section=part, title=f"Section {'ABC'[part-1]} · {LABELS[kind][0]}")
    write_json(stage/book/f"{sid}.json", dict(base, sentences=sentences))
    write_json(stage/"papers"/book/f"{meta['id']}.json",
               dict(meta, audio=section_audio, durationSec=duration, blocks=blocks))
    return (dict(base, sentenceCount=len(sentences), blankCount=total, keyPointCount=0),
            dict(meta, kinds=["choice"], availability="available"), audit)


def catalog_sort(row):
    if row.get("exam") not in LAYOUT:
        return (0,)  # Stable sort retains the existing Cambridge order.
    if "bookNumber" in row:
        return (1, row["exam"], -row["bookNumber"], row["test"], row["part"])
    return (1, row["exam"], -row["year"], -row["month"])


def publish_rows(path, updates, order, key=None, initial=None):
    path.parent.mkdir(parents=True, exist_ok=True)
    fd = os.open(path.parent, os.O_RDONLY)
    try:
        fcntl.flock(fd, fcntl.LOCK_EX)
        data = read_json(path) if path.exists() else initial
        existing = data[key] if key else data
        merged = sorted(merge_rows(existing or [], updates), key=order)
        if key:
            data[key] = merged
        write_json(path, data if key else merged)
    finally:
        os.close(fd)


def paper_jobs(path):
    data = read_json(path)
    paper_id, exam, year, month, test = (data[k] for k in ("id","exam","year","month","variant"))
    if paper_id != f"{exam}-{year}-{month:02}-{test}" or path.stem != paper_id:
        raise ValueError(f"{path}: inconsistent paper identity")
    root = path.parent.parent
    source = root/"source"/path.name
    if hashlib.sha256(source.read_bytes()).hexdigest() != data["source"]["sourceSha256"]:
        raise ValueError(f"{source}: snapshot checksum mismatch")
    windows = {w["range"][0]: w for w in read_json(source)["passagePractice"]}
    audio = root/"audio"/f"{paper_id}.mp3"
    length, pauses = inspect_audio(audio)
    qs = {q["number"]: q for q in data["questions"]}
    numbers = [n for p in data["passages"] for n in range(p["questionRange"][0], p["questionRange"][1]+1)]
    if numbers != list(range(1,26)) or sorted(qs) != numbers or len(data["questions"]) != 25:
        raise ValueError(f"{paper_id}: incomplete question ranges")
    prev = 0
    previous_end = 0
    for part, (last, kind) in enumerate(LAYOUT[exam], 1):
        passages = [p for p in data["passages"] if prev < p["questionRange"][0] <= last]
        if passages[-1]["questionRange"][1] != last:
            raise ValueError(f"{paper_id}: part {part} boundary")
        start = section_start(paper_id, part, windows[prev+1]["start"], passages[0]["sentences"][0]["start"], pauses)
        if start < previous_end:
            raise ValueError(f"{paper_id}: section {part} overlaps previous section")
        end = section_end(paper_id, windows[passages[-1]["questionRange"][0]]["end"], pauses, length)
        previous_end = end
        yield data, passages, windows, qs, part, kind, audio, pauses, length, start, end
        prev = last


def audit_table(audits):
    yield "| 整卷 | 节 | 原窗口起点 | 引语前静音 | 裁切起点 | 正文首句 | 原窗口终点 | 裁切终点 | 节长 | 整卷时长 | 题/引用 | 句数 | 有空句/空数 |"
    yield "|" + "---|" * 13
    for r in audits:
        a, b = r["gap"]
        refs = r["refs"].values()
        blanks = f"{r['covered']}/{r['blanks']}" if "covered" in r else "待核"
        yield (f"| {r['paper']} | {r['part']} | {r['sourceStart']:.3f} | {a:.3f}–{b:.3f} | {r['start']:.2f} "
               f"| {r['first']:.2f} | {r['sourceEnd']:.3f} | {r['end']:.3f} | {r['end']-r['start']:.2f} "
               f"| {r['length']:.2f} | {len(refs)}/{sum(map(len, refs))} | {r['sentences']} | {blanks} |")


def write_audit(audits):
    verification = read_json(RAW/"verification.json")["papers"]
    by_id = {p["id"]: p for p in verification}
    counts = Counter(len(refs) for r in audits for refs in r["refs"].values())
    cached = [r for r in audits if "blanks" in r]
    blank_summary = (f"已校验 {len(cached)}/{len(audits)} 节缓存，"
                     f"共 {sum(r['covered'] for r in cached)} 个有空句、{sum(r['blanks'] for r in cached)} 个空。")
    lines = ["# 四六级听力全量核对", "", "## Section 裁切与挖空", "",
             "时间均为整卷秒数。起点取引语前静音，跳过 Directions。终点保留至末题答题静音结束。", "",
             blank_summary, "", *audit_table(audits), "", "## 篇章窗口修正", ""]
    lines.extend(f"- {r['paper']} Section {r['part']}，{note}" for r in audits for note in r["notes"])
    lines += ["", "## sentenceRefs 与跨句回退", "",
              f"{sum(counts.values())} 题共 {sum(n * count for n, count in counts.items())} 条引用。" +
              "，".join(f"{n} 句依据 {counts[n]} 题" for n in sorted(counts)) + "。", ""]
    for key in ("evidenceFallbacks", "audioWindowAdjustments"):
        lines += [f"### {key}", ""]
        for r in audits:
            for item in by_id[r["paper"]][key]:
                n = item["questionNumber"]
                if n in r["refs"]:
                    lines.append(f"- {r['paper']} Q{n}，Section {r['part']} 句索引 {r['refs'][n]}，"
                                 + json.dumps(item, ensure_ascii=False))
        lines.append("")
    report = ROOT/"review/cet/cet-all-audit.md"
    report.parent.mkdir(parents=True, exist_ok=True)
    with TemporaryDirectory(dir=report.parent) as tmp:
        staging = Path(tmp)/report.name
        staging.write_text("\n".join(lines), encoding="utf-8")
        staging.replace(report)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("inputs", type=Path, nargs="*", help="normalized JSON paths (default: all)")
    modes = parser.add_mutually_exclusive_group()
    modes.add_argument("--refresh-blanks", action="store_true", help="replace all selected caches via Codex")
    modes.add_argument("--refresh-missing-blanks", action="store_true", help="generate only missing caches via Codex")
    modes.add_argument("--check-cuts", action="store_true", help="check recordings and evidence without writing content")
    parser.add_argument("--blanks-only", action="store_true", help="fill missing caches and validate without publishing")
    parser.add_argument("--workers", type=int, default=4)
    args = parser.parse_args()
    if args.workers < 1 or (args.blanks_only and (args.refresh_blanks or args.check_cuts)):
        parser.error("invalid worker count or incompatible modes")
    available = sorted((RAW/"normalized").glob("*.json"))
    inputs = sorted({p.resolve() for p in args.inputs or available})
    if not inputs:
        parser.error("no normalized inputs")
    publish = not (args.blanks_only or args.check_cuts)
    with TemporaryDirectory(dir=OUT if publish else None) as tmp:
        stage = Path(tmp) if publish else None
        books, indexes, groups, audits = {}, {}, [], []
        with ThreadPoolExecutor(max_workers=args.workers) as pool:
            futures = []
            for path in inputs:
                for job in paper_jobs(path):
                    futures.append(pool.submit(build_section, stage, *job, args))
            for future in futures:
                index, group, audit = future.result()
                audits.append(audit)
                if publish:
                    book, exam, year, month = (group[k] for k in ("bookId","exam","year","month"))
                    level = {"cet4":"四级", "cet6":"六级"}[exam]
                    books[book] = dict(id=book, title=f"{year} 年 {month} 月{level}", path=book,
                                       exam=exam, year=year, month=month)
                    indexes.setdefault(book, []).append(index)
                    groups.append(group)
        if args.check_cuts:
            print("\n".join(audit_table(audits)))
        if publish:
            for file in stage.rglob("*"):
                if file.is_file():
                    target = OUT / file.relative_to(stage)
                    target.parent.mkdir(parents=True, exist_ok=True)
                    file.replace(target)
            for book, rows in indexes.items():
                publish_rows(OUT/book/"index.json", rows, lambda r: (r["test"], r["section"]),
                             "sections", dict(book=book, sections=[]))
            publish_rows(OUT/"papers/catalog.json", groups, catalog_sort)
            publish_rows(OUT/"catalog.json", books.values(), catalog_sort, "books", dict(books=[]))
            if {r["paper"] for r in audits} == {p["id"] for p in read_json(RAW/"verification.json")["papers"]}:
                write_audit(audits)
        print(f"{len(inputs)} 套，{len(audits)} 节，{sum(len(r['refs']) for r in audits)} 题，"
              f"{sum(r['sentences'] for r in audits)} 句")


if __name__ == "__main__":
    main()
