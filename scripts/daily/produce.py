"""Generate tomorrow's twelve private listening drafts or record a human review."""
import argparse
import fcntl
import json
import os
import random
import re
import subprocess
import sys
import tempfile
from contextlib import contextmanager
from datetime import date, datetime, timedelta
from pathlib import Path
from types import SimpleNamespace
from urllib.request import Request, urlopen
from zoneinfo import ZoneInfo

from content import EXAMS, TOPICS, generate_questions, quiz_ok, write_passage

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "scripts/build_content"))
from blanks import COVERAGE, assign_ids, frequent, frequency
from common import read_json, write_json
from validate import check_section


def atomic_json(path, value):
    tmp = path.with_suffix(".tmp")
    write_json(tmp, value)
    tmp.replace(path)


def recent_titles(root, day, topic):
    titles = []
    for age in range(31):
        folder = root / (day - timedelta(days=age)).isoformat()
        for item in folder.glob(f"*-{topic}/material.json"):
            titles.append(read_json(item)["title"])
    return titles


def synthesize(req):
    python = os.getenv("KOKORO_PYTHON") or ROOT / "experiments/cost-dashboard/data/kokoro-venv/bin/python"
    env = dict(os.environ)
    env["KOKORO_MODEL_DIR"] = env.get("KOKORO_MODEL_DIR") or str(ROOT / "experiments/cost-dashboard/data/kokoro-models")
    env["KOKORO_THREADS"] = env.get("KOKORO_THREADS") or "1"
    result = subprocess.run([python, ROOT / "server/dialogue/kokoro_worker.py"], env=env,
                            input=json.dumps(req) + "\n", text=True, stdout=subprocess.PIPE, check=True, timeout=600)
    messages = [json.loads(s) for s in result.stdout.splitlines() if s.startswith("{")]
    out = next((m for m in messages if m.get("id") == req.get("id")), {})
    return out


CET_QUESTION_GAP_SEC = 8.0
CET_INTRO_GAP_SEC = 1.8


def append_spoken_questions(folder, passage_mp3, questions, voice, accent, passage_duration_sec):
    """For CET-4/6, synthesize spoken question stems and stitch them with answer pauses after the passage."""
    q_dir = folder / ".spoken-questions"
    q_dir.mkdir(exist_ok=True)
    spoken_lines = [
        dict(index=0, turn=0, speaker="A", text="Questions 1 to 3 are based on the passage you have just heard."),
        *[
            dict(index=i, turn=i, speaker="A", text=f"Question {i}. {q['stem']}")
            for i, q in enumerate(questions, 1)
        ],
    ]
    req = dict(
        id="daily-questions",
        outDir=str(q_dir),
        partNo=1,
        voice={"A": voice, "lang": accent},
        speed=0.84,
        minDurationSec=5,
        maxDurationSec=120,
        targetMinSec=8,
        targetMaxSec=90,
        sentences=spoken_lines,
    )
    out = synthesize(req)
    if not out.get("ok"):
        raise RuntimeError(out.get("error", "Kokoro failed on spoken questions"))

    # Stitch: passage + intro_gap + intro + 1.2s + Q1 + 8s + Q2 + 8s + Q3 + 8s
    parts = [passage_mp3]
    pauses = [CET_INTRO_GAP_SEC, 1.2, CET_QUESTION_GAP_SEC, CET_QUESTION_GAP_SEC, CET_QUESTION_GAP_SEC]
    q_clips = [q_dir / item["audio"] for item in out["sentences"]]
    if len(q_clips) != len(spoken_lines):
        raise RuntimeError("Missing spoken question clips")

    filter_inputs = ["-i", str(passage_mp3)]
    for clip in q_clips:
        filter_inputs.extend(["-i", str(clip)])

    filter_parts = []
    concat_labels = []
    # Input 0 is passage; inputs 1..4 are intro + Q1..Q3
    filter_parts.append("[0:a]aresample=24000,aformat=channel_layouts=mono[a0]")
    concat_labels.append("[a0]")
    total_added = 0.0
    for idx, (pause_sec, item) in enumerate(zip(pauses, out["sentences"]), 1):
        filter_parts.append(f"anullsrc=r=24000:cl=mono,atrim=duration={pause_sec}[s{idx}]")
        filter_parts.append(f"[{idx}:a]aresample=24000,aformat=channel_layouts=mono[a{idx}]")
        concat_labels.extend([f"[s{idx}]", f"[a{idx}]"])
        total_added += pause_sec + max(0.0, float(item.get("end", 0)) - float(item.get("start", 0)))
    # Final answer pause after Q3
    filter_parts.append(f"anullsrc=r=24000:cl=mono,atrim=duration={CET_QUESTION_GAP_SEC}[send]")
    concat_labels.append("[send]")
    total_added += CET_QUESTION_GAP_SEC

    filter_complex = ";".join(filter_parts) + f";{''.join(concat_labels)}concat=n={len(concat_labels)}:v=0:a=1[out]"
    merged_mp3 = folder / "audio-with-questions.mp3"
    subprocess.run(
        ["ffmpeg", "-y", "-v", "error", *filter_inputs, "-filter_complex", filter_complex, "-map", "[out]", "-b:a", "64k", str(merged_mp3)],
        check=True,
        timeout=120,
    )
    merged_mp3.replace(passage_mp3)
    for child in sorted(q_dir.rglob("*"), reverse=True):
        if child.is_file():
            child.unlink()
        elif child.is_dir():
            child.rmdir()
    q_dir.rmdir()
    return round(passage_duration_sec + total_added, 3)


