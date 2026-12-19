"""CET adapter tests and integration checks for the locally generated media."""
from array import array
import math
from pathlib import Path
import subprocess
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

import build_cet as cet
from catalog_io import merge_file, read_json, write_json
from build_papers import build_papers as cam


class BuilderTests(unittest.TestCase):
    def test_partial_catalog_rebuild_preserves_other_books_and_order(self):
        with TemporaryDirectory() as tmp:
            path = Path(tmp) / "catalog.json"
            entries = [dict(id=b) for b in ("cam20", "cam16", "cet4")]
            merge_file(path, entries)
            for _ in range(2):
                merge_file(path, [dict(id="cam16", updated=True)])
            self.assertEqual(read_json(path), [entries[0], dict(id="cam16", updated=True), entries[2]])

    def test_cambridge_entry_point_preserves_cet(self):
        with TemporaryDirectory() as tmp:
            out = Path(tmp)
            other = [dict(id="cam19-existing"), dict(id="cet6-existing")]
            previous = dict(id="cam20-existing", availability="unavailable")
            updated = dict(previous, availability="available")
            write_json(out / "catalog.json", [previous, *other])
            with patch.object(cam, "OUT_ROOT", out), patch.object(cam, "build_book", return_value=([updated], [], [])), \
                    patch.object(cam, "write_audit_report"), patch.object(cam, "validate_outputs"), \
                    patch("sys.argv", ["build_papers.py", "--books", "20"]), patch("builtins.print"):
                cam.main()
            self.assertEqual(read_json(out / "catalog.json"), [updated, *other])

    def test_refresh_passes_evidence_to_llm(self):
        prompts = []
        def fake_codex(command, *, input, **kwargs):
            prompts.append(input)
            self.assertIn('"1": [0, 1]', input)
            target = Path(command[command.index("-o") + 1])
            target.write_text("oops" if len(prompts) == 1 else
                              '```json\n[{"index":0,"blanks":["commuter"]}]\n```')

        with patch.object(cet.subprocess, "run", side_effect=fake_codex):
            rows = cet.choose_blanks("future_t2s1", [dict(index=0, text="commuter"),
                                                     dict(index=1, text="Hi")], {1: [0, 1]}, True)
            self.assertEqual(rows, [dict(index=0, blanks=["commuter"])])
            self.assertIn("Expecting value", prompts[1])

    def test_invalid_generation_stops_after_two_retries(self):
        def invalid(command, **kwargs):
            Path(command[command.index("-o") + 1]).write_text('[{"index":0,"blanks":["the"]}]')

        with patch.object(cet.subprocess, "run", side_effect=invalid) as run:
            with self.assertRaisesRegex(ValueError, "function word"):
                cet.choose_blanks("section", [dict(index=0, text="the commuter")], {1: [0]}, True)
            self.assertEqual(run.call_count, 3)
            self.assertIn("function word", run.call_args.kwargs["input"])

    def test_multiple_evidence_sentences(self):
        sentences = [dict(text=text, start=i, end=i+1, blanks=[])
                     for i, text in enumerate(("commuter", "station", "leaves", "No!"))]
        evidence = [dict(passageIndex=0, sentenceIndex=i, text=sentences[i]["text"], startSec=i, endSec=i+1)
                    for i in (2, 0, 1)]
        q = dict(number=9, evidence=evidence, answer="A", options=dict(zip("ABCD", "abcd")),
                 audio=dict(startSec=0, endSec=3), prompt="Who?")
        item = cet.build_question(q, {("paper", 0, i): i for i in range(4)}, sentences,
                                  "paper", "book", "t1s2", lambda t: t)
        self.assertEqual([r["sentenceIndex"] for r in item["sentenceRefs"]], [0, 1, 2])
        self.assertEqual(item["transcript"], "commuter station leaves")
        rows = [dict(index=0, blanks=["commuter"]), dict(index=2, blanks=["leaves"])]
        self.assertEqual(cet.apply_blanks("section", sentences, rows, {9: [0, 1, 2]}), 2)
        self.assertEqual(cet.apply_blanks("section", [dict(s, blanks=[]) for s in sentences], rows, {11: [3]}), 2)
        with self.assertRaisesRegex(ValueError, "Q10"):
            cet.apply_blanks("section", [dict(s, blanks=[]) for s in sentences], rows, {10: [1]})

    def test_two_variants_and_catalog_order(self):
        with TemporaryDirectory() as tmp:
            root = Path(tmp)
            index = root / "index.json"
            papers, books = [], []
            for level, year in ((6, 2026), (4, 2024), (4, 2026)):
                book = dict(exam=f"cet{level}", year=year, month=6, id=f"cet{level}y{year}06")
                books.append(book)
                for test in (2, 1):
                    rows = [dict(id=f"t{test}s{i}", section=i, test=test) for i in (3, 2, 1)]
                    cet.publish_rows(index, rows, lambda r: (r["test"], r["section"]),
                                     "sections", dict(sections=[]))
                    papers.extend(dict(id=book["id"] + r["id"], exam=book["exam"], bookNumber=year*100+6,
                                       test=test, part=r["section"]) for r in rows)
            self.assertEqual([r["id"] for r in read_json(index)["sections"]],
                             ["t1s1", "t1s2", "t1s3", "t2s1", "t2s2", "t2s3"])
            cams = [dict(id="cam20"), dict(id="cam16")]
            for rows in (books, papers):
                ordered = sorted([rows[0], *cams, *rows[1:]], key=cet.catalog_sort)
                self.assertEqual(ordered[:2], cams)
                self.assertEqual(ordered[2]["id"][:11], "cet4y202606")
                self.assertEqual(ordered[-1]["id"][:11], "cet6y202606")
                if rows is papers:
                    self.assertEqual([(r["test"], r["part"]) for r in ordered[2:8]],
                                     [(t, i) for t in (1, 2) for i in (1, 2, 3)])

    def test_batch_publishes_one_book_for_both_variants(self):
        def jobs(path):
            test = int(path.stem[-1])
            return [(test, part) for part in (3, 2, 1)]

        def section(stage, test, part, args):
            sid = f"t{test}s{part}"
            index = dict(id=sid, test=test, section=part)
            group = dict(id="cet4y202606-" + sid, bookId="cet4y202606", exam="cet4",
                         year=2026, month=6, bookNumber=202606, test=test, part=part)
            audit = dict(paper=f"cet4-2026-06-{test}", refs={}, sentences=0)
            return index, group, audit

        with TemporaryDirectory() as tmp:
            root = Path(tmp)
            write_json(root/"verification.json", dict(papers=[dict(id="other")]))
            with patch.object(cet, "RAW", root), patch.object(cet, "OUT", root), \
                    patch.object(cet, "paper_jobs", side_effect=jobs), \
                    patch.object(cet, "build_section", side_effect=section), \
                    patch("sys.argv", ["build_cet.py", "variant2.json", "variant1.json"]), patch("builtins.print"):
                cet.main()
            books = read_json(root/"catalog.json")["books"]
            self.assertEqual([b["title"] for b in books], ["2026 年 6 月四级"])
            self.assertNotIn("variant", books[0])
            sections = read_json(root/"cet4y202606/index.json")["sections"]
            self.assertEqual([r["id"] for r in sections], [f"t{t}s{i}" for t in (1, 2) for i in (1, 2, 3)])
            groups = read_json(root/"papers/catalog.json")
            self.assertEqual([(r["test"], r["part"]) for r in groups], [(t,i) for t in (1,2) for i in (1,2,3)])

    def test_reviewed_boundaries(self):
        with self.assertRaisesRegex(ValueError, "pause"):
            cet.section_start("cet4-2026-06-2", 1, 39, 42, [(40, 41)])
        with self.assertRaisesRegex(ValueError, "exceeds"):
            cet.section_end("paper", 101, [(85, 101)], 100)
        with self.assertRaisesRegex(ValueError, "review"):
            cet.section_end("paper", 99, [(82, 96)], 100)
        self.assertEqual(cet.section_end("paper", 99, [(85, 99.2)], 100), 99.2)

    def test_cache_rejects_partial_word_and_duplicate_spans(self):
        for phrases in (["commute"], ["commuter", "commuter"], ["Alice"], ["101"], ["A"]):
            with self.subTest(phrases=phrases), self.assertRaises(ValueError):
                cet.apply_blanks("t2s1", [dict(text="Alice is a commuter in 101 A", blanks=[]), dict(text="Hi", blanks=[])],
                                 [dict(index=0, blanks=phrases)], {1: [0]})

    def test_future_section_with_long_directions(self):
        self.assertEqual(cet.section_start("future", 2, 415, 450, [(446, 447.65), (448.8, 450)]), 447.43)
        with self.assertRaises(ValueError):
            cet.section_start("future", 2, 415, 450, [])

    def test_current_catalogs(self):
        books = read_json(cet.OUT / "catalog.json")["books"]
        self.assertEqual([b["id"] for b in books if b["id"].startswith("cam")][:5],
                         ["cam20", "cam19", "cam18", "cam17", "cam16"])
        catalog = read_json(cet.OUT / "papers/catalog.json")
        for rows in (books, catalog):
            self.assertEqual(rows, sorted(rows, key=cet.catalog_sort))
            self.assertEqual(len(rows), len({row["id"] for row in rows}))
        for level in (4, 6):
            book = f"cet{level}y202606"
            self.assertIn(dict(id=book, title=f"2026 年 6 月{'四' if level == 4 else '六'}级",
                               exam=f"cet{level}", path=book, year=2026, month=6), books)
            rows = [r for r in catalog if r["bookId"] == book and r["test"] == 2]
            self.assertEqual([r["part"] for r in rows], [1, 2, 3])
            for r in rows:
                detail = read_json(cet.OUT / "papers" / book / (r["id"] + ".json"))
                self.assertEqual(r, {**{k: detail[k] for k in r if k in detail},
                                     "kinds": ["choice"], "availability": "available"})


