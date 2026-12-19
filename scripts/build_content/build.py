"""Build Cam20 content and a self-contained review page from the local cache."""

import argparse
from collections import Counter
from dataclasses import dataclass
import json
import math
import os
from pathlib import Path
import struct
import subprocess
import sys
from tempfile import TemporaryDirectory
from urllib.parse import quote

from blanks import COVERAGE, assign_ids, frequent, frequency, keypoints
from common import (DEFAULT_BOOK, OUT, RAW, REVIEW, acoustics_file, audio_files, book_id,
                    book_out, book_raw, book_review, data_dir, master_file,
                    number, read_json, write_json)
from segment import POST_BUFFER, PRE_BUFFER, Line, segment
from validate import validate


@dataclass
class Part:
    meta: dict
    lines: list[Line]
    original: Path
    issues: list

    @property
    def sentences(self):
        return [line.sentence for line in self.lines]


def read_parts(raw, pre, post, book=DEFAULT_BOOK):
    parts = []
    for test in range(1, 5):
        if not (raw / data_dir(test, book)).is_dir():
            continue
        questions = read_json(raw / master_file(test, book))["questions"]
        for section in range(1, 5):
            path = raw / acoustics_file(test, section, book)
            if not path.exists():
                continue
            sid = f"t{test}s{section}"
            issues = []
            qs = [q for q in questions if q["part"] == section]
            try:
                lines = segment(read_json(path), sid, issues, pre, post)
                keypoints(sid, lines, qs, issues)
            except (ValueError, KeyError, TypeError, AttributeError) as exc:
                raise ValueError(f"{path} ({sid}): {exc}") from exc
            title = next((topic.split(":", 1)[0].strip() for q in qs
                          if (topic := (q.get("topic_info") or {}).get("topic_title"))), "")
            meta = dict(id=sid, test=test, section=section, title=title or f"Test {test} Section {section}")
            candidates = [raw / p for p in audio_files(test, section, book)]
            original = next((p for p in candidates if p.is_file()), candidates[0])
            parts.append(Part(meta, lines, original, issues))
    if not parts:
        raise ValueError(f"no part acoustics files found in {raw}/data/ielts_{book}_test_*/")
    return parts


