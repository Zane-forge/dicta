"""Export editable, unpublished CET review drafts, one file per passage."""

import argparse
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))
from catalog_io import read_json, write_json

ROOT = HERE.parents[1]
CONTENT = ROOT / "public/content"
PAPERS = CONTENT / "papers"


def check(condition, key):
    if not condition:
        raise ValueError(f"Review source mismatch: {key}")


def build_question(question, raw, sentences, book, section, passage_index):
    key = f"{book}/{section} Q{raw['number']}"
    notes = raw["reviewNotes"]
    options = {o["key"]: o["text"] for o in question["options"]}
    check(question["numbers"] == [raw["number"]] and question["prompt"] == raw["prompt"]
          and options == raw["options"] and question["answers"] == [raw["answer"]], key)
    check(notes["listen"].strip() and raw["answer"] in options and set(options) == set("ABCD"), key)
    refs = question["sentenceRefs"]
    check(refs and all(r["bookId"] == book and r["sectionId"] == section for r in refs), key)
    ids = [r["sentenceIndex"] for r in refs]
    lookup = {s["index"]: s for s in sentences}
    evidence = sorted(raw["evidence"], key=lambda e: e["sentenceIndex"])
    check(all(e["passageIndex"] == passage_index for e in evidence), key)
    check([sentences[e["sentenceIndex"]]["index"] for e in evidence] == ids, key)
    check(" ".join(lookup[i]["text"] for i in ids) == question["transcript"], key)
    check(all(question["clipStart"] <= lookup[i]["start"] < lookup[i]["end"]
              <= question["clipEnd"] for i in ids), key)
    check(all(notes[k][o].strip() for k in ("choices", "reasons") for o in options), key)
    return {
        "number": raw["number"], "prompt": raw["prompt"], "answer": raw["answer"],
        "listen": notes["listen"], "evidence": ids,
        "clip": [question["clipStart"], question["clipEnd"]],
        "options": [{"key": k, "text": text, "zh": notes["choices"][k],
                     "reason": notes["reasons"][k]} for k, text in options.items()],
        "draft": {"promptZh": None, "marks": [], "guidedQA": []},
    }


def export_paper(raw):
    book = f"{raw['exam']}y{raw['year']}{raw['month']:02}"
    index = {q["number"]: q for q in raw["questions"]}
    passages = {tuple(p["questionRange"]): p for p in raw["passages"]}
    groups = [g for g in read_json(PAPERS / "catalog.json")
              if g["bookId"] == book and g["test"] == raw["variant"]
              and g["availability"] == "available"]
    used = []
    for group in groups:
        detail = read_json(PAPERS / book / (group["id"] + ".json"))
        section = f"t{detail['test']}s{detail['part']}"
        lines = read_json(CONTENT / book / (section + ".json"))["sentences"]
        cursor = 0
        for block in detail["blocks"]:
            lo, hi = block["firstQuestion"], block["lastQuestion"]
            passage = passages[lo, hi]
            pid = f"{book}-{section}-q{lo}-{hi}"
            end = cursor + len(passage["sentences"])
            check(end <= len(lines), pid)
            sentences = []
            for i in range(cursor, end):
                s = lines[i]
                source = passage["sentences"][i - cursor]
                check(s["index"] == i and source["index"] == i - cursor
                      and s["text"] == source["text"], pid)
                check(0 <= s["start"] < s["end"] <= detail["durationSec"], pid)
                sentences.append({**{k: s[k] for k in ("index", "start", "end", "text")}, "zh": None})
            cursor = end
            questions = [build_question(q, index[q["numbers"][0]], sentences, book,
                                        section, passage["index"]) for q in block["questions"]]
            check([q["number"] for q in questions] == list(range(lo, hi + 1)), pid)
            used.extend(range(lo, hi + 1))
            yield {
                "id": pid, "status": "draft", "groupId": group["id"], "section": section,
                "source": raw["source"]["data"], "title": block["instruction"],
                "audio": detail["audio"], "passageAudio": block["passageAudio"],
                "sentences": sentences, "questions": questions,
            }
        check(cursor == len(lines), section)
    check(sorted(used) == sorted(index) and len(used) == len(raw["questions"]), raw["id"])


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", type=Path, help="New directory for review drafts")
    args = parser.parse_args()
    paths = sorted((ROOT / "raw_data/cet_verified/normalized").glob("cet*.json"))
    check(paths, "missing normalized CET data")
    drafts = [d for path in paths for d in export_paper(read_json(path))]
    check(len({d["id"] for d in drafts}) == len(drafts), "duplicate passage")
    args.output.mkdir(parents=True, exist_ok=False)
    for d in drafts:
        write_json(args.output / (d["id"] + ".json"), d)
    print(len(drafts), "passages,", sum(len(d["sentences"]) for d in drafts), "sentences,",
          sum(len(d["questions"]) for d in drafts), "questions")


if __name__ == "__main__":
    main()
