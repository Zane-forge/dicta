"""Validate an entire Cam20 output directory, including partial test builds."""

import argparse
from pathlib import Path
import re
import sys

from common import DEFAULT_BOOK, MAX_BLANKS, OUT, book_id, book_out, number, read_json

IDENTITY = {"id": str, "test": int, "section": int, "title": str}
COUNTS = {"sentenceCount": int, "blankCount": int, "keyPointCount": int}
SENTENCE = dict(index=int, audio=str, start="number", end="number", text=str, blanks=list)
BLANK = dict(id=str, kind=str, questionNo=(int, type(None)), charStart=int, charEnd=int,
             answer=str, accepted=list)
SECTION_ID = re.compile(r"t[1-4]s[1-4]")
DIRTY_TEXT_RULES = (
    ("url or audio link", re.compile(r"https?://|www\.|\.(?:mp3|wav|m4a)\b|ieltstrainingonline|ielts\.org", re.I)),
    (
        "website boilerplate",
        re.compile(
            r"privacy policy|terms and conditions|disclaimer\s+copyright|copyright\s*©|registered trademark|"
            r"not affiliated,\s*approved or endorsed|share this\s+facebook|search\s+search\s+cam|"
            r"cam\s+(?:reading|listening)\s+test|listening\s+test\s+writing\s+test|"
            r"answer\s+cam\s+\d+\s+listening\s+test|vocabulary\s+writing\s+task|"
            r"practice\s+test\s+about\s+us|about\s+us\s+contact\s+us|\bcam\s+\d+\s+listening\s+test\b",
            re.I,
        ),
    ),
    (
        "leaked answer key",
        re.compile(
            r"(?:^|\s)1(?:&2)?\s+\S+.*\s2(?:&3)?\s+\S+.*\s3(?:&4)?\s+\S+"
            r"|(?:^|\s)11(?:&12)?\s+\S+.*\s1[23](?:&14)?\s+\S+"
            r"|(?:^|\s)21(?:&22)?\s+\S+.*\s2[23](?:&24)?\s+\S+"
            r"|(?:^|\s)31(?:&32)?\s+\S+.*\s3[23](?:&34)?\s+\S+"
        ),
    ),
    ("divider dashes", re.compile(r"-{4,}|_{4,}|={4,}")),
    ("question marker", re.compile(r"(?<![A-Za-z0-9])Q\d{1,2}(?:\b|/)")),
    ("speaker prefix", re.compile(r"(?<![A-Za-z])[A-Z]{3,}(?:\s+[A-Z]{2,})*:\s")),
    ("copyright symbol", re.compile(r"[©®™]")),
)


def check_sentence_text(text, where, errors):
    for label, pattern in DIRTY_TEXT_RULES:
        if pattern.search(text):
            errors.append(f"{where}.text: contains {label}")


def fields(obj, schema, where, errors):
    if type(obj) is not dict:
        errors.append(f"{where}: expected object")
        return False
    for key in sorted(obj.keys() - schema.keys()):
        errors.append(f"{where}.{key}: unexpected field")
    valid = True
    for key, expected in schema.items():
        value = obj.get(key)
        if expected == "number":
            ok = number(value)
        elif isinstance(expected, tuple):
            ok = type(value) in expected
        else:
            ok = type(value) is expected
        if key not in obj or not ok:
            valid = False
            errors.append(f"{where}.{key}: missing or invalid type")
        elif type(value) is str and not value.strip():
            errors.append(f"{where}.{key}: empty string")
    return valid


def check_blank(blank, sid, text, seen, questions, where, errors):
    if not fields(blank, BLANK, where, errors):
        return
    bid = blank["id"]
    if not re.fullmatch(sid + r"-b\d{3,}", bid):
        errors.append(f"{where}.id: invalid format {bid!r}")
    if bid in seen:
        errors.append(f"{where}.id: duplicate {bid!r}")
    seen.add(bid)
    kind, no = blank["kind"], blank["questionNo"]
    if kind == "keypoint":
        if type(no) is not int or not 1 <= no <= 40:
            errors.append(f"{where}.questionNo: expected 1–40")
        elif (sid[:2], no) in questions:
            errors.append(f"{where}.questionNo: repeated Q{no} in test")
        questions.add((sid[:2], no))
    elif kind != "frequent" or no is not None:
        errors.append(f"{where}: invalid kind or questionNo")
    accepted = blank["accepted"]
    if any(type(v) is not str or not v.strip() for v in accepted):
        errors.append(f"{where}.accepted: expected nonempty strings")
    elif len(set(accepted)) != len(accepted) or blank["answer"] in accepted:
        errors.append(f"{where}.accepted: duplicates or includes answer")
    a, b = blank["charStart"], blank["charEnd"]
    if not 0 <= a < b <= len(text) or text[a:b] not in [blank["answer"], *accepted]:
        errors.append(f"{where}: character slice [{a}:{b}] does not match answer/accepted")
    elif any(ord(ch) > 0xffff for ch in text[:b]):
        # The published offsets must also select the identical substring in JS String.slice.
        errors.append(f"{where}: Python and UTF-16 character offsets differ")


