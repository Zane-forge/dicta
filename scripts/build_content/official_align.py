"""Align official Cambridge Audioscripts (ground-truth text & speaker turns) to TaroFlink
word timestamps + PCM silence valleys, remap cached LLM blanks (0 Codex tokens), and slice audio.
"""

import argparse
from difflib import SequenceMatcher
import html as html_lib
import json
from pathlib import Path
import re
import shutil
import sys
import urllib.request

from blanks import alternatives, context_score, lexemes, whole_form
from build import Part, _decode_rms_frames, cut, refine_clips
from build_book import UA, find_audioscript_url, http_get_text, write_book_review
from common import (MAX_BLANKS, acoustics_file, audio_files, book_id, book_out,
                    book_raw, book_review, master_file, read_json, write_json)
from llm_blanks import CACHE_DIR, find_span
from segment import Line, POST_BUFFER, PRE_BUFFER
from validate import validate

SENT_SPLIT = re.compile(r'(?<=[.!?])\s+(?=[A-Z0-9"“])')
Q_MARKER = re.compile(r"\s*\(Q\d+(?:[-–]\d+)?\)\s*", re.I)


def clean_official_text(text: str) -> str:
    t = Q_MARKER.sub(" ", text)
    t = t.replace("’", "'").replace("‘", "'").replace("“", '"').replace("”", '"')
    t = re.sub(r"\s+([,.;:!?])", r"\1", t)
    t = re.sub(r"\s+", " ", t).strip()
    return t


def parse_all_official_parts(raw_html: str) -> dict[int, list[dict]]:
    cleaned = re.sub(r"(?s)<(script|style).*?</\1>", "", raw_html)
    paras = [
        re.sub(r"\s+", " ", html_lib.unescape(re.sub(r"<[^>]+>", " ", x))).strip()
        for x in re.split(r"</p>|<br\s*/?>|</h\d>", cleaned)
    ]
    parts: dict[int, list[dict]] = {}
    cur = None
    for p in paras:
        if not p:
            continue
        p2 = re.sub(r"^https?://\S+\s+", "", p)
        if p2.startswith("Advertisements "):
            p2 = p2[len("Advertisements "):]
        m = re.search(r"\b(?:PART|SECTION)\s+([1-4])\b", p2, re.I)
        if m and len(p2) < 40 and "\ue01b" not in p2:
            cur = int(m.group(1))
            parts.setdefault(cur, [])
            continue
        if cur is None:
            continue
        if re.match(r"^(?:Share this|Related|Leave a Reply|Previous|Next)", p2):
            cur = None
            continue
        if p2.startswith(("You will hear", "That is the end of", "Now listen", "Before you hear", "First, you have")):
            continue
        if "Advertisements" in p2 and len(p2) < 30:
            continue
        m_sp = re.match(r"^([A-Z]{2,}(?:\s+[A-Z]{2,})?):?\s+(.+)$", p2)
        if m_sp:
            parts[cur].append({"speaker": m_sp.group(1), "text": clean_official_text(m_sp.group(2))})
        elif cur in (2, 4):
            parts[cur].append({"speaker": "SPEAKER", "text": clean_official_text(p2)})
        elif parts[cur]:
            parts[cur][-1]["text"] = clean_official_text(parts[cur][-1]["text"] + " " + p2)
    return parts


def fetch_all_official_parts(book: int, raw: Path) -> dict[str, list[dict]]:
    cache = raw / "official_all_parts.json"
    if cache.is_file():
        return read_json(cache)
    out: dict[str, list[dict]] = {}
    for test in range(1, 5):
        url = find_audioscript_url(book, test)
        parts = parse_all_official_parts(http_get_text(url))
        for sec in range(1, 5):
            out[f"t{test}s{sec}"] = parts.get(sec, [])
    cache.parent.mkdir(parents=True, exist_ok=True)
    write_json(cache, out)
    return out


