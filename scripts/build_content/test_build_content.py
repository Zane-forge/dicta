"""Synthetic, offline regression tests. Run with unittest discovery."""

import argparse
from contextlib import redirect_stdout
from html.parser import HTMLParser
from io import BytesIO, StringIO
import json
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch
from urllib.error import HTTPError

from blanks import assign_ids, frequent, frequency, keypoints, nominations
from build import build, read_parts
from common import acoustics_file, audio_files, master_file, read_json, write_json
from download import fetch, main as download_main, parse_tests
from segment import segment
from validate import validate

SCRIPTS = Path(__file__).resolve().parent


def transcript(sentences, *, step=0.4, gap=0.12):
    words, segments, pauses = [], [], []
    clock = 0.0
    for text in sentences:
        group = []
        for token in text.split():
            start, end = round(clock, 3), round(clock + step, 3)
            word = dict(word=token, start=start, end=end, duration=step,
                        probability=0.51 if token == "harbour." else 0.98)
            if words:
                pauses.append(dict(after_word=words[-1]["word"], before_word=token,
                                   start=words[-1]["end"], end=start,
                                   duration_ms=round(1000 * (start - words[-1]["end"]))))
            words.append(word)
            group.append(word)
            clock = end + gap
        segments.append(dict(id=len(segments), start=group[0]["start"], end=group[-1]["end"],
                             text=text, words=group))
    return dict(words=words, segments=segments, pauses=pauses, duration_sec=round(clock, 3),
                total_words=len(words), sample_rate=16000, audio_file="synthetic.mp3")


def question(no, answer, quote, window, *, part=1, variants=(), options=None):
    start, end = window
    return dict(q_num=no, part=part, type="note_completion" if options is None else "multiple_choice",
                options=options, target_answer=answer, acceptable_variants=list(variants),
                timestamps=dict(start_sec=start, end_sec=end, duration_sec=end - start),
                trap_analysis=dict(target_quote=quote),
                topic_info=dict(topic_title="Garden tours: reservation", opener_quote="Yes."))


def save_part(raw, test, part, data, qs):
    path = raw / acoustics_file(test, part)
    path.parent.mkdir(parents=True, exist_ok=True)
    write_json(path, data)
    path = raw / master_file(test)
    existing = read_json(path)["questions"] if path.exists() else []
    questions = existing + qs
    write_json(path, dict(test_title=f"Test {test}", total_questions=len(questions),
                          parts_count=len({q["part"] for q in questions}), questions=questions))


def make_fixture(raw):
    data = transcript([
        "IELTS 20.", "Published by Cambridge University Press.", "This is the IELTS listening test.",
        "Part one.", "You will hear two students talking about a trip.",
        "First, you have some time to look at questions 1 to 5.",
        "Yes.", "The centre is near the harbour.", "Sure.", "We can find out tomorrow.",
        "Before you hear the rest of the conversation, you have some time to look at questions 6 to 10.",
        "Now listen carefully and answer questions 6 to 10.",
        "Bring 12 kg of equipment.", "We meet on Friday.", "I know.",
        "We tried the northern entrance near the gardens before walking back to the river, "
        "because the main entrance next to the railway was closed for maintenance last winter.",
        "I lost my question paper yesterday.", "That is the end of Part one.",
        "You now have half a minute to check your answers."])
    g = data["segments"][7]
    window = (g["start"], g["end"])
    qs = [question(1, "center", g["text"], window, variants=["centre", "center", "centre"]),
          question(2, "marina", g["text"], window),
          question(3, "harbour", g["text"], window, options=["A", "B"])]
    save_part(raw, 1, 1, data, qs)
    save_part(raw, 1, 2, transcript(["We can look after the garden.", "Yes."]), [])


class PageData(HTMLParser):
    def __init__(self):
        super().__init__()
        self.inside = False
        self.payload = ""

    def handle_starttag(self, tag, attrs):
        if tag == "script" and dict(attrs).get("id") == "data":
            self.inside = True

    def handle_endtag(self, tag):
        if tag == "script":
            self.inside = False

    def handle_data(self, data):
        if self.inside:
            self.payload += data


