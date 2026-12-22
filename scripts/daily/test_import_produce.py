"""Unit tests for scripts/daily/import_produce.py."""
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

import content
import import_produce


class ImportProduceTests(unittest.TestCase):
    def test_word_count_matches_frontend_rules(self):
        text = "Don't worry, it's a well-known quiet room! 中文不算词 123"
        self.assertEqual(import_produce.count_english_words(text), 7)

    def test_split_sentences_preserves_wording_and_abbreviations(self):
        raw = (
            "Dr. Smith opened a quiet room in the U.S. library. "
            "Students could take a break between classes!\n\n"
            "Did they enjoy it? Yes, they did."
        )
        sentences = import_produce.split_sentences(raw)
        self.assertEqual(
            sentences,
            [
                "Dr. Smith opened a quiet room in the U.S. library.",
                "Students could take a break between classes!",
                "Did they enjoy it?",
                "Yes, they did.",
            ],
        )

    def test_import_quiz_ok_allows_3_to_5_questions_without_affecting_daily(self):
        lines = [f"Sentence {i} contains evidence phrase_{i}." for i in range(6)]
        four_questions = [
            {
                "stem": f"Question {i}?",
                "options": [f"A{i}", f"B{i}", f"C{i}", f"D{i}"],
                "answer": 0,
                "evidenceIndex": i,
                "phrase": f"phrase_{i}",
                "explanation": "解析",
            }
            for i in range(4)
        ]
        # Import validator allows 4 questions for cet4
        import_produce.import_quiz_ok(four_questions, lines, exam="cet4")
        # Daily validator still strictly enforces 3 questions
        with self.assertRaises(ValueError):
            content.quiz_ok(four_questions, lines, exam="cet4")

        # IELTS expects 3 options
        five_ielts = [
            {
                "stem": f"IELTS Q{i}?",
                "options": [f"A{i}", f"B{i}", f"C{i}"],
                "answer": 1,
                "evidenceIndex": i,
                "phrase": f"phrase_{i}",
                "explanation": "解析",
            }
            for i in range(5)
        ]
        import_produce.import_quiz_ok(five_ielts, lines, exam="ielts")

        # Rejects out-of-order evidence
        bad_order = [four_questions[1], four_questions[0], four_questions[2]]
        with self.assertRaises(ValueError):
            import_produce.import_quiz_ok(bad_order, lines, exam="cet4")


if __name__ == "__main__":
    unittest.main()