def render(folder, draft, exam, topic):
    number = list(TOPICS).index(topic) + 1
    test = list(EXAMS).index(exam) + 1
    sid = f"t{test}s{number}"
    accent = "en-gb" if exam == "ielts" else "en-us"
    voices = {"en-us": ["af_heart", "af_bella", "am_michael", "am_fenrir"],
              "en-gb": ["bf_emma", "bf_isabella", "bm_george", "bm_lewis"]}
    voice = random.choice(voices[accent])
    lines = [dict(index=i, turn=0, speaker="A", text=s) for i, s in enumerate(draft["sentences"])]
    req = dict(id="daily", outDir=str(folder), partNo=number, voice={"A": voice, "lang": accent},
               speed=0.80, minDurationSec=120, maxDurationSec=180, targetMinSec=125, targetMaxSec=174, sentences=lines)
    out = synthesize(req)
    if not out.get("ok"):
        error = out.get("error", "Kokoro returned no audio")
        duration = re.search(r"duration ([0-9.]+)s outside allowed", error, re.I)
        if not duration:
            raise RuntimeError(error)
        seconds = float(duration[1])
        req["speed"] *= 0.86 if seconds < 120 else 1.14
        out = synthesize(req)
        if not out.get("ok"):
            raise RuntimeError(out.get("error", "Kokoro returned no audio"))
    if not 120 <= out["durationSec"] <= 180:
        raise ValueError("Audio duration outside 120–180 seconds")
    (folder / out["audio"]).rename(folder / "audio.mp3")
    sentences = [dict(**timing, text=line["text"], blanks=[]) for timing, line in zip(out["sentences"], lines, strict=True)]
    clip_dir = folder / "audio" / sid
    clip_dir.mkdir(parents=True)
    for sentence in sentences:
        clip = clip_dir / f"{sentence['index']:03d}.mp3"
        (folder / sentence["audio"]).rename(clip)
        sentence.update(audio=str(clip.relative_to(folder)), start=round(sentence["start"], 2),
                        end=round(sentence["end"], 2))
    (folder / "clips").rmdir()
    for n, question in enumerate(draft["questions"], 1):
        sent = sentences[question["evidenceIndex"]]
        phrase = question["phrase"]
        start = sent["text"].index(phrase)
        sent["blanks"].append(dict(kind="keypoint", questionNo=n, charStart=start,
                                   charEnd=start + len(phrase), answer=phrase, accepted=[]))
    wrapped = [SimpleNamespace(sentence=s) for s in sentences]
    frequent(wrapped, frequency(wrapped), COVERAGE)
    assign_ids(sid, wrapped)
    section = dict(id=sid, test=test, section=number, title=draft["title"], sentences=sentences)
    errors = []
    check_section(section, sid, None, folder, True, set(), set(), errors)
    if errors:
        raise ValueError(", ".join(errors))
    write_json(folder / "section.json", section)
    write_json(folder / "questions.json", draft["questions"])
    duration_sec = out["durationSec"]
    if exam in ("cet4", "cet6"):
        duration_sec = append_spoken_questions(folder, folder / "audio.mp3", draft["questions"], voice, accent, duration_sec)
    return dict(durationSec=duration_sec, voice=voice, accent=accent, sectionId=sid)