class PipelineTests(unittest.TestCase):
    def setUp(self):
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        base = Path(temp.name)
        self.raw, self.out, self.review = base / "raw data", base / "out", base / "review"
        make_fixture(self.raw)

    def generate(self):
        with redirect_stdout(StringIO()):
            build(self.raw, self.out, self.review, skip_audio=True)

    def cli(self, script, *args):
        return subprocess.run([sys.executable, SCRIPTS / script, *args], capture_output=True, text=True)

    def test_real_clis_and_review_payload(self):
        built = self.cli("build.py", "--raw", self.raw, "--out", self.out, "--review", self.review,
                         "--skip-audio", "--ffmpeg", "ABSENT")
        self.assertEqual(built.returncode, 0, built.stderr)
        checked = self.cli("validate.py", "--out", self.out)
        self.assertEqual(checked.returncode, 0, checked.stderr)
        index = read_json(self.out / "index.json")
        self.assertEqual(index["book"], "cam20")
        self.assertEqual([m["id"] for m in index["sections"]], ["t1s1", "t1s2"])
        meta = index["sections"][0]
        section = read_json(self.out / "t1s1.json")
        self.assertEqual(set(section), {"id", "test", "section", "title", "sentences"})
        self.assertEqual(meta["title"], "Garden tours")
        self.assertEqual(index["sections"][1]["title"], "Test 1 Section 2")
        sentences = section["sentences"]
        self.assertEqual(meta["sentenceCount"], len(sentences))
        self.assertEqual(meta["keyPointCount"], 1)
        self.assertTrue(0.45 <= sum(bool(s["blanks"]) for s in sentences) / len(sentences) <= 0.6)
        blanks = [b for s in sentences for b in s["blanks"]]
        self.assertEqual(meta["blankCount"], len(blanks))
        key = next(b for b in blanks if b["kind"] == "keypoint")
        self.assertEqual((key["questionNo"], key["answer"], key["accepted"]), (1, "center", ["centre"]))
        self.assertIn("find out", [b["answer"] for b in blanks])
        self.assertIn("12 kg", [b["answer"] for b in blanks])
        texts = [s["text"] for s in sentences]
        for text in ("Yes.", "Sure."):
            self.assertIn(text, texts)
        self.assertTrue(all("listen carefully" not in s and "Cambridge" not in s for s in texts))
        issues = read_json(self.review / "issues.json")
        self.assertEqual({item["kind"] for item in issues},
                         {"filtered_narration", "long_sentence", "low_probability",
                          "unlocated_keypoint", "suspect_narration"})
        self.assertEqual([i["questionNo"] for i in issues if "questionNo" in i], [2])
        self.assertEqual([i["text"] for i in issues if i["kind"] == "low_probability"], ["harbour."])
        filtered = [item for item in issues if item["kind"] == "filtered_narration"]
        self.assertEqual(len(filtered), 10)
        for item in filtered:
            self.assertFalse(any(s["start"] < item["end"] and s["end"] > item["start"] for s in sentences))
        page = PageData()
        page.feed((self.review / "review.html").read_text(encoding="utf-8"))
        entries = json.loads(page.payload)
        self.assertEqual(entries[0]["sentences"], sentences)
        self.assertIn("raw%20data/IELTS%2020/Test%201/", entries[0]["original"])
        self.assertEqual(entries[0]["content"], "../out/")
        self.assertEqual(entries[0]["issues"], [i for i in issues if i["section"] == "t1s1"])
        self.assertFalse(list(self.out.rglob("*.mp3")))
        missing = self.cli("validate.py", "--out", self.out, "--check-audio")
        self.assertNotEqual(missing.returncode, 0)
        self.assertIn("missing audio/t1s1/000.mp3", missing.stderr)

    def test_all_sixteen_sections_and_deterministic_rebuild(self):
        for t in range(1, 5):
            for p in range(1, 5):
                if (self.raw / acoustics_file(t, p)).exists():
                    continue
                data = transcript(["Bring the papers.", "Yes."])
                save_part(self.raw, t, p, data, [question(p * 10, "papers", "Bring the papers.", (0, 2), part=p)])
        self.generate()
        index = (self.out / "index.json").read_bytes()
        self.assertEqual(len(json.loads(index)["sections"]), 16)
        self.assertEqual(validate(self.out), [])
        self.generate()
        self.assertEqual(index, (self.out / "index.json").read_bytes())

    def test_ffmpeg_contract_buffers_and_encoder_failure(self):
        for part in read_parts(self.raw, 0.08, 0.12):
            part.original.parent.mkdir(parents=True, exist_ok=True)
            part.original.write_bytes(b"synthetic source")
        def encode(command, check):
            self.assertTrue(check)
            self.assertEqual(command[0], "/custom/ffmpeg")
            self.assertIn("-t", command)
            self.assertGreater(float(command[command.index("-t") + 1]), 0)
            Path(command[-1]).write_bytes(b"synthetic output")
        with patch("build.subprocess.run", side_effect=encode) as encoder, redirect_stdout(StringIO()):
            build(self.raw, self.out, self.review, ffmpeg="/custom/ffmpeg")
        self.assertEqual(encoder.call_count, sum(m["sentenceCount"] for m in read_json(self.out / "index.json")["sections"]))
        self.assertEqual(validate(self.out, check_audio=True), [])
        original = (self.out / "t1s1.json").read_bytes()
        with patch("build.subprocess.run", side_effect=subprocess.CalledProcessError(1, "ffmpeg")):
            with self.assertRaises(subprocess.CalledProcessError):
                build(self.raw, self.out, self.review)
        self.assertEqual(original, (self.out / "t1s1.json").read_bytes())

    def test_missing_audio_and_empty_cache_errors(self):
        failed = self.cli("build.py", "--raw", self.raw, "--out", self.out, "--review", self.review)
        self.assertNotEqual(failed.returncode, 0)
        self.assertIn(".mp3", failed.stderr)
        self.assertFalse((self.out / "index.json").exists())
        failed = self.cli("build.py", "--raw", self.raw / "missing", "--out", self.out,
                          "--review", self.review, "--skip-audio")
        self.assertNotEqual(failed.returncode, 0)

    def test_inline_json_cannot_terminate_script(self):
        path = self.raw / master_file(1)
        data = read_json(path)
        data["questions"][0]["topic_info"]["topic_title"] = "</script><b>Garden"
        write_json(path, data)
        self.generate()
        page = PageData()
        page.feed((self.review / "review.html").read_text(encoding="utf-8"))
        self.assertEqual(json.loads(page.payload)[0]["title"], "</script><b>Garden")

    def test_validator_reports_independent_corruption(self):
        self.generate()
        path = self.out / "t1s1.json"
        data = read_json(path)
        row = next(s for s in data["sentences"] if any(b["kind"] == "keypoint" for b in s["blanks"]))
        blank = row["blanks"][0]
        row.update(index=-1, start=row["end"], audio="../bad", extra=True)
        blank.update(charStart=999, questionNo=True)
        row["blanks"].extend([dict(blank, questionNo=4, accepted=["center"])] * 3)
        write_json(path, data)
        failed = self.cli("validate.py", "--out", self.out)
        self.assertNotEqual(failed.returncode, 0)
        for problem in ("unexpected field", ".index", "time range", ".audio", "character slice",
                        ".questionNo", "more than 3", "duplicate", "blankCount"):
            self.assertIn(problem, failed.stderr)

    def test_validator_catches_shape_missing_or_orphan_section(self):
        self.generate()
        path = self.out / "index.json"
        index = read_json(path)
        index["sections"][1].update(id="t2s3", blankCount=False)
        index["sections"].append(dict(index["sections"][0], id="t3s1"))
        write_json(path, index)
        errors = "\n".join(validate(self.out))
        for phrase in ("blankCount", "t1s2: missing from index", "t3s1.json"):
            self.assertIn(phrase, errors)
        path.write_text("{", encoding="utf-8")
        self.assertTrue(validate(self.out))

    def test_review_survives_a_section_with_no_eligible_blank(self):
        data = transcript(["Yes.", "Sure."])
        save_part(self.raw, 2, 1, data, [question(1, "ticket", "Bring the ticket.", (0, 1))])
        with self.assertRaisesRegex(ValueError, "at least one blank"):
            self.generate()
        self.assertTrue(any(i["section"] == "t2s1" and i["kind"] == "unlocated_keypoint"
                            for i in read_json(self.review / "issues.json")))

    def test_browser_and_python_must_agree_on_character_offsets(self):
        self.generate()
        path = self.out / "t1s2.json"
        data = read_json(path)
        sentence = data["sentences"][0]
        sentence["text"] = "🎧" + sentence["text"]
        for blank in sentence["blanks"]:
            blank["charStart"] += 1
            blank["charEnd"] += 1
        write_json(path, data)
        self.assertIn("UTF-16", "\n".join(validate(self.out)))

    def test_validator_checks_order_global_ids_and_kinds(self):
        self.generate()
        path = self.out / "t1s2.json"
        data = read_json(path)
        row = data["sentences"][0]
        blank = row["blanks"][0]
        row["blanks"].append(dict(blank, id="t1s1-b001", questionNo=9, charStart=0))
        write_json(path, data)
        errors = "\n".join(validate(self.out))
        for problem in ("duplicate", "questionNo", "unsorted or overlapping", "invalid format"):
            self.assertIn(problem, errors)


