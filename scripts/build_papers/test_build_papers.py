"""Unit tests for strict IELTS completion answer cleaning and leak protection."""

import unittest

from build_papers import (
    build_word_sentences,
    clean_accepted_variants,
    default_choice_instruction,
    detect_leaked_heading,
    normalize_choice_answers,
    normalize_map_instruction,
    resolve_question_kind,
    split_before_after,
    split_labeled_quotes,
    strip_shared_colon_prefix,
)


class BuildPapersTest(unittest.TestCase):
    def test_rejects_singular_plural_and_synonyms(self) -> None:
        kept, rejected = clean_accepted_variants("factories", ["factories", "factory"])
        self.assertEqual(kept, [])
        self.assertEqual(rejected, [("factory", "单复数差异")])

        kept, rejected = clean_accepted_variants("photos", ["photos", "photographs", "pictures"])
        self.assertEqual(kept, [])
        self.assertEqual(len(rejected), 2)

        kept, rejected = clean_accepted_variants("temperature", ["temperature", "metabolic"])
        self.assertEqual(kept, [])
        self.assertEqual(len(rejected), 1)

    def test_keeps_legitimate_format_variants(self) -> None:
        kept, rejected = clean_accepted_variants("Kings", ["Kings", "King's", "kings"])
        self.assertEqual(kept, ["King's"])
        self.assertEqual(rejected, [])

        kept, rejected = clean_accepted_variants("2.30", ["2.30", "2:30", "two thirty", "half past two"])
        self.assertEqual(kept, ["2:30"])
        self.assertEqual(len(rejected), 2)

        # Prices like 9.75 must NOT accept 9:75 as a clock time.
        kept, rejected = clean_accepted_variants("9.75", ["9.75", "9:75"])
        self.assertEqual(kept, [])
        self.assertEqual(len(rejected), 1)

        kept, rejected = clean_accepted_variants("centre", ["center", "centres"])
        self.assertEqual(kept, ["center"])
        self.assertEqual(rejected, [("centres", "单复数差异")])

    def test_detects_cross_question_heading_leak(self) -> None:
        earlier = [
            {"q_num": 4, "prompt": "Company name: [4]... and Oliver", "target_answer": "Aaron"},
            {"q_num": 8, "prompt": "Company name: [8]... Rentals", "target_answer": "Space"},
        ]
        self.assertEqual(detect_leaked_heading("Aaron and Oliver", earlier), 4)
        self.assertEqual(detect_leaked_heading("Space Rentals", earlier), 8)
        self.assertIsNone(detect_leaked_heading("Peak Rentals", earlier))

    def test_splits_placeholder_cleanly(self) -> None:
        before, after = split_before_after("- helping her have a [3]...", 3)
        self.assertEqual(before, "helping her have a ")
        self.assertEqual(after, "")

    def test_resolves_british_map_and_letter_flowchart(self) -> None:
        self.assertEqual(resolve_question_kind({"type": "map_labelling", "target_answer": "A"}), "map")
        self.assertEqual(
            resolve_question_kind({"type": "flowchart_completion", "instruction": "", "target_answer": "C"}),
            "matching",
        )
        self.assertEqual(
            resolve_question_kind(
                {"type": "flowchart_completion", "instruction": "ONE WORD ONLY", "target_answer": "water"}
            ),
            "completion",
        )

    def test_choice_answers_and_instructions(self) -> None:
        self.assertEqual(normalize_choice_answers("b", 1, ["A", "B", "C"]), ["B"])
        self.assertEqual(normalize_choice_answers(["c", "e"], 2, ["A", "B", "C", "D", "E"]), ["C", "E"])
        self.assertEqual(default_choice_instruction(1, ["A", "B", "C"]), "Choose the correct letter, A, B or C.")
        self.assertEqual(default_choice_instruction(2, ["A", "B", "C", "D", "E"]), "Choose TWO letters, A–E.")

    def test_sentence_snapping_and_labeled_quote_split(self) -> None:
        acoustics = {
            "words": [
                {"word": "Hello", "start": 1.0, "end": 1.3},
                {"word": "Dr.", "start": 1.4, "end": 1.6},
                {"word": "Smith.", "start": 1.7, "end": 2.1},
                {"word": "Next", "start": 2.5, "end": 2.8},
                {"word": "line.", "start": 2.9, "end": 3.2},
            ]
        }
        sents = build_word_sentences(acoustics)
        self.assertEqual(len(sents), 2)
        self.assertEqual(sents[0]["text"], "Hello Dr. Smith.")
        self.assertEqual(sents[1]["start"], 2.5)

        parts = split_labeled_quotes("first quote [A] ... second quote [E]")
        self.assertEqual(parts, [("A", "first quote"), ("E", "second quote")])

        prefix, bodies = strip_shared_colon_prefix(
            ["Role of volunteers: walking", "Role of volunteers: concerts"]
        )
        self.assertEqual(prefix, "Role of volunteers")
        self.assertEqual(bodies, ["walking", "concerts"])

    def test_normalizes_drag_map_instruction(self) -> None:
        self.assertEqual(
            normalize_map_instruction("Label the map below. Drag the correct letter, A–G, next to Questions 17–20."),
            "Label the map below. Write the correct letter, A–G, next to Questions 17–20.",
        )


if __name__ == "__main__":
    unittest.main()
