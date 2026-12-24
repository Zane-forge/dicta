"""Regression checks for edition identity, review gates and resumable generation."""
from datetime import date
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

import content
import produce

DAY = date(2027, 1, 5)
LINES = ["The driver chose the north gate.", "Only red cups were left.", "There were six empty seats."]
QUESTIONS_4 = [
    dict(stem=f"What did the speaker mention in part {i + 1}?", options=["One", "Two", "Three", "Four"],
         answer=i, evidenceIndex=i, phrase=phrase, explanation="原文依据")
    for i, phrase in enumerate(["north gate", "red cups", "six empty seats"])
]
QUESTIONS_3 = [
    dict(stem=f"What did the speaker mention in part {i + 1}?", options=["One", "Two", "Three"],
         answer=i, evidenceIndex=i, phrase=phrase, explanation="原文依据")
    for i, phrase in enumerate(["north gate", "red cups", "six empty seats"])
]
DRAFT = dict(
    title="The morning trip",
    summary="A quick morning trip to the north gate.",
    sentences=LINES,
    questions=QUESTIONS_3,
)


def fake_audio(req):
    folder = Path(req["outDir"])
    (folder / "clips").mkdir(exist_ok=True)
    (folder / "combined.mp3").touch()
    timings = []
    for i in range(len(req["sentences"])):
        clip = f"clips/{i}.mp3"
        (folder / clip).touch()
        timings.append(dict(index=i, start=i * 40, end=(i + 1) * 40, audio=clip))
    return dict(ok=True, audio="combined.mp3", durationSec=120, sentences=timings)