class SentenceTests(unittest.TestCase):
    def test_pre_post_buffers_respect_source_neighbors_and_narration(self):
        data = transcript(["IELTS 20.", "Yes.", "Fine.", "That is the end of Part one."], gap=0.02)
        issues = []
        lines = segment(data, "t1s1", issues)
        self.assertEqual(len(lines), 2)
        self.assertAlmostEqual(lines[0].clip_start, issues[0]["end"])
        self.assertAlmostEqual(lines[0].clip_end, lines[1].sentence["start"])
        self.assertAlmostEqual(lines[1].clip_end, issues[-1]["start"])
        data = transcript(["Two rivers.", "No."], gap=0.5)
        lines = segment(data, "t1s1", [])
        self.assertEqual(lines[0].clip_start, 0)
        self.assertAlmostEqual(lines[0].clip_end, 1.42)
        self.assertAlmostEqual(lines[1].clip_start, 1.72)
        lines = segment(data, "t1s1", [], pre=10, post=10)
        self.assertEqual(lines[-1].clip_end, data["duration_sec"])

    def test_prefer_pause_then_clause_and_preserve_all_words(self):
        text = "We met the garden manager by the gate, because the tour begins after lunch today."
        data = transcript([text], step=0.85, gap=0.05)
        lines = segment(data, "t1s1", [])
        self.assertTrue(lines[0].sentence["text"].endswith("gate,"))
        for w in data["words"][5:]:
            w["start"] += 0.4
            w["end"] += 0.4
        data["duration_sec"] += 0.4
        lines = segment(data, "t1s1", [])
        self.assertEqual(lines[0].sentence["text"], "We met the garden manager")
        self.assertEqual(" ".join(l.sentence["text"] for l in lines), text)
        self.assertTrue(all(l.sentence["end"] - l.sentence["start"] <= 12 for l in lines))

    def test_short_fragment_and_independent_responses(self):
        data = transcript(["Hesitation.", "Try again.", "Yes.", "Sure.", "We agree."])
        lines = segment(data, "t1s1", [])
        self.assertEqual([l.sentence["text"] for l in lines],
                         ["Hesitation. Try again.", "Yes.", "Sure.", "We agree."])

    def test_instruction_without_final_period_keeps_dialogue(self):
        data = transcript(["Now listen carefully and answer questions one to five Hello there!"])
        issues = []
        lines = segment(data, "t1s1", issues)
        self.assertEqual(lines[0].sentence["text"], "Hello there!")
        self.assertEqual(issues[0]["text"], "Now listen carefully and answer questions one to five")
        self.assertLessEqual(issues[0]["end"], lines[0].clip_start)

    def test_decimal_abbreviation_and_detached_punctuation(self):
        lines = segment(transcript(["Ask Dr. Green about 4.5 kg .", "Yes!"]), "t1s1", [])
        self.assertEqual(lines[0].sentence["text"], "Ask Dr. Green about 4.5 kg.")
        for a, b, w in lines[0].spans:
            self.assertEqual(lines[0].sentence["text"][a:b], w.text)

    def test_ordinary_dialogue_resembling_an_instruction_is_kept(self):
        data = transcript(["You have some time to look at the garden.", "Yes .", "Tomorrow."])
        lines = segment(data, "t1s1", [])
        self.assertEqual([line.sentence["text"] for line in lines],
                         ["You have some time to look at the garden.", "Yes.", "Tomorrow."])

    def test_very_slow_short_sentence_flagged_with_no_word_loss(self):
        issues = []
        lines = segment(transcript(["Old oak."], step=7), "t1s1", issues)
        self.assertEqual(lines[0].sentence["text"], "Old oak.")
        self.assertEqual([i["kind"] for i in issues], ["long_sentence"])

    def test_reject_impossible_timings(self):
        data = transcript(["One day."])
        data["words"][0]["start"] = -1
        with self.assertRaisesRegex(ValueError, "words"):
            segment(data, "t1s1", [])