def _decode_rms_frames(ffmpeg, original, frame_ms=20):
    """Decode audio once to 16kHz mono PCM and return per-frame RMS values."""
    sr = 16000
    step = sr * frame_ms // 1000
    cmd = [ffmpeg, "-nostdin", "-loglevel", "error", "-i", str(original),
           "-ac", "1", "-ar", str(sr), "-f", "s16le", "-"]
    try:
        proc = subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL)
        pcm, _ = proc.communicate()
        if proc.returncode != 0:
            return None, frame_ms / 1000.0
    except OSError:
        return None, frame_ms / 1000.0
    if len(pcm) < step * 2:
        return None, frame_ms / 1000.0
    samples = struct.unpack("<" + "h" * (len(pcm) // 2), pcm)
    rms = []
    for i in range(0, len(samples) - step + 1, step):
        chunk = samples[i:i + step]
        rms.append(math.sqrt(sum(x * x for x in chunk) / step))
    return rms, frame_ms / 1000.0


def refine_clips(ffmpeg, part):
    """Snap both clip_start (backward) and clip_end (forward) into real silence."""
    rms, dt = _decode_rms_frames(ffmpeg, part.original)
    if not rms:
        return
    total_sec = len(rms) * dt
    silence_thresh = 140.0
    lines = part.lines

    # Pass 1: snap clip_start backward if Whisper's start landed after speech onset.
    for i, line in enumerate(lines):
        start = line.sentence["start"]
        prev_end = lines[i - 1].sentence["end"] if i > 0 else 0.0
        # Search backward up to 0.35s before Whisper's start (without crossing prev sentence's end).
        lo_s = max(prev_end, start - 0.35)
        f_start = min(len(rms) - 1, max(0, int(start / dt)))
        f_lo = min(f_start, max(0, int(lo_s / dt)))
        if f_start > f_lo and rms[f_start] >= silence_thresh:
            # Speech already started at or before Whisper's start; walk backward into silence.
            quiet_run = 0
            snapped_start = None
            for f in range(f_start, f_lo - 1, -1):
                if rms[f] < silence_thresh:
                    quiet_run += 1
                    if quiet_run >= 2:
                        snapped_start = max(0.0, f * dt)
                        break
                else:
                    quiet_run = 0
            if snapped_start is None:
                best_f = min(range(f_lo, f_start + 1), key=lambda f: rms[f])
                snapped_start = max(0.0, best_f * dt)
            line.clip_start = min(line.clip_start, snapped_start)
        else:
            # Whisper's start is in silence; still give a generous 0.14s lead-in if free.
            lead_lo = max(prev_end, start - 0.14)
            f_lead = max(0, int(lead_lo / dt))
            if all(rms[f] < silence_thresh for f in range(f_lead, f_start + 1)):
                line.clip_start = min(line.clip_start, lead_lo)

    # Pass 2: snap clip_end forward past Whisper's early word-end into real post-word silence.
    for i, line in enumerate(lines):
        end = line.sentence["end"]
        next_start = lines[i + 1].sentence["start"] if i + 1 < len(lines) else total_sec
        hi = min(total_sec, end + 0.80, max(end + 0.55, next_start + 0.30))
        lo = min(hi, end + 0.04)
        f_lo = max(0, int(lo / dt))
        f_hi = min(len(rms) - 1, int(hi / dt))
        if f_hi <= f_lo:
            continue
        quiet_run = 0
        snapped = None
        for f in range(f_lo, f_hi + 1):
            if rms[f] < silence_thresh:
                quiet_run += 1
                if quiet_run >= 6:
                    snapped = min(total_sec, (f - 2) * dt)
                    break
            else:
                quiet_run = 0
        if snapped is None:
            best_f = min(range(f_lo, f_hi + 1), key=lambda f: rms[f])
            snapped = min(total_sec, (best_f + 1) * dt)
        line.clip_end = max(line.clip_end, snapped)
        # Never push next line's clip_start past its actual speech onset; only clamp if overlap.
        if i + 1 < len(lines) and line.clip_end > lines[i + 1].clip_start:
            # Find the quietest frame between end and next line's start+0.25 to split cleanly.
            mid_lo = max(0, int(end / dt))
            mid_hi = min(len(rms) - 1, int(min(total_sec, next_start + 0.25) / dt))
            if mid_hi > mid_lo:
                split_f = min(range(mid_lo, mid_hi + 1), key=lambda f: rms[f])
                split_t = split_f * dt
                line.clip_end = max(end + 0.05, split_t)
                lines[i + 1].clip_start = min(split_t, lines[i + 1].clip_end - 0.05)


def cut(ffmpeg, part, dest):
    if not part.original.is_file():
        raise FileNotFoundError(part.original)
    refine_clips(ffmpeg, part)
    for line in part.lines:
        path = dest / line.sentence["audio"]
        path.parent.mkdir(parents=True, exist_ok=True)
        command = [ffmpeg, "-nostdin", "-loglevel", "error", "-y", "-ss", f"{line.clip_start:.6f}",
                   "-i", str(part.original), "-t", f"{line.clip_end - line.clip_start:.6f}",
                   "-map", "0:a:0", "-af", "aresample=44100:out_sample_fmt=s16p", "-c:a", "libmp3lame", str(path)]
        try:
            subprocess.run(command, check=True)
        except FileNotFoundError as exc:
            raise OSError(f"ffmpeg not found: {ffmpeg}; specify --ffmpeg or use --skip-audio") from exc
        if not path.is_file() or not path.stat().st_size:
            raise OSError(f"ffmpeg produced no audio for {path}")


def relative_url(path, base):
    return quote(Path(os.path.relpath(path.resolve(), base.resolve())).as_posix())


def write_review(parts, out, review, stage):
    entries = []
    for part in parts:
        entries.append(dict(id=part.meta["id"], title=part.meta["title"], sentences=part.sentences,
                            original=relative_url(part.original, review), content=relative_url(out, review) + "/",
                            issues=part.issues))
    # JSON is inline so opening file:// needs no fetch or local server.
    payload = json.dumps(entries, ensure_ascii=False, allow_nan=False).replace("<", "\\u003c")
    template = Path(__file__).with_name("review.html").read_text(encoding="utf-8")
    (stage / "review.html").write_text(template.replace("__REVIEW_DATA__", payload), encoding="utf-8")
    write_json(stage / "issues.json", [issue for part in parts for issue in part.issues])


def build(raw, out, review, *, skip_audio=False, ffmpeg="ffmpeg", coverage=COVERAGE,
          pre=PRE_BUFFER, post=POST_BUFFER, book=DEFAULT_BOOK):
    if not number(coverage) or not 0 < coverage <= 1:
        raise ValueError("--coverage must be in (0, 1]")
    if not all(number(n) and n >= 0 for n in (pre, post)):
        raise ValueError("audio buffers must be finite and nonnegative")
    parts = read_parts(raw, pre, post, book=book)
    counts = Counter()
    for part in parts:
        counts.update(frequency(part.lines))
    metas = []
    for part in parts:
        sid = part.meta["id"]
        frequent(part.lines, counts, coverage)
        assign_ids(sid, part.lines)
        blanks = [blank for s in part.sentences for blank in s["blanks"]]
        metas.append(dict(part.meta, sentenceCount=len(part.lines), blankCount=len(blanks),
                          keyPointCount=sum(b["kind"] == "keypoint" for b in blanks)))

    out.mkdir(parents=True, exist_ok=True)
    review.mkdir(parents=True, exist_ok=True)
    existing = {p.stem for p in out.glob("t[1-4]s[1-4].json")}
    extra = existing - {part.meta["id"] for part in parts}
    if extra:
        raise ValueError(f"{out} contains sections absent from the input: {', '.join(sorted(extra))}. "
                         "Include their source files or choose a different --out directory.")
    # Finish all encoding and validation before replacing files from an earlier build.
    with TemporaryDirectory(dir=out) as dest_dir, TemporaryDirectory(dir=review) as review_dir:
        dest, audit = Path(dest_dir), Path(review_dir)
        for part in parts:
            write_json(dest / (part.meta["id"] + ".json"), dict(part.meta, sentences=part.sentences))
            if not skip_audio:
                cut(ffmpeg, part, dest)
        write_json(dest / "index.json", dict(book=book_id(book), sections=metas))
        write_review(parts, out, review, audit)
        errors = validate(dest, check_audio=not skip_audio, expected_book=book_id(book))
        for path in audit.iterdir():
            path.replace(review / path.name)
        if errors:
            raise ValueError("\n".join(errors) + f"\nReview details in {review}")
        for path in sorted(dest.rglob("*")):
            if path.is_file() and path.name != "index.json":
                final = out / path.relative_to(dest)
                final.parent.mkdir(parents=True, exist_ok=True)
                path.replace(final)
        (dest / "index.json").replace(out / "index.json")
    print(f"Built {len(parts)} section(s) in {out}; review: {review / 'review.html'}")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--book", type=int, default=DEFAULT_BOOK)
    parser.add_argument("--raw", type=Path, default=None)
    parser.add_argument("--out", type=Path, default=None)
    parser.add_argument("--review", type=Path, default=None)
    parser.add_argument("--skip-audio", action="store_true")
    parser.add_argument("--ffmpeg", default="ffmpeg")
    parser.add_argument("--coverage", type=float, default=COVERAGE, help="target fraction of sentences with blanks")
    parser.add_argument("--pre-buffer", type=float, default=PRE_BUFFER, metavar="SECONDS")
    parser.add_argument("--post-buffer", type=float, default=POST_BUFFER, metavar="SECONDS")
    args = parser.parse_args()
    raw = args.raw or book_raw(args.book)
    out = args.out or book_out(args.book)
    review = args.review or book_review(args.book)
    try:
        build(raw, out, review, skip_audio=args.skip_audio, ffmpeg=args.ffmpeg,
              coverage=args.coverage, pre=args.pre_buffer, post=args.post_buffer, book=args.book)
    except (OSError, ValueError, KeyError, TypeError, subprocess.CalledProcessError) as exc:
        print(exc, file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
