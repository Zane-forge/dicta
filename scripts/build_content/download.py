"""Cache the specified tests, preserving upstream paths and canonical audio names."""

import argparse
from contextlib import suppress
from http.client import HTTPException
from pathlib import Path
import re
import shutil
import sys
from tempfile import NamedTemporaryFile
from urllib.error import HTTPError
from urllib.parse import quote
from urllib.request import urlopen

from common import DEFAULT_BOOK, RAW, acoustics_file, audio_files, book_raw, master_file


def parse_tests(value):
    items = value.split(",")
    if any(item.strip() not in ("1", "2", "3", "4") for item in items):
        raise argparse.ArgumentTypeError("use comma-separated test numbers 1 to 4")
    return sorted({int(item) for item in items})


def fetch(repo, cache, candidates, force):
    dest = cache / candidates[0]
    if dest.is_file() and not force:
        return
    dest.parent.mkdir(parents=True, exist_ok=True)
    for candidate in candidates:
        url = f"https://raw.githubusercontent.com/{repo}/HEAD/{quote(candidate.as_posix())}"
        try:
            with urlopen(url, timeout=60) as response:
                temp = None
                try:
                    with NamedTemporaryFile(dir=dest.parent, delete=False) as stream:
                        temp = Path(stream.name)
                        shutil.copyfileobj(response, stream)
                        size = response.headers.get("Content-Length")
                        if not stream.tell() or (size is not None and stream.tell() != int(size)):
                            raise OSError(f"incomplete download: {url}")
                    temp.replace(dest)
                finally:
                    if temp:
                        with suppress(FileNotFoundError):
                            temp.unlink()
            return
        except HTTPError as exc:
            exc.close()
            if exc.code != 404:
                raise OSError(f"{url}: {exc}") from exc
    raise FileNotFoundError(f"{repo}: no source found for " + ", ".join(map(str, candidates)))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--repo", default="TaroFlink/ielts-listening-practice", metavar="OWNER/REPO")
    parser.add_argument("--book", type=int, default=DEFAULT_BOOK)
    parser.add_argument("--raw", type=Path, default=None)
    parser.add_argument("--tests", type=parse_tests, default="1,2,3,4")
    parser.add_argument("--force", action="store_true")
    args = parser.parse_args()
    raw = args.raw or book_raw(args.book)
    if not re.fullmatch(r"[\w.-]+/[\w.-]+", args.repo):
        parser.error("--repo must be OWNER/REPO")
    try:
        for test in args.tests:
            fetch(args.repo, raw, [master_file(test, args.book)], args.force)
            for part in range(1, 5):
                fetch(args.repo, raw, [acoustics_file(test, part, args.book)], args.force)
                fetch(args.repo, raw, audio_files(test, part, args.book), args.force)
    except (OSError, ValueError, HTTPException) as exc:
        print(exc, file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