def check_section(data, sid, meta, out, check_audio, seen, questions, errors):
    if not fields(data, {**IDENTITY, "sentences": list}, sid, errors):
        return
    if data["id"] != sid or data["test"] != int(sid[1]) or data["section"] != int(sid[3]):
        errors.append(f"{sid}: identity does not match filename")
    if meta and any(data[k] != meta.get(k) for k in IDENTITY):
        errors.append(f"{sid}: metadata disagrees with index")
    sentences = data["sentences"]
    blank_count = key_count = 0
    previous_end = 0
    for i, sentence in enumerate(sentences):
        where = f"{sid}.sentences[{i}]"
        if not fields(sentence, SENTENCE, where, errors):
            continue
        if sentence["index"] != i:
            errors.append(f"{where}.index: expected {i}")
        check_sentence_text(sentence["text"], where, errors)
        start, end = sentence["start"], sentence["end"]
        if not 0 <= start < end or start < previous_end:
            errors.append(f"{where}: invalid or overlapping time range")
        if round(start, 2) != start or round(end, 2) != end:
            errors.append(f"{where}: expected centisecond precision")
        previous_end = end
        path = f"audio/{sid}/{i:03d}.mp3"
        if sentence["audio"] != path:
            errors.append(f"{where}.audio: expected {path}")
        if check_audio and not (out / path).is_file():
            errors.append(f"{where}.audio: missing {path}")
        blanks = sentence["blanks"]
        blank_count += len(blanks)
        if len(blanks) > MAX_BLANKS:
            errors.append(f"{where}: more than {MAX_BLANKS} blanks")
        previous = 0
        for j, blank in enumerate(blanks):
            at = f"{where}.blanks[{j}]"
            check_blank(blank, sid, sentence["text"], seen, questions, at, errors)
            if type(blank) is dict:
                key_count += blank.get("kind") == "keypoint"
                a, b = blank.get("charStart"), blank.get("charEnd")
                if type(a) is int and type(b) is int:
                    if a < previous:
                        errors.append(f"{at}: unsorted or overlapping spans")
                    previous = max(previous, b)
    if not sentences or not blank_count:
        errors.append(f"{sid}: section requires sentences and at least one blank")
    counts = dict(sentenceCount=len(sentences), blankCount=blank_count, keyPointCount=key_count)
    if meta:
        for key, count in counts.items():
            if meta.get(key) != count:
                errors.append(f"{sid}.{key}: expected {count}")


def validate(out, check_audio=False, expected_book=None):
    errors = []
    target_book = expected_book or book_id(DEFAULT_BOOK)

    def load(path):
        try:
            return read_json(path)
        except (ValueError, OSError) as exc:
            errors.append(str(exc))
            return None

    index = load(out / "index.json")
    metas = {}
    if fields(index, dict(book=str, sections=list), "index", errors):
        if index["book"] != target_book or not index["sections"]:
            errors.append(f"index: expected book {target_book} and a nonempty sections list")
        for i, meta in enumerate(index["sections"]):
            where = f"index.sections[{i}]"
            if not fields(meta, {**IDENTITY, **COUNTS}, where, errors):
                continue
            sid = meta["id"]
            if not SECTION_ID.fullmatch(sid):
                errors.append(f"{where}.id: invalid section ID")
                continue
            if sid in metas:
                errors.append(f"{where}.id: duplicate {sid}")
            metas[sid] = meta
    on_disk = {p.stem for p in out.glob("t*s*.json") if SECTION_ID.fullmatch(p.stem)}
    seen, questions = set(), set()
    for sid in sorted(metas.keys() | on_disk):
        if sid not in metas:
            errors.append(f"{sid}: missing from index")
        data = load(out / f"{sid}.json")
        check_section(data, sid, metas.get(sid), out, check_audio, seen, questions, errors)
    return errors


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--book", type=int, default=DEFAULT_BOOK)
    parser.add_argument("--out", type=Path, default=None)
    parser.add_argument("--check-audio", action="store_true")
    args = parser.parse_args()
    out = args.out or book_out(args.book)
    errors = validate(out, args.check_audio, expected_book=book_id(args.book))
    if errors:
        print("\n".join(errors), file=sys.stderr)
        return 1
    print("Validation passed.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