def pcm(path):
    data = subprocess.check_output([cet.FFMPEG, "-nostdin", "-loglevel", "error", "-xerror",
                                    "-i", path, "-ac", "1", "-ar", "2000", "-f", "s16le", "-"])
    return array("h", data)


def check_audio(case, source, path, start, end):
    decoded = pcm(path)
    case.assertAlmostEqual(len(decoded) / 2000, end - start, delta=.003, msg=str(path))
    # Compare samples throughout each decoded clip with the original recording.
    # A one-sample offset allows for resampling a fractional-millisecond cut.
    pos = round(start * 2000)
    stride = max(1, len(decoded) // 5000)
    clip = decoded[20:-20:stride]
    correlations = []
    for offset in (-1, 0, 1):
        ref = source[pos+offset+20:pos+offset+len(decoded)-20:stride]
        xy = sum(a*b for a, b in zip(clip, ref))
        norm = math.sqrt(sum(a*a for a in clip) * sum(b*b for b in ref))
        correlations.append(xy/norm if norm else 0)
    case.assertGreater(max(correlations), .85, str(path))


class GeneratedContentTests(unittest.TestCase):
    @unittest.skipUnless((cet.RAW/"normalized").is_dir(), "local verified snapshots required")
    def test_all_questions_sentences_and_blanks(self):
        for level, counts, cuts in [(4, [27, 37, 40], [39.76, 447.42, 830.32]),
                                    (6, [58, 30, 54], [37.27, 449.90, 862.57])]:
            name = f"cet{level}-2026-06-2.json"
            data = read_json(cet.RAW/"normalized"/name)
            windows = read_json(cet.RAW/"source"/name)["passagePractice"]
            book = cet.OUT/f"cet{level}y202606"
            index = read_json(book/"index.json")
            self.assertEqual(index["book"], book.name)
            seen = []
            for part, count in enumerate(counts, 1):
                sid = f"t2s{part}"
                cut = cuts[part-1]
                section = read_json(book/(sid+".json"))
                group = read_json(next((cet.OUT/"papers"/book.name).glob(f"*-t2-p{part}-*.json")))
                sentences = section["sentences"]
                self.assertEqual(len(sentences), count)
                merged = {}
                ids = []
                for block in group["blocks"]:
                    pi = next(i for i,w in enumerate(windows) if w["range"][0] == block["firstQuestion"])
                    p, w = data["passages"][pi], windows[pi]
                    expected_start = max(0, round(min(w["start"], p["sentences"][0]["start"])-cut, 2))
                    expected_end = w["end"]
                    if level == 6 and block is group["blocks"][-1]:
                        expected_end = [421.777, 835.310, 1583.626][part-1]
                    self.assertEqual(block["passageAudio"], dict(start=expected_start, end=round(expected_end-cut, 2)))
                    for orig in p["sentences"]:
                        i = len(merged)
                        merged[pi, orig["index"]] = i
                        s = sentences[i]
                        self.assertEqual((s["index"], s["text"], s["audio"], s["start"], s["end"]),
                                         (i, orig["text"], f"audio/{sid}/{i:03}.mp3",
                                          round(orig["start"]-cut, 2), round(orig["end"]-cut, 2)))
                        end = 0
                        self.assertLessEqual(len(s["blanks"]), 3)
                        for b in s["blanks"]:
                            ids.append(b["id"])
                            self.assertLessEqual(end, b["charStart"])
                            end = b["charEnd"]
                            self.assertEqual(s["text"][b["charStart"]:end], b["answer"])
                            self.assertEqual((b["kind"], b["questionNo"], b["accepted"]), ("frequent", None, []))
                    for q in block["questions"]:
                        n, = q["numbers"]
                        seen.append(n)
                        orig = data["questions"][n-1]
                        self.assertEqual(q["answers"], [orig["answer"]])
                        self.assertEqual(q["options"], [dict(key=k,text=orig["options"][k]) for k in "ABCD"])
                        self.assertEqual(q["prompt"], orig["prompt"])
                        self.assertEqual(q["transcript"], " ".join(e["text"] for e in orig["evidence"]))
                        self.assertEqual(q["clipStart"], round(orig["audio"]["startSec"]-cut, 2))
                        self.assertEqual(q["clipEnd"], round(orig["audio"]["endSec"]-cut, 2))
                        if level == 6 and n in (19,24):
                            self.assertAlmostEqual(q["clipEnd"] + cut, {19:1138.32,24:1464.54}[n])
                        refs = []
                        for e in orig["evidence"]:
                            i = merged[e["passageIndex"],e["sentenceIndex"]]
                            self.assertTrue(sentences[i]["blanks"])
                            self.assertEqual(sentences[i]["text"], e["text"])
                            refs.append(dict(bookId=book.name, sectionId=sid, sentenceIndex=i))
                        self.assertEqual(q["sentenceRefs"], refs)
                self.assertEqual(group["durationSec"], block["passageAudio"]["end"])
                self.assertEqual(sorted(ids), [f"{sid}-b{i:03}" for i in range(1,len(ids)+1)])
                coverage = sum(bool(s["blanks"]) for s in sentences) / count
                self.assertTrue(.45 <= coverage <= .60)
                self.assertIn(dict(id=sid, test=2, section=part, title=section["title"], sentenceCount=count,
                                   blankCount=len(ids), keyPointCount=0), index["sections"])
            self.assertEqual(seen, list(range(1,26)))

    @unittest.skipUnless((cet.RAW/"audio").is_dir(), "local recordings required")
    def test_all_252_mp3s_decode_and_align(self):
        for level in (4,6):
            paper = f"cet{level}-2026-06-2"
            book = f"cet{level}y202606"
            source = cet.RAW/"audio"/(paper+".mp3")
            data = read_json(cet.RAW/"normalized"/(paper+".json"))
            windows = read_json(cet.RAW/"source"/(paper+".json"))["passagePractice"]
            samples, pauses = pcm(source), cet.silences(source)
            pi = 0
            for part, size in enumerate(([3,2,3] if level == 4 else [2,2,3]), 1):
                start = cet.STARTS[paper][part-1]
                end = windows[pi+size-1]["end"]
                if level == 6:
                    end = [421.777, 835.310, 1583.626][part-1]
                directory = cet.OUT/book/"audio"/f"t2s{part}"
                i = 0
                for idx in range(pi,pi+size):
                    for s in data["passages"][idx]["sentences"]:
                        a,b = cet.media_window(paper, idx, s, pauses)
                        self.assertLessEqual(a, s["start"])
                        self.assertGreaterEqual(b, s["end"])
                        check_audio(self, samples, directory/f"{i:03}.mp3", a, b)
                        i += 1
                self.assertEqual(len(list(directory.glob("*.mp3"))), i)
                check_audio(self, samples, cet.OUT/"papers"/book/"audio"/f"{book}-t2-p{part}.mp3", start, end)
                pi += size


if __name__ == "__main__":
    unittest.main()