def split_units(turns: list[dict], is_dialogue: bool) -> list[str]:
    units: list[str] = []
    if is_dialogue:
        for tr in turns:
            t = clean_official_text(tr["text"])
            if not t:
                continue
            # Keep speaker turn intact unless very long (>42 words ~ >15s), then split on sentence boundary
            if len(t.split()) > 42:
                sents = [s.strip() for s in SENT_SPLIT.split(t) if s.strip()]
                if len(sents) >= 2:
                    mid = len(t) // 2
                    acc, best_k, best_d = 0, 1, 10**9
                    for k in range(1, len(sents)):
                        acc += len(sents[k - 1]) + 1
                        if abs(acc - mid) < best_d:
                            best_d, best_k = abs(acc - mid), k
                    units.append(" ".join(sents[:best_k]))
                    units.append(" ".join(sents[best_k:]))
                    continue
            units.append(t)
    else:
        sents = []
        for tr in turns:
            t = clean_official_text(tr["text"])
            sents.extend(s.strip() for s in SENT_SPLIT.split(t) if s.strip())
        # Merge < 5 word sentences with adjacent
        i = 0
        while i < len(sents):
            if len(sents[i].split()) < 5 and len(sents) > 1:
                if i + 1 < len(sents) and len((sents[i] + " " + sents[i + 1]).split()) <= 38:
                    sents[i + 1] = sents[i] + " " + sents[i + 1]
                    sents.pop(i)
                    continue
                if i > 0:
                    sents[i - 1] = sents[i - 1] + " " + sents[i]
                    sents.pop(i)
                    continue
            i += 1
        units = sents
    return [u for u in units if u]


def norm_words(text: str) -> list[str]:
    return [
        "ok" if w == "okay" else w
        for w in re.findall(r"[a-z0-9']+", text.lower().replace("’", "'"))
    ]


def align_official_to_audio(units: list[str], acoustics: dict, ffmpeg: str, original: Path) -> list[tuple[str, float, float]]:
    w_objs = acoustics["words"]
    w_toks = []
    w_idx = []
    for i, w in enumerate(w_objs):
        for tok in norm_words(w["word"]):
            w_toks.append(tok)
            w_idx.append(i)

    u_toks = []
    u_owner = []
    for ui, u in enumerate(units):
        for tok in norm_words(u):
            u_toks.append(tok)
            u_owner.append(ui)

    sm = SequenceMatcher(None, u_toks, w_toks, autojunk=False)
    anchors: dict[int, list[tuple[int, int]]] = {ui: [] for ui in range(len(units))}
    for i, j, n in sm.get_matching_blocks():
        for k in range(n):
            anchors[u_owner[i + k]].append((i + k, w_idx[j + k]))

    # Compute raw start/end per unit, detecting stretched Whisper words (duration > 1.2s)
    raw_bounds: list[list[float | None]] = []
    for ui in range(len(units)):
        pts = anchors[ui]
        if not pts:
            raw_bounds.append([None, None])
            continue
        first_wi = pts[0][1]
        last_wi = pts[-1][1]
        st = w_objs[first_wi]["start"]
        # If the last matched word was abnormally stretched (e.g. 134.25-137.67s), mark end as open for silence split
        last_w = w_objs[last_wi]
        en = last_w["end"]
        if last_w["end"] - last_w["start"] > 1.2:
            en = last_w["start"] + 0.35
        raw_bounds.append([st, en])

    # Interpolate any missing units cleanly between neighbors
    dur_total = float(acoustics["duration_sec"])
    for ui in range(len(units)):
        if raw_bounds[ui][0] is None:
            prev_e = next((raw_bounds[k][1] for k in range(ui - 1, -1, -1) if raw_bounds[k][1] is not None), 0.0)
            next_s = next((raw_bounds[k][0] for k in range(ui + 1, len(units)) if raw_bounds[k][0] is not None), dur_total)
            raw_bounds[ui] = [prev_e, max(prev_e + 0.5, next_s)]

    # Decode PCM once to find exact speaker-change silence valleys in any unanchored gap
    rms, dt = _decode_rms_frames(ffmpeg, original)

    # Fix boundaries between consecutive units where Whisper dropped words or stretched a word
    for ui in range(len(units) - 1):
        e = raw_bounds[ui][1]
        ns = raw_bounds[ui + 1][0]
        if rms and ns > e + 0.6 and ns - e < 12.0:
            # Find the deepest/longest silence valley in [e + 0.15, ns - 0.10]
            # (specifically handles skipped speaker-turn words like "opportunity for her to do that? Well,")
            f_lo = max(0, int((e + 0.15) / dt))
            f_hi = min(len(rms) - 1, int((ns - 0.05) / dt))
            if f_hi > f_lo + 4:
                # Find longest run below 160 RMS (preferring the silence closest to ns - 0.5s where speaker switched)
                runs = []
                run_s = None
                for f in range(f_lo, f_hi + 1):
                    if rms[f] < 160.0:
                        if run_s is None:
                            run_s = f
                    else:
                        if run_s is not None:
                            runs.append((f - run_s, run_s, f))
                            run_s = None
                if run_s is not None:
                    runs.append((f_hi + 1 - run_s, run_s, f_hi + 1))
                if runs:
                    # Pick longest pause >= 0.20s (10 frames), or overall longest pause
                    long_runs = [r for r in runs if r[0] >= 10]
                    best = (long_runs[-1] if long_runs else max(runs, key=lambda r: r[0]))
                    mid_t = ((best[1] + best[2]) / 2.0) * dt
                    raw_bounds[ui][1] = mid_t
                    raw_bounds[ui + 1][0] = mid_t
        elif e > ns:
            mid = (e + ns) / 2.0
            raw_bounds[ui][1] = mid
            raw_bounds[ui + 1][0] = mid

    # Ensure strictly monotonic valid centisecond ranges
    result = []
    prev_e = 0.0
    for ui, u in enumerate(units):
        st = round(max(prev_e, float(raw_bounds[ui][0])), 2)
        en = round(max(st + 0.25, float(raw_bounds[ui][1])), 2)
        en = min(en, round(dur_total, 2))
        if en <= st:
            continue
        result.append((u, st, en))
        prev_e = en
    return result