def produce(root, day, exam, topic):
    folder = root / day.isoformat()
    key = f"{exam}-{topic}"
    dest = folder / key
    if dest.exists():
        return
    checkpoint = folder / f".{key}.json"
    manuscript = folder / f".{key}.passage.json"
    if not checkpoint.exists():
        log_path = folder / "calls.jsonl"

        def record_usage(metric):
            with log_path.open("a+b") as log:
                log.seek(0, os.SEEK_END)
                if log.tell() > 0:
                    log.seek(-1, os.SEEK_END)
                    if log.read(1) != b"\n":
                        log.write(b"\n")
                line = json.dumps(dict(exam=exam, topic=topic, **metric), ensure_ascii=False) + "\n"
                log.write(line.encode("utf-8"))
                log.flush()

        if not manuscript.exists():
            draft = write_passage(exam, TOPICS[topic], day.isoformat(), recent_titles(root, day, topic), record_usage)
            atomic_json(manuscript, draft)
        passage = read_json(manuscript)
        questions = generate_questions(exam, TOPICS[topic], passage, record_usage)
        atomic_json(checkpoint, dict(passage, questions=questions))
    draft = read_json(checkpoint)
    with tempfile.TemporaryDirectory(dir=folder, prefix=f".{topic}-") as tmp:
        stage = Path(tmp) / topic
        stage.mkdir()
        try:
            audio = render(stage, draft, exam, topic)
        except ValueError:
            checkpoint.unlink(missing_ok=True)
            manuscript.unlink(missing_ok=True)
            raise
        except RuntimeError as exc:
            if "duration" in str(exc).lower():
                checkpoint.unlink(missing_ok=True)
                manuscript.unlink(missing_ok=True)
            raise
        write_json(stage / "material.json", dict(day=day.isoformat(), exam=exam, topic=topic, title=draft["title"],
                                                  summary=(draft.get("summary") or "").strip(),
                                                  difficulty=EXAMS[exam][0], status="draft", **audio))
        stage.rename(dest)
    checkpoint.unlink(missing_ok=True)
    manuscript.unlink(missing_ok=True)


def approve(folder, key):
    path = folder / key / "material.json"
    material = read_json(path)
    questions = read_json(path.with_name("questions.json"))
    section = read_json(path.with_name("section.json"))
    errors = []
    check_section(section, material["sectionId"], None, path.parent, True, set(), set(), errors)
    if errors or not path.with_name("audio.mp3").is_file():
        raise ValueError(", ".join(errors) or "Missing full audio")
    quiz_ok(questions, [s["text"] for s in section["sentences"]], material.get("exam", "ielts"))
    for n, question in enumerate(questions, 1):
        blanks = section["sentences"][question["evidenceIndex"]]["blanks"]
        if not any(b["questionNo"] == n and b["answer"] == question["phrase"] for b in blanks):
            raise ValueError("Edited evidence no longer matches the section blanks")
    material["status"] = "approved"
    atomic_json(path, material)
    items = []
    for exam, topic in slots():
        meta = folder / f"{exam}-{topic}" / "material.json"
        if meta.exists():
            item = read_json(meta)
            if item["status"] == "approved":
                items.append(item)
    if len(items) == len(EXAMS) * len(TOPICS):
        atomic_json(folder / "approved.json", dict(day=folder.name, items=items))


MODEL_PRICING_CNY_PER_M = {
    # (off_peak_hit, off_peak_miss, off_peak_out, peak_hit, peak_miss, peak_out)
    "deepseek-flash": (0.02, 1.0, 4.0, 0.04, 2.0, 8.0),
    "deepseek-v4-pro": (0.15, 4.5, 13.5, 0.30, 9.0, 27.0),
}