class BlankTests(unittest.TestCase):
    def test_quote_disambiguates_occurrences_within_same_sentence(self):
        text = "The red ticket costs more than the blue ticket here."
        data = transcript([text])
        lines = segment(data, "t1s1", [])
        issues = []
        q = question(1, "ticket", "the blue ticket", (0, data["duration_sec"]))
        keypoints("t1s1", lines, [q], issues)
        b = lines[0].sentence["blanks"][0]
        self.assertEqual(b["charStart"], text.rindex("ticket"))
        self.assertEqual(issues, [])

    def test_word_window_rejects_outside_answer_and_substrings(self):
        lines = segment(transcript(["Southwest ticket costs 24.50 today."]), "t1s1", [])
        issues = []
        qs = [question(1, "west", "", (0, 4)), question(2, "ticket", "", (1.5, 2)),
              question(3, "24", "", (0, 4))]
        keypoints("t1s1", lines, qs, issues)
        self.assertEqual(lines[0].sentence["blanks"], [])
        self.assertEqual([i["reason"] for i in issues], ["no_exact_match"] * 3)

    def test_standard_multiword_answer_and_shorter_variant(self):
        lines = segment(transcript(["They prefer fresh fish."]), "t1s1", [])
        q = question(1, "fresh fish", "They prefer fresh fish.", (0, 3), variants=["fish"])
        keypoints("t1s1", lines, [q], [])
        sentence = lines[0].sentence
        blank = sentence["blanks"][0]
        self.assertEqual(sentence["text"][blank["charStart"]:blank["charEnd"]], "fresh fish")

    def test_case_variant_is_exactly_recoverable(self):
        lines = segment(transcript(["Bring Maps."]), "t1s1", [])
        keypoints("t1s1", lines, [question(1, "maps", "Bring maps.", (0, 3))], [])
        b = lines[0].sentence["blanks"][0]
        self.assertEqual(b["answer"], "maps")
        self.assertEqual(b["accepted"], ["Maps"])
        self.assertEqual(lines[0].sentence["text"][b["charStart"]:b["charEnd"]], "Maps")

    def test_overlap_capacity_and_sorted_question_ids(self):
        lines = segment(transcript(["Tickets cover garden tours every morning."]), "t1s1", [])
        qs = [question(i + 1, a, "", (0, 4))
              for i, a in enumerate(["garden tours", "tours", "Tickets", "morning", "cover"])]
        issues = []
        keypoints("t1s1", lines, qs, issues)
        frequent(lines, frequency(lines), 1)
        assign_ids("t1s1", lines)
        blanks = lines[0].sentence["blanks"]
        self.assertEqual([b["answer"] for b in blanks], ["Tickets", "garden tours", "morning"])
        self.assertEqual([b["id"] for b in blanks], ["t1s1-b001", "t1s1-b002", "t1s1-b003"])
        self.assertEqual([i["reason"] for i in issues], ["overlapping_keypoint", "sentence_blank_limit"])

    def test_priority_stopwords_global_counts_and_coverage(self):
        texts = ["We would set up equipment.", "We met in London.", "Bring 30 kg.",
                 "Leave on 12 June 2025.", "It was Thursday.", "Bring several apples.",
                 "It costs twenty-five euros.", "May I use supplies?"]
        expected = ["set up", "London", "30 kg", "12 June 2025", "Thursday", "apples",
                    "twenty-five euros", "supplies"]
        lines = segment(transcript(texts), "t1s1", [])
        more = segment(transcript(["Many apples grow here."]), "t1s2", [])
        counts = frequency(lines + more)
        for text, answer in zip(texts, expected):
            _, (a, b) = max(nominations(text, counts), key=lambda item: item[0])
            self.assertEqual(text[a:b], answer)
        self.assertEqual(list(nominations("The and is to of we they with at from.", counts)), [])
        frequent(lines, counts, 0.5)
        self.assertEqual(sum(bool(l.sentence["blanks"]) for l in lines), 4)


