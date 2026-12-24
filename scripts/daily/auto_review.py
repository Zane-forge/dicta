"""23:30 automated DeepSeek review fallback with at most 1 repair round when not human-approved."""
import argparse
import json
import os
import shutil
import sys
from datetime import date, datetime, timedelta
from pathlib import Path
from urllib.request import Request, urlopen
from zoneinfo import ZoneInfo

from content import EXAMS, OPTION_COUNT, TOPICS, call
from produce import atomic_json, locked, produce, slots

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "scripts/build_content"))
from common import read_json

# 严格限制自动补救上限为 1 轮，绝不无限重试。
MAX_AUTO_REPAIR_ROUNDS = 1

REVIEW_SYSTEM_PROMPT = """You are a strict quality auditor for English listening comprehension materials (CET-4, CET-6, and IELTS).
Review ONE passage and its 3 multiple-choice questions.
Return ONLY valid JSON:
{
  "verdict": "pass" | "warn" | "fail",
  "issues": ["concise Chinese issue description if any"],
  "note": "one short Chinese summary sentence"
}

Grading criteria:
- Use "fail" ONLY for severe defects that would confuse or mislead learners:
  1) A keyed correct answer contradicts the passage or has no clear support in the passage.
  2) Two or more options are clearly equally correct, or options are duplicated/nonsensical.
  3) Wrong option count (CET-4/CET-6 must have 4 options; IELTS must have 3 options) or fewer than 3 questions.
  4) Corrupted/garbled text, non-English passage sentences, or severely broken grammar.
- Use "warn" for minor stylistic suggestions that do NOT block publishing.
- Use "pass" if the passage and all 3 questions are accurate, natural, and ready to publish.
Be fair and practical; do not fail good passages for minor stylistic preferences."""


def append_usage_line(folder: Path, entry: dict) -> None:
    calls_log = folder / "calls.jsonl"
    needs_nl = False
    if calls_log.exists() and calls_log.stat().st_size > 0:
        with calls_log.open("rb") as rf:
            rf.seek(-1, os.SEEK_END)
            needs_nl = rf.read(1) != b"\n"
    with calls_log.open("a", encoding="utf-8") as fh:
        if needs_nl:
            fh.write("\n")
        fh.write(json.dumps(entry, ensure_ascii=False) + "\n")


def post_admin_api(path: str, payload: dict) -> dict | None:
    token = os.getenv("FEEDBACK_ADMIN_TOKEN", "").strip()
    api_base = (os.getenv("DAILY_API_BASE_URL") or "http://127.0.0.1:3001").rstrip("/")
    if not token:
        return None
    req = Request(
        f"{api_base}{path}",
        data=json.dumps(payload, ensure_ascii=False).encode("utf-8"),
        headers={
            "Authorization": f"Bearer {token}",
            "Content-Type": "application/json",
        },
        method="POST",
    )
    with urlopen(req, timeout=25) as resp:
        return json.load(resp)


def review_slot(folder: Path, exam: str, topic: str) -> dict:
    key = f"{exam}-{topic}"
    slot_dir = folder / key
    material = read_json(slot_dir / "material.json")
    section = read_json(slot_dir / "section.json")
    questions = read_json(slot_dir / "questions.json")

    expected_opts = OPTION_COUNT[exam]
    hard_issues: list[str] = []
    if len(questions) != 3:
        hard_issues.append(f"题量应为 3 题，实际为 {len(questions)} 题")
    for idx, q in enumerate(questions, 1):
        if len(q.get("options", [])) != expected_opts:
            hard_issues.append(f"第 {idx} 题选项数量应为 {expected_opts} 个")

    if hard_issues:
        return {
            "exam": exam,
            "topic": topic,
            "title": material.get("title", ""),
            "verdict": "fail",
            "issues": hard_issues,
            "note": "结构校验未通过",
        }

    payload = {
        "exam": exam,
        "topic": topic,
        "title": material.get("title", ""),
        "sentences": [s.get("text", "") for s in section.get("sentences", [])],
        "questions": [
            {
                "stem": q.get("stem", ""),
                "options": q.get("options", []),
                "answerIndex": q.get("answer", 0),
                "evidenceIndex": q.get("evidenceIndex", 0),
                "explanation": q.get("explanation", ""),
            }
            for q in questions
        ],
    }

    def record_usage(metric: dict) -> None:
        append_usage_line(
            folder,
            {
                "slot": key,
                "at": datetime.now(ZoneInfo("Asia/Shanghai")).isoformat(),
                **metric,
            },
        )

    result = call("review", REVIEW_SYSTEM_PROMPT, payload, record_usage)
    verdict = result.get("verdict")
    if verdict not in ("pass", "warn", "fail"):
        verdict = "warn"
    issues = result.get("issues")
    if not isinstance(issues, list):
        issues = []
    issues = [str(x).strip() for x in issues if str(x).strip()]
    note = str(result.get("note") or "").strip()
    return {
        "exam": exam,
        "topic": topic,
        "title": material.get("title", ""),
        "verdict": verdict,
        "issues": issues,
        "note": note,
    }


def regenerate_slot(root: Path, day_obj: date, exam: str, topic: str) -> None:
    folder = root / day_obj.isoformat()
    key = f"{exam}-{topic}"
    slot_dir = folder / key
    checkpoint = folder / f".{key}.checkpoint.json"
    manuscript = folder / f".{key}.manuscript.json"
    stage_dir = folder / f".{key}.tmp"
    with locked(folder / f".{topic}.lock"):
        shutil.rmtree(slot_dir, ignore_errors=True)
        shutil.rmtree(stage_dir, ignore_errors=True)
        checkpoint.unlink(missing_ok=True)
        manuscript.unlink(missing_ok=True)
        produce(root, day_obj, exam, topic)