class DailyTests(unittest.TestCase):
    def test_twelve_independent_slots_and_review(self):
        def fake_questions(exam, theme, draft, usage):
            return QUESTIONS_4 if exam in ("cet4", "cet6") else QUESTIONS_3

        with TemporaryDirectory() as tmp, patch.object(produce, "write_passage", return_value=DRAFT) as llm, \
                patch.object(produce, "generate_questions", side_effect=fake_questions), \
                patch.object(produce, "synthesize", side_effect=fake_audio) as tts, \
                patch.object(produce, "append_spoken_questions", side_effect=lambda f, p, q, v, a, d: d + 30):
            root = Path(tmp)
            folder = root / DAY.isoformat()
            folder.mkdir()
            for exam, topic in produce.slots():
                produce.produce(root, DAY, exam, topic)
                produce.produce(root, DAY, exam, topic)
                self.assertFalse((folder / "approved.json").exists())
                produce.approve(folder, f"{exam}-{topic}")
            manifest = produce.read_json(folder / "approved.json")
            self.assertEqual(len(produce.slots("cet6")), 4)
            self.assertEqual(len({i["sectionId"] for i in manifest["items"]}), 12)
            self.assertEqual({(i["exam"], i["topic"]) for i in manifest["items"]}, set(produce.slots()))
            self.assertTrue(all(i["summary"] == DRAFT["summary"] for i in manifest["items"]))
            self.assertEqual((llm.call_count, tts.call_count), (12, 12))
            self.assertIn(DRAFT["title"], produce.recent_titles(root, date(2027, 2, 4), "tech"))
            self.assertEqual(produce.recent_titles(root, date(2027, 2, 5), "tech"), [])
            produce.record_review(folder, "cet4-tech", "reject")
            self.assertFalse((folder / "approved.json").exists())
            self.assertFalse((folder / "cet4-tech").exists())
            self.assertTrue((folder / "cet6-tech").exists())

    def test_failed_audio_resumes_from_checked_text(self):
        with TemporaryDirectory() as tmp, patch.object(produce, "write_passage", return_value=DRAFT) as llm, \
                patch.object(produce, "generate_questions", return_value=QUESTIONS_3):
            root = Path(tmp)
            folder = root / DAY.isoformat()
            folder.mkdir()
            with patch.object(produce, "synthesize", return_value=dict(ok=False, error="worker offline")):
                with self.assertRaisesRegex(RuntimeError, "offline"):
                    produce.produce(root, DAY, "ielts", "tech")
            self.assertFalse((folder / "ielts-tech").exists())
            with patch.object(produce, "synthesize", side_effect=fake_audio):
                produce.produce(root, DAY, "ielts", "tech")
            self.assertEqual(llm.call_count, 1)

    def test_generate_questions_runs_quiz_and_review_without_blind_gate(self):
        stages = []
        def answer(stage, prompt, data, usage):
            stages.append(stage)
            if stage == "review":
                return {"pass": True}
            if stage == "quiz":
                return {"questions": QUESTIONS_4}
            raise AssertionError(f"Unexpected stage: {stage}")

        with patch.object(content, "call", side_effect=answer), patch.object(content.random, "shuffle"):
            questions = content.generate_questions("cet4", "校园与生活", DRAFT, [])
        self.assertEqual(questions, QUESTIONS_4)
        self.assertEqual(stages, ["quiz", "review"])

    def test_exam_prompts_and_chronological_quiz_check(self):
        for exam in content.EXAMS:
            pack = content.EXAM_PROMPTS[exam]
            for key in ("write", "quiz", "review_passage", "review_quiz"):
                self.assertTrue(pack[key].strip())
            self.assertIn("FEW-SHOT", pack["write"])
            self.assertIn("FEW-SHOT", pack["quiz"])
        content.quiz_ok(QUESTIONS_4, LINES, "cet4")
        content.quiz_ok(QUESTIONS_4, LINES, "cet6")
        content.quiz_ok(QUESTIONS_3, LINES, "ielts")
        with self.assertRaisesRegex(ValueError, "Expected 4 English options"):
            content.quiz_ok(QUESTIONS_3, LINES, "cet4")
        out_of_order = [QUESTIONS_3[1], QUESTIONS_3[0], QUESTIONS_3[2]]
        with self.assertRaisesRegex(ValueError, "chronological"):
            content.quiz_ok(out_of_order, LINES, "ielts")

    def test_passage_summary_word_limit(self):
        long_lines = [" ".join(["word"] * 15) for _ in range(20)]
        content.passage_ok(dict(title="Test", summary="Eight crisp English words for a card subtitle.", sentences=long_lines))
        with self.assertRaisesRegex(ValueError, "maximum 8 words"):
            content.passage_ok(dict(
                title="Test",
                summary="This summary has nine English words which is too long.",
                sentences=long_lines,
            ))
        with self.assertRaisesRegex(ValueError, "Missing English summary"):
            content.passage_ok(dict(title="Test", summary="中文总结不行", sentences=long_lines))

    def test_usage_cost_summary(self):
        with TemporaryDirectory() as tmp:
            folder = Path(tmp)
            (folder / "calls.jsonl").write_text(
                '{"model":"deepseek-flash","usage":{"prompt_cache_hit_tokens":50000,"prompt_cache_miss_tokens":100000,"completion_tokens":50000}}\n'
                '{"model":"custom-model","usage":{"prompt_cache_hit_tokens":0,"prompt_cache_miss_tokens":100000,"completion_tokens":20000}}\n'
                '{"broken json\n',
                encoding="utf-8",
            )
            summary = produce.summarize_usage(folder)
            self.assertIsNotNone(summary)
            self.assertEqual(summary["skippedLines"], 1)
            self.assertAlmostEqual(summary["byModel"]["deepseek-flash"]["offPeakCny"], 0.301, places=3)
            self.assertIsNone(summary["byModel"]["custom-model"]["offPeakCny"])
            self.assertIsNone(summary["offPeakCny"])
            md = "\n".join(produce.format_usage_markdown(summary))
            self.assertIn("未配置单价", md)
            self.assertIn("已跳过 1 条残缺", md)

    def test_validation_error_clears_checkpoint_for_regeneration(self):
        with TemporaryDirectory() as tmp, patch.object(produce, "write_passage", return_value=DRAFT) as llm, \
                patch.object(produce, "generate_questions", return_value=QUESTIONS_3), \
                patch.object(produce, "render", side_effect=ValueError("boilerplate phrase")):
            root = Path(tmp)
            folder = root / DAY.isoformat()
            folder.mkdir()
            with self.assertRaisesRegex(ValueError, "boilerplate"):
                produce.produce(root, DAY, "ielts", "campus")
            self.assertFalse((folder / ".ielts-campus.json").exists())
            self.assertFalse((folder / ".ielts-campus.passage.json").exists())
            self.assertEqual(llm.call_count, 1)

    def test_auto_review_repairs_once_and_approves(self):
        import json
        import auto_review

        with TemporaryDirectory() as tmp:
            root = Path(tmp)
            day_str = DAY.isoformat()
            folder = root / day_str
            for exam, topic in produce.slots():
                slot = folder / f"{exam}-{topic}"
                slot.mkdir(parents=True, exist_ok=True)
                (slot / "material.json").write_text(json.dumps({"title": f"{exam}-{topic}"}), encoding="utf-8")
                (slot / "audio.mp3").write_bytes(b"mp3")

            repaired = set()

            def fake_review(_folder, exam, topic):
                key = f"{exam}-{topic}"
                if key == "cet4-campus" and key not in repaired:
                    return {"exam": exam, "topic": topic, "title": key, "verdict": "fail", "issues": ["选项数量不对"], "note": ""}
                return {"exam": exam, "topic": topic, "title": key, "verdict": "pass", "issues": [], "note": "ok"}

            def fake_regen(_root, _day, exam, topic):
                repaired.add(f"{exam}-{topic}")

            api_calls = []

            def fake_api(path, payload):
                api_calls.append((path, payload))
                return {"approved": True} if path.endswith("/approve") else {"sent": True}

            with patch.object(auto_review, "review_slot", side_effect=fake_review), \
                    patch.object(auto_review, "regenerate_slot", side_effect=fake_regen) as regen_mock, \
                    patch.object(auto_review, "post_admin_api", side_effect=fake_api):
                report = auto_review.run_auto_review(root, day_str)

            self.assertEqual(report["overallVerdict"], "pass")
            self.assertTrue(report["autoApproved"])
            self.assertTrue(report["repairAttempted"])
            self.assertEqual(report["repairedSlots"], ["cet4-campus"])
            self.assertEqual(regen_mock.call_count, 1)
            self.assertEqual([p for p, _ in api_calls], [
                f"/api/admin/daily/{day_str}/approve",
                f"/api/admin/daily/{day_str}/notify-ai-review",
            ])

    def test_auto_review_stops_after_one_repair_round_on_persistent_fail(self):
        import json
        import auto_review

        with TemporaryDirectory() as tmp:
            root = Path(tmp)
            day_str = DAY.isoformat()
            folder = root / day_str
            for exam, topic in produce.slots():
                slot = folder / f"{exam}-{topic}"
                slot.mkdir(parents=True, exist_ok=True)
                (slot / "material.json").write_text(json.dumps({"title": f"{exam}-{topic}"}), encoding="utf-8")
                (slot / "audio.mp3").write_bytes(b"mp3")

            def fake_review(_folder, exam, topic):
                key = f"{exam}-{topic}"
                if key == "cet6-tech":
                    return {"exam": exam, "topic": topic, "title": key, "verdict": "fail", "issues": ["答案矛盾"], "note": ""}
                return {"exam": exam, "topic": topic, "title": key, "verdict": "pass", "issues": [], "note": "ok"}

            api_calls = []

            def fake_api(path, payload):
                api_calls.append((path, payload))
                return {"sent": True}

            with patch.object(auto_review, "review_slot", side_effect=fake_review), \
                    patch.object(auto_review, "regenerate_slot") as regen_mock, \
                    patch.object(auto_review, "post_admin_api", side_effect=fake_api):
                report = auto_review.run_auto_review(root, day_str)

            self.assertEqual(report["overallVerdict"], "fail")
            self.assertFalse(report["autoApproved"])
            self.assertTrue(report["repairAttempted"])
            self.assertEqual(regen_mock.call_count, 1)
            self.assertIn("沿用上一天已过审", report["summary"])
            self.assertEqual([p for p, _ in api_calls], [f"/api/admin/daily/{day_str}/notify-ai-review"])


if __name__ == "__main__":
    unittest.main()