def summarize_usage(folder):
    log = folder / "calls.jsonl"
    if not log.is_file():
        return None
    by_model = {}
    skipped_lines = 0
    for raw in log.read_text(encoding="utf-8", errors="replace").splitlines():
        if not raw.strip():
            continue
        try:
            row = json.loads(raw)
        except json.JSONDecodeError:
            skipped_lines += 1
            continue
        if not isinstance(row, dict):
            skipped_lines += 1
            continue
        usage = row.get("usage") if isinstance(row.get("usage"), dict) else {}
        base_url = str(row.get("baseUrl") or "https://api.deepseek.com").rstrip("/")
        model = str(row.get("model") or "unknown")
        is_official = base_url == "https://api.deepseek.com"
        bucket_key = model if is_official else f"{model} ({base_url})"
        try:
            hit = int(usage.get("prompt_cache_hit_tokens") or 0)
            miss_raw = usage.get("prompt_cache_miss_tokens")
            if miss_raw is None:
                miss = int(usage.get("prompt_tokens") or 0) - hit
            else:
                miss = int(miss_raw)
            out = int(usage.get("completion_tokens") or 0)
        except (TypeError, ValueError):
            skipped_lines += 1
            continue
        bucket = by_model.setdefault(bucket_key, dict(calls=0, hit=0, miss=0, out=0, official=is_official, model=model))
        bucket["calls"] += 1
        bucket["hit"] += max(0, hit)
        bucket["miss"] += max(0, miss)
        bucket["out"] += max(0, out)
    if not by_model and not skipped_lines:
        return None
    total_off_peak = 0.0
    total_peak = 0.0
    has_unpriced = False
    for stats in by_model.values():
        rates = MODEL_PRICING_CNY_PER_M.get(stats["model"]) if stats["official"] else None
        if rates is None:
            stats["offPeakCny"] = None
            stats["peakCny"] = None
            has_unpriced = True
            continue
        off_peak = (stats["hit"] * rates[0] + stats["miss"] * rates[1] + stats["out"] * rates[2]) / 1_000_000
        peak = (stats["hit"] * rates[3] + stats["miss"] * rates[4] + stats["out"] * rates[5]) / 1_000_000
        stats["offPeakCny"] = round(off_peak, 4)
        stats["peakCny"] = round(peak, 4)
        total_off_peak += off_peak
        total_peak += peak
    return dict(
        byModel=by_model,
        offPeakCny=None if has_unpriced else round(total_off_peak, 4),
        peakCny=None if has_unpriced else round(total_peak, 4),
        pricedOffPeakCny=round(total_off_peak, 4),
        pricedPeakCny=round(total_peak, 4),
        hasUnpriced=has_unpriced,
        skippedLines=skipped_lines,
    )


def format_usage_markdown(summary):
    if not summary:
        return []
    lines = ["## 生成消耗与成本估算", ""]
    for model, s in summary["byModel"].items():
        total_in = s["hit"] + s["miss"]
        hit_pct = (s["hit"] / total_in * 100) if total_in else 0.0
        if s["offPeakCny"] is None:
            cost_text = "未配置单价（仅统计 Token）"
        else:
            cost_text = f"预估 ¥{s['offPeakCny']:.4f}（空闲半价）/ ¥{s['peakCny']:.4f}（高峰）"
        lines.append(
            f"- `{model}`：调用 {s['calls']} 次｜输入 {total_in:,} tokens（缓存命中 {hit_pct:.1f}%）｜"
            f"输出 {s['out']:,} tokens｜{cost_text}"
        )
    if summary.get("skippedLines"):
        lines.append(f"- 注意：已跳过 {summary['skippedLines']} 条残缺的调用日志记录。")
    lines.append("")
    return lines


def review_sheet(folder):
    sections = []
    usage_lines = format_usage_markdown(summarize_usage(folder))
    for exam, topic in slots():
        key = f"{exam}-{topic}"
        path = folder / key / "material.json"
        if not path.exists():
            continue
        meta = read_json(path)
        sentences = read_json(path.with_name("section.json"))["sentences"]
        questions = read_json(path.with_name("questions.json"))
        minutes, seconds = divmod(round(meta["durationSec"]), 60)
        summary_line = f"> 卡片副标题：{meta['summary']}" if meta.get("summary") else ""
        sections.extend([f"## {exam.upper()} · {TOPICS[topic]} · {meta['title']}", "",
                         *([summary_line, ""] if summary_line else []),
                         f"[试听全文]({key}/audio.mp3) · {minutes} 分 {seconds:02d} 秒", "",
                         " ".join(s["text"] for s in sentences), ""])
        for n, q in enumerate(questions, 1):
            evidence = sentences[q["evidenceIndex"]]
            options = "　".join(f"{letter}. {option}" for letter, option in zip("ABCD", q["options"]))
            sections.extend([f"**{n}. {q['stem']}**", "", options, "",
                             f"答案 {chr(65 + q['answer'])}。{q['explanation']}",
                             f"[依据句]({key}/{evidence['audio']}) “{evidence['text']}”", ""])
    return "\n".join([f"# {folder.name} 每日素材审稿单", "", *usage_lines, *sections])