class DownloadTests(unittest.TestCase):
    def test_cli_requests_one_master_and_four_parts_per_selected_test(self):
        with patch.object(sys, "argv", ["download.py", "--tests", "1,4", "--repo", "mock/book",
                                        "--raw", "cache", "--force"]), patch("download.fetch") as get:
            self.assertEqual(download_main(), 0)
        expected = []
        for test in (1, 4):
            expected.append([master_file(test)])
            for part in range(1, 5):
                expected.extend([[acoustics_file(test, part)], audio_files(test, part)])
        self.assertEqual([call.args for call in get.call_args_list],
                         [("mock/book", Path("cache"), paths, True) for paths in expected])

    def test_test_selection(self):
        self.assertEqual(parse_tests("3,1,3,4"), [1, 3, 4])
        with self.assertRaises(argparse.ArgumentTypeError):
            parse_tests("1,5")

    def test_canonical_first_fallback_skip_force_and_url_encoding(self):
        with TemporaryDirectory() as folder:
            raw = Path(folder)
            paths = audio_files(2, 3)
            dest = raw / paths[0]
            calls = []
            def opener(url, timeout):
                calls.append(url)
                if url.endswith("audio-3.mp3"):
                    raise HTTPError(url, 404, "Not found", None, None)
                response = BytesIO(b"sample")
                response.headers = {"Content-Length": "6"}
                return response
            with patch("download.urlopen", side_effect=opener):
                fetch("example/repo", raw, paths, False)
                self.assertEqual(dest.read_bytes(), b"sample")
                self.assertEqual(len(calls), 2)
                self.assertIn("IELTS%2020/Test%202/", calls[0])
                fetch("example/repo", raw, paths, False)
                self.assertEqual(len(calls), 2)
                fetch("example/repo", raw, paths, True)
                self.assertEqual(len(calls), 4)

    def test_failed_force_preserves_cache_and_missing_reports_both_paths(self):
        with TemporaryDirectory() as folder:
            raw = Path(folder)
            candidates = [Path("first.mp3"), Path("second.mp3")]
            dest = raw / candidates[0]
            dest.write_bytes(b"previous")
            response = BytesIO(b"partial")
            response.headers = {"Content-Length": "99"}
            with patch("download.urlopen", return_value=response):
                with self.assertRaisesRegex(OSError, "incomplete download"):
                    fetch("example/repo", raw, candidates, True)
            with patch("download.urlopen", side_effect=HTTPError("u", 404, "missing", None, None)):
                with self.assertRaisesRegex(FileNotFoundError, "first.mp3, second.mp3"):
                    fetch("example/repo", raw, candidates, True)
            self.assertEqual(dest.read_bytes(), b"previous")
            self.assertEqual(list(raw.iterdir()), [dest])