def attach_blanks(sid: str, sentences: list[dict], questions: list[dict], cached_llm_phrases: list[str]):
    # 1. Keypoints from master.json
    for q in questions:
        if q.get("options") is not None:
            continue
        qtype = (q.get("type") or "").lower()
        if any(k in qtype for k in ("match", "map", "multiple", "multi_select", "choice")):
            continue
        forms = alternatives(q)
        if len(forms[0]) == 1 and forms[0].isalpha():
            continue
        quote = lexemes((q.get("trap_analysis") or {}).get("target_quote") or "")
        win = q["timestamps"]
        best = None
        for form in forms:
            pat = whole_form(form)
            for s in sentences:
                for m in pat.finditer(s["text"]):
                    a, b = m.span()
                    sc = context_score(lexemes(s["text"][:a]), lexemes(s["text"][b:]), quote, lexemes(m[0]))
                    in_win = (s["end"] >= win["start_sec"] - 3.0 and s["start"] <= win["end_sec"] + 10.0)
                    dist = abs((s["start"] + s["end"]) / 2.0 - (win["start_sec"] + win["end_sec"]) / 2.0)
                    rank = (sc >= len(lexemes(form)) + 1, sc, in_win, form == forms[0], -dist)
                    if best is None or rank > best[0]:
                        best = (rank, s, a, b, forms)
        if best is not None:
            _, s, a, b, forms = best
            if len(s["blanks"]) < MAX_BLANKS and not any(bl["charStart"] < b and bl["charEnd"] > a for bl in s["blanks"]):
                lit = s["text"][a:b]
                accepted = list(dict.fromkeys([*forms, lit]))[1:]
                s["blanks"].append(dict(
                    id="", kind="keypoint", questionNo=q["q_num"],
                    charStart=a, charEnd=b, answer=forms[0], accepted=accepted
                ))

    # 2. Remap cached LLM high-frequency phrases directly onto official sentences (0 tokens!)
    used_phrases = set()
    for ph in cached_llm_phrases:
        key = ph.lower()
        if key in used_phrases:
            continue
        for s in sentences:
            if len(s["blanks"]) >= MAX_BLANKS:
                continue
            span = find_span(s["text"], ph)
            if not span:
                continue
            a, b = span
            if any(bl["charStart"] < b and bl["charEnd"] > a for bl in s["blanks"]):
                continue
            s["blanks"].append(dict(
                id="", kind="frequent", questionNo=None,
                charStart=a, charEnd=b, answer=s["text"][a:b], accepted=[]
            ))
            used_phrases.add(key)
            break

    seq = 1
    for s in sentences:
        s["blanks"].sort(key=lambda bl: bl["charStart"])
        for bl in s["blanks"]:
            bl["id"] = f"{sid}-b{seq:03d}"
            seq += 1