def slots(exam=None, topic=None):
    return [(e, t) for e in EXAMS for t in TOPICS if (not exam or e == exam) and (not topic or t == topic)]


@contextmanager
def locked(path):
    with path.open("a") as handle:
        fcntl.flock(handle, fcntl.LOCK_EX)
        yield


def record_review(folder, key, action):
    with locked(folder / ".review.lock"):
        if action == "approve":
            approve(folder, key)
        else:
            archive = folder / ".rejected"
            archive.mkdir(exist_ok=True)
            (folder / "approved.json").unlink(missing_ok=True)
            (folder / key).rename(archive / f"{key}-{datetime.now().timestamp()}")
            (folder / f".{key}.json").unlink(missing_ok=True)
            (folder / f".{key}.passage.json").unlink(missing_ok=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=["generate", "review", "cost", "approve", "reject"], nargs="?", default="generate")
    tomorrow = datetime.now(ZoneInfo("Asia/Shanghai")).date() + timedelta(days=1)
    parser.add_argument("--day", type=date.fromisoformat, default=tomorrow)
    parser.add_argument("--topic", choices=TOPICS)
    parser.add_argument("--exam", choices=EXAMS)
    args = parser.parse_args()
    root = Path(os.getenv("DAILY_CONTENT_DIR") or Path(os.getenv("DB_PATH") or "server/data/dicta.sqlite").parent / "daily").resolve()
    folder = root / args.day.isoformat()
    folder.mkdir(parents=True, exist_ok=True)
    if args.action == "cost":
        summary = summarize_usage(folder)
        if not summary:
            print(f"{folder.name}: 暂无调用记录")
            return
        print("\n".join(format_usage_markdown(summary)).strip())
        return
    if args.action == "review":
        with locked(folder / ".review.lock"):
            print(review_sheet(folder))
        return
    if args.action != "generate":
        if not args.topic or not args.exam:
            parser.error("--exam and --topic are required for review")
        with locked(folder / f".{args.topic}.lock"):
            record_review(folder, f"{args.exam}-{args.topic}", args.action)
        return
    failures = []
    for exam, topic in slots(args.exam, args.topic):
        print(f"{args.day} {exam}-{topic}", flush=True)
        try:
            # Serialize writers for the same theme so each exam sees the other editions' titles.
            with locked(folder / f".{topic}.lock"):
                produce(root, args.day, exam, topic)
        except Exception as exc:
            print(f"{exam}-{topic}: {exc}", file=sys.stderr, flush=True)
            failures.append(f"{exam}-{topic}")
    if failures:
        raise SystemExit("Failed topics: " + ", ".join(failures))
    if not args.exam and not args.topic:
        notify_api_if_complete(folder)
    print(folder)


def notify_api_if_complete(folder):
    completed = sum(
        1
        for exam, topic in slots()
        if (folder / f"{exam}-{topic}" / "material.json").is_file()
        and (folder / f"{exam}-{topic}" / "audio.mp3").is_file()
    )
    if completed < len(EXAMS) * len(TOPICS):
        return
    token = os.getenv("FEEDBACK_ADMIN_TOKEN", "").strip()
    api_base = (os.getenv("DAILY_API_BASE_URL") or "http://127.0.0.1:3001").rstrip("/")
    if not token:
        return
    try:
        req = Request(
            f"{api_base}/api/admin/daily/{folder.name}/notify",
            data=json.dumps({}).encode("utf-8"),
            headers={
                "Authorization": f"Bearer {token}",
                "Content-Type": "application/json",
            },
            method="POST",
        )
        with urlopen(req, timeout=20) as resp:
            res = json.load(resp)
            print(f"Feishu notify ({folder.name}): {res}", flush=True)
    except Exception as exc:
        print(f"Feishu notify failed ({folder.name}): {exc}", file=sys.stderr, flush=True)


if __name__ == "__main__":
    main()