def run_auto_review(root: Path, day_str: str) -> dict:
    folder = root / day_str
    if not folder.is_dir():
        raise SystemExit(f"{day_str}: directory not found")

    if (folder / "approved.json").is_file():
        print(f"{day_str}: already approved, skipping AI auto-review.", flush=True)
        return {"skipped": True, "reason": "already_approved"}

    all_slots = slots()
    missing = [
        f"{exam}-{topic}"
        for exam, topic in all_slots
        if not (folder / f"{exam}-{topic}" / "material.json").is_file()
        or not (folder / f"{exam}-{topic}" / "audio.mp3").is_file()
    ]
    if missing:
        raise SystemExit(f"{day_str}: incomplete edition, missing {len(missing)} slots: {', '.join(missing[:4])}")

    model = os.getenv("DAILY_REVIEW_MODEL") or os.getenv("DAILY_MODEL") or "deepseek-flash"
    day_obj = date.fromisoformat(day_str)

    # 第 1 轮：全量 12 篇复核
    results_by_key: dict[str, dict] = {}
    for exam, topic in all_slots:
        key = f"{exam}-{topic}"
        print(f"[auto-review] round 1: {day_str} {key}", flush=True)
        results_by_key[key] = review_slot(folder, exam, topic)

    initial_failed_keys = [k for k, v in results_by_key.items() if v["verdict"] == "fail"]
    repair_attempted = False
    repaired_slots: list[str] = []

    # 若有不合格篇目，仅定向补救重生成 1 轮（绝不无限循环）
    if initial_failed_keys and MAX_AUTO_REPAIR_ROUNDS >= 1:
        repair_attempted = True
        print(
            f"[auto-review] {len(initial_failed_keys)} failed slots, running 1 repair round: {', '.join(initial_failed_keys)}",
            flush=True,
        )
        for key in initial_failed_keys:
            exam, topic = key.split("-", 1)
            repaired_slots.append(key)
            try:
                regenerate_slot(root, day_obj, exam, topic)
                results_by_key[key] = review_slot(folder, exam, topic)
            except Exception as exc:
                prev = results_by_key[key]
                err_text = str(exc)
                print(f"[auto-review] repair failed for {key}: {err_text}", file=sys.stderr, flush=True)
                results_by_key[key] = {
                    **prev,
                    "verdict": "fail",
                    "issues": [*prev.get("issues", []), f"自动补救重生成失败：{err_text}"],
                    "note": "自动补救失败，已停止重试",
                }
                # 遇到余额不足等全局 API 错误，立刻停止本轮剩余补救，避免无效报错
                if "402" in err_text or "Payment Required" in err_text:
                    break

    items = [results_by_key[f"{exam}-{topic}"] for exam, topic in all_slots]
    fail_count = sum(1 for i in items if i["verdict"] == "fail")
    warn_count = sum(1 for i in items if i["verdict"] == "warn")
    overall_verdict = "fail" if fail_count > 0 else "pass"

    auto_approved = False
    if overall_verdict == "pass":
        api_res = post_admin_api(
            f"/api/admin/daily/{day_str}/approve",
            {"approvedBy": "deepseek", "operator": model},
        )
        auto_approved = bool(api_res and api_res.get("approved"))

    if overall_verdict == "pass":
        if repair_attempted:
            summary = (
                f"初审发现 {len(initial_failed_keys)} 篇不合格，已自动定向重生成 1 轮并全部复核通过"
                f"（{warn_count} 篇轻微提示），已自动审批发布。"
                if auto_approved
                else f"初审发现 {len(initial_failed_keys)} 篇不合格，已自动定向重生成 1 轮并全部复核通过。"
            )
        else:
            summary = (
                f"12 篇全部复核通过（{warn_count} 篇轻微提示），已自动审批发布。"
                if auto_approved
                else f"12 篇全部复核通过（{warn_count} 篇轻微提示）。"
            )
    else:
        summary = (
            f"已自动补救重生成 1 轮，仍有 {fail_count} 篇不合格，已拦截发布并停止重试；"
            "次日网站将自动沿用上一天已过审的合格内容兜底。"
        )

    report = {
        "day": day_str,
        "reviewedAt": datetime.now(ZoneInfo("Asia/Shanghai")).isoformat(),
        "model": model,
        "overallVerdict": overall_verdict,
        "autoApproved": auto_approved,
        "repairAttempted": repair_attempted,
        "repairedSlots": repaired_slots,
        "summary": summary,
        "items": items,
    }
    atomic_json(folder / "ai-review.json", report)

    try:
        notify_res = post_admin_api(f"/api/admin/daily/{day_str}/notify-ai-review", {})
        print(f"[auto-review] Feishu report sent: {notify_res}", flush=True)
    except Exception as exc:
        print(f"[auto-review] Feishu report failed: {exc}", file=sys.stderr, flush=True)

    return report


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    tomorrow = datetime.now(ZoneInfo("Asia/Shanghai")).date() + timedelta(days=1)
    parser.add_argument("--day", type=date.fromisoformat, default=tomorrow)
    args = parser.parse_args()
    root = Path(
        os.getenv("DAILY_CONTENT_DIR")
        or Path(os.getenv("DB_PATH") or "server/data/dicta.sqlite").parent / "daily"
    ).resolve()
    day_str = args.day.isoformat()
    (root / day_str).mkdir(parents=True, exist_ok=True)
    with locked(root / day_str / ".auto-review.lock"):
        run_auto_review(root, day_str)


if __name__ == "__main__":
    main()