class CleanlinessValidationTests(unittest.TestCase):
    def test_rejects_scraped_junk_and_allows_normal_english(self):
        from validate import check_sentence_text

        dirty_samples = [
            "https://ieltstrainingonline.com/wp-content/uploads/2025/07/cam20-test1-part2.MP3 Hello.",
            "Disclaimer Copyright © 2026 ieltstrainingonline.com",
            "So can I have your full name … 1 egg 2 tower 3 car",
            "------------------------- OK, now let's begin.",
            "Q14/15 Let's look at the volunteer roles.",
            "CHAIRPERSON: Right. Next on the agenda.",
        ]
        for sample in dirty_samples:
            errors = []
            check_sentence_text(sample, "t1s1.sentences[0]", errors)
            self.assertTrue(errors, f"Expected dirty sample to fail: {sample!r}")

        clean_samples = [
            "Hello and welcome. My name's Heather McCallum.",
            "The firm argued its product deserved copyright protection.",
            "Customers posted on Facebook groups to ask about privacy.",
            "Then the researchers compared answers across both groups.",
            "It takes 40 litres of sap to produce one litre of maple syrup.",
        ]
        for sample in clean_samples:
            errors = []
            check_sentence_text(sample, "t1s1.sentences[0]", errors)
            self.assertEqual(errors, [], f"Unexpected error on clean sample: {sample!r}")


if __name__ == "__main__":
    unittest.main()