def rebuild_section(book: int, sid: str, ffmpeg: str):
    bid = book_id(book)
    raw = book_raw(book)
    out = book_out(book)
    review = book_review(book)
    test, sec_no = int(sid[1]), int(sid[3])

    official_all = fetch_all_official_parts(book, raw)
    turns = official_all.get(sid) or []
    if not turns:
        print(f"[{bid} {sid}] WARN: no official turns parsed, keeping existing section", flush=True)
        return
    acoustics = read_json(raw / acoustics_file(test, sec_no, book))
    questions = [q for q in read_json(raw / master_file(test, book))["questions"] if q["part"] == sec_no]
    candidates = [raw / p for p in audio_files(test, sec_no, book)]
    original = next((p for p in candidates if p.is_file()), candidates[0])

    units = split_units(turns, is_dialogue=(sec_no in (1, 3)))
    aligned = align_official_to_audio(units, acoustics, ffmpeg, original)

    old_sec = read_json(out / f"{sid}.json")
    sentences = [
        dict(index=i, audio=f"audio/{sid}/{i:03d}.mp3", start=st, end=en, text=txt, blanks=[])
        for i, (txt, st, en) in enumerate(aligned)
    ]

    # Load cached LLM phrases (from book cache or legacy cam20 cache)
    cache_p = CACHE_DIR / bid / f"{sid}.json"
    if not cache_p.is_file() and book == 20:
        cache_p = CACHE_DIR / f"{sid}.json"
    cached_phrases = []
    if cache_p.is_file():
        for row in read_json(cache_p):
            for ph in (row.get("blanks") or []):
                if isinstance(ph, str):
                    cached_phrases.append(ph)
    attach_blanks(sid, sentences, questions, cached_phrases)

    new_sec = dict(id=sid, test=test, section=sec_no, title=old_sec["title"], sentences=sentences)
    write_json(out / f"{sid}.json", new_sec)

    # Re-slice audio cleanly
    sec_audio_dir = out / "audio" / sid
    if sec_audio_dir.is_dir():
        shutil.rmtree(sec_audio_dir)
    lines = []
    for i, s in enumerate(sentences):
        prev_e = sentences[i - 1]["end"] if i > 0 else 0.0
        next_s = sentences[i + 1]["start"] if i + 1 < len(sentences) else s["end"] + 1.0
        lines.append(Line(s, [], max(prev_e, s["start"] - PRE_BUFFER), min(next_s, s["end"] + POST_BUFFER)))
    part = Part({k: new_sec[k] for k in ("id", "test", "section", "title")}, lines, original, [])
    cut(ffmpeg, part, out)

    # Update index.json & review.html
    idx = read_json(out / "index.json")
    blanks = [b for s in sentences for b in s["blanks"]]
    for m in idx["sections"]:
        if m["id"] == sid:
            m["sentenceCount"] = len(sentences)
            m["blankCount"] = len(blanks)
            m["keyPointCount"] = sum(b["kind"] == "keypoint" for b in blanks)
    write_json(out / "index.json", idx)

    all_secs = [read_json(out / f"{m['id']}.json") for m in idx["sections"]]
    issues_p = review / "issues.json"
    issues_by_sid = {}
    if issues_p.is_file():
        for iss in read_json(issues_p):
            if iss.get("section") != sid:
                issues_by_sid.setdefault(iss.get("section"), []).append(iss)
    write_book_review(book, all_secs, issues_by_sid, raw, out, review)

    errs = validate(out, check_audio=True, expected_book=bid)
    if errs:
        print("\n".join(errs), file=sys.stderr)
        sys.exit(1)
    kps = sum(b["kind"] == "keypoint" for b in blanks)
    print(f"[{bid} {sid}] Official-aligned & validated: {len(sentences)} turns, {len(blanks)} blanks ({kps} keypoints)")


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--book", type=int, required=True, choices=[16, 17, 18, 19, 20])
    p.add_argument("--sections", default="all", help="comma-separated section ids like t1s1, or 'all'")
    p.add_argument("--ffmpeg", default="ffmpeg")
    args = p.parse_args()
    sids = [f"t{t}s{s}" for t in range(1, 5) for s in range(1, 5)] if args.sections == "all" else [x.strip() for x in args.sections.split(",")]
    for sid in sids:
        rebuild_section(args.book, sid, args.ffmpeg)


if __name__ == "__main__":
    main()
