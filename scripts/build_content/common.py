"""Shared cache layout and JSON I/O for Cambridge IELTS content build scripts."""

import json
import math
from pathlib import Path

DEFAULT_BOOK = 20
RAW = Path("raw_data/cam20")
OUT = Path("public/content/cam20")
REVIEW = Path("review")
MAX_BLANKS = 3


def book_id(book=DEFAULT_BOOK):
    return f"cam{book}"


def book_raw(book=DEFAULT_BOOK):
    return Path(f"raw_data/cam{book}")


def book_out(book=DEFAULT_BOOK):
    return Path(f"public/content/cam{book}")


def book_review(book=DEFAULT_BOOK):
    return REVIEW if book == DEFAULT_BOOK else REVIEW / f"cam{book}"


def data_dir(test, book=DEFAULT_BOOK):
    return Path("data") / f"ielts_{book}_test_{test}"


def master_file(test, book=DEFAULT_BOOK):
    return data_dir(test, book) / f"ielts_{book}_test_{test}_master.json"


def acoustics_file(test, part, book=DEFAULT_BOOK):
    return data_dir(test, book) / f"part_{part}_acoustics.json"


def audio_files(test, part, book=DEFAULT_BOOK):
    base = Path(f"IELTS {book}") / f"Test {test}"
    stem = f"cambridge-ielts-{book}-academic-listening-{test}-audio"
    return [base / f"{stem}-{part}.mp3", base / f"{stem}-part-{part}.mp3"]


def read_json(path):
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (ValueError, UnicodeError) as exc:
        raise ValueError(f"{path}: {exc}") from exc


def write_json(path, value):
    path.write_text(json.dumps(value, ensure_ascii=False, indent=2, allow_nan=False) + "\n",
                    encoding="utf-8")


def number(value):
    return type(value) is int or (type(value) is float and math.isfinite(value))
