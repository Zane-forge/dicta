#!/usr/bin/env python3
"""Build IELTS paper content (completion, choice, matching, map) and blind catalog from local raw_data."""

from __future__ import annotations

import argparse
import json
import math
import re
import shutil
import sys
from pathlib import Path
from typing import Any

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from catalog_io import merge_file

RAW_ROOT = Path("raw_data")
OUT_ROOT = Path("public/content/papers")
REVIEW_ROOT = Path("review/papers")

KIND_MAP = {
    "note_completion": "completion",
    "form_completion": "completion",
    "table_completion": "completion",
    "summary_completion": "completion",
    "sentence_completion": "completion",
    "flow_chart_completion": "completion",
    "flowchart_completion": "completion",
    "short_answer": "completion",
    "multiple_choice": "choice",
    "multi_select_2_of_5": "choice",
    "multi_select": "choice",
    "matching": "matching",
    "map_labeling": "map",
    "map_labelling": "map",
    "plan_labeling": "map",
    "plan_labelling": "map",
    "diagram_labeling": "map",
    "diagram_labelling": "map",
}

SUPPORTED_KINDS = {"completion", "choice", "matching", "map"}
INDEPENDENT_KINDS = {"matching", "map"}
KIND_ORDER = {"completion": 0, "choice": 1, "matching": 2, "map": 3}
MATCHING_BOXES_PATH = RAW_ROOT / "matching_boxes.json"
MAP_SOURCES_PATH = RAW_ROOT / "map_sources.json"
MAPS_RAW_DIR = RAW_ROOT / "maps"
MAP_IMAGE_EXTS = (".jpg", ".jpeg", ".png", ".webp")
SINGLE_OPTION_RE = re.compile(r"^[A-J]$")

# Exact UK/US spelling pairs (same root, same grammatical number).
UK_US_PAIRS = {
    frozenset({"colour", "color"}),
    frozenset({"colours", "colors"}),
    frozenset({"centre", "center"}),
    frozenset({"centres", "centers"}),
    frozenset({"theatre", "theater"}),
    frozenset({"theatres", "theaters"}),
    frozenset({"programme", "program"}),
    frozenset({"programmes", "programs"}),
    frozenset({"neighbour", "neighbor"}),
    frozenset({"neighbours", "neighbors"}),
    frozenset({"metre", "meter"}),
    frozenset({"metres", "meters"}),
    frozenset({"kilometre", "kilometer"}),
    frozenset({"kilometres", "kilometers"}),
    frozenset({"litre", "liter"}),
    frozenset({"litres", "liters"}),
    frozenset({"catalogue", "catalog"}),
    frozenset({"catalogues", "catalogs"}),
    frozenset({"organisation", "organization"}),
    frozenset({"organisations", "organizations"}),
    frozenset({"travelling", "traveling"}),
    frozenset({"cancelled", "canceled"}),
    frozenset({"grey", "gray"}),
    frozenset({"cheque", "check"}),
    frozenset({"cheques", "checks"}),
    frozenset({"favour", "favor"}),
    frozenset({"favours", "favors"}),
    frozenset({"behaviour", "behavior"}),
    frozenset({"harbour", "harbor"}),
    frozenset({"labour", "labor"}),
    frozenset({"defence", "defense"}),
    frozenset({"licence", "license"}),
    frozenset({"practise", "practice"}),
}

WORD_RE = re.compile(r"[a-z0-9]+", re.I)
TIME_RE = re.compile(r"^(\d{1,2})[.:](\d{2})$")
PROMPT_PLACEHOLDER_RE = re.compile(r"\[(\d+)\](?:\.{2,3}|…)?")
SENTENCE_END_RE = re.compile(r"[.?!][\"'”’)\]]*$")
ABBREV_RE = re.compile(r"^(?:mr|mrs|ms|dr|prof|st|etc|e\.g|i\.e|a\.m|p\.m|vs|no)\.$", re.I)
LABELED_QUOTE_RE = re.compile(r"(.*?)\[([A-E])\]")


def resolve_question_kind(q: dict[str, Any]) -> str:
    raw_type = str(q["type"]).strip()
    kind = KIND_MAP[raw_type]
    # Flowchart/summary items whose answers are single box letters (A-J) without word-limit
    # instructions are matching questions, not open-ended word completion.
    if kind == "completion" and not str(q.get("instruction") or "").strip():
        if SINGLE_OPTION_RE.match(str(q.get("target_answer") or "").strip()):
            return "matching"
    return kind


def normalize_token(text: str) -> str:
    return text.strip().replace("\u2019", "'").replace("\u2018", "'")


def strip_format_chars(text: str) -> str:
    """Ignore only apostrophes, hyphens, commas, and spaces so decimals are never conflated with colons."""
    return re.sub(r"['’\-,\s]", "", normalize_token(text).lower())


def is_singular_plural_pair(a: str, b: str) -> bool:
    x, y = a.lower().strip(), b.lower().strip()
    if x == y:
        return False
    short, long = (x, y) if len(x) < len(y) else (y, x)
    if long == short + "s" or long == short + "es":
        return True
    if short.endswith("y") and long == short[:-1] + "ies":
        return True
    if short.endswith("f") and long == short[:-1] + "ves":
        return True
    if short.endswith("fe") and long == short[:-2] + "ves":
        return True
    return False


def is_same_clock_time(a: str, b: str) -> bool:
    ma = TIME_RE.match(a.strip())
    mb = TIME_RE.match(b.strip())
    if not (ma and mb):
        return False
    h1, m1 = int(ma.group(1)), int(ma.group(2))
    h2, m2 = int(mb.group(1)), int(mb.group(2))
    return 0 <= h1 <= 23 and 0 <= m1 <= 59 and h1 == h2 and m1 == m2


def clean_accepted_variants(
    target_answer: str, raw_variants: list[str] | None
) -> tuple[list[str], list[tuple[str, str]]]:
    """Strictly clean acceptable_variants per official IELTS completion scoring."""
    target = normalize_token(target_answer)
    if not target:
        raise ValueError("Empty target_answer")

    kept: list[str] = []
    rejected: list[tuple[str, str]] = []
    seen_lower = {target.lower()}

    for raw in raw_variants or []:
        variant = normalize_token(str(raw))
        if not variant or variant.lower() in seen_lower:
            continue

        if strip_format_chars(variant) == strip_format_chars(target):
            seen_lower.add(variant.lower())
            kept.append(variant)
            continue

        if is_same_clock_time(target, variant):
            seen_lower.add(variant.lower())
            kept.append(variant)
            continue

        if frozenset({target.lower(), variant.lower()}) in UK_US_PAIRS:
            seen_lower.add(variant.lower())
            kept.append(variant)
            continue

        if is_singular_plural_pair(target, variant):
            rejected.append((variant, "单复数差异"))
        elif target.isdigit() and not variant.isdigit():
            rejected.append((variant, "数字英文写法（判分引擎已内置纯数字互认，无需冗余列出）"))
        else:
            rejected.append((variant, "不同词根/同义词或格式改写"))

    return kept, rejected


def flatten_q_nums(raw_q_num: Any) -> list[int]:
    if isinstance(raw_q_num, int):
        return [raw_q_num]
    if isinstance(raw_q_num, list):
        return [int(x) for x in raw_q_num]
    raise ValueError(f"Unexpected q_num: {raw_q_num!r}")


def split_heading_and_body(prompt: str) -> tuple[str | None, str]:
    text = prompt.strip()
    match = PROMPT_PLACEHOLDER_RE.search(text)
    if not match:
        raise ValueError(f"Prompt missing [n] placeholder: {prompt!r}")

    colon_idx = text.find(": ")
    if colon_idx <= 0 or colon_idx > match.start():
        return None, text
    return text[:colon_idx].strip(), text[colon_idx + 2 :].strip()


def fill_template_answer(prompt: str, answer: str) -> str:
    return PROMPT_PLACEHOLDER_RE.sub(answer, prompt).strip()


def detect_leaked_heading(heading: str | None, earlier_questions: list[dict[str, Any]]) -> int | None:
    if not heading:
        return None
    heading_norm = heading.strip().lower()
    for prev in earlier_questions:
        ans = normalize_token(str(prev["target_answer"]))
        if len(ans) < 2:
            continue
        ans_pat = re.compile(r"(?<!\w)" + re.escape(ans) + r"(?!\w)", re.I)
        if not ans_pat.search(heading):
            continue
        _, prev_body = split_heading_and_body(prev["prompt"])
        filled_body = fill_template_answer(prev_body, ans).lower()
        if heading_norm == filled_body or heading_norm in filled_body or filled_body in heading_norm:
            return int(prev["q_num"])
    return None


def split_before_after(text: str, q_num: int) -> tuple[str, str]:
    matches = list(PROMPT_PLACEHOLDER_RE.finditer(text))
    if len(matches) != 1:
        raise ValueError(f"Q{q_num}: expected 1 placeholder, found {len(matches)} in {text!r}")
    m = matches[0]
    if int(m.group(1)) != q_num:
        raise ValueError(f"Q{q_num}: placeholder [{m.group(1)}] does not match q_num")
    before = re.sub(r"^\s*-\s+", "", text[: m.start()])
    return before, text[m.end() :]


def lexemes(text: str) -> list[str]:
    return [m.group(0).lower() for m in WORD_RE.finditer(text)]


def build_word_sentences(acoustics: dict[str, Any]) -> list[dict[str, Any]]:
    """Build true sentence-bounded segments from word-level timestamps so clips never cut mid-sentence."""
    words = acoustics.get("words") or []
    if not words:
        return acoustics.get("segments") or []

    sentences: list[dict[str, Any]] = []
    buf: list[dict[str, Any]] = []
    for w in words:
        text = str(w.get("word") or "").strip()
        if not text:
            continue
        buf.append(w)
        is_end = bool(SENTENCE_END_RE.search(text)) and not bool(ABBREV_RE.match(text))
        # Also split very long unpunctuated stretches (>18s) at commas/pauses if needed
        if is_end:
            sentences.append(
                {
                    "start": float(buf[0]["start"]),
                    "end": float(buf[-1]["end"]),
                    "text": " ".join(str(x["word"]).strip() for x in buf),
                }
            )
            buf = []
    if buf:
        sentences.append(
            {
                "start": float(buf[0]["start"]),
                "end": float(buf[-1]["end"]),
                "text": " ".join(str(x["word"]).strip() for x in buf),
            }
        )
    return sentences if sentences else (acoustics.get("segments") or [])


def split_labeled_quotes(quote: str) -> list[tuple[str, str]]:
    """Split multi-select target_quote like 'foo [A] ... bar [E]' into [('A', 'foo'), ('E', 'bar')]."""
    parts: list[tuple[str, str]] = []
    for match in LABELED_QUOTE_RE.finditer(quote):
        text = re.sub(r"^\s*(?:\.{2,3}|…)\s*", "", match.group(1)).strip()
        letter = match.group(2).strip().upper()
        if text:
            parts.append((letter, text))
    return parts


def match_quote_in_sentences(
    quote: str,
    sentences: list[dict[str, Any]],
    duration_sec: float,
    min_start: float,
    hint_start: float,
    anchor_text: str = "",
) -> tuple[float, float, str] | None:
    quote_words = lexemes(quote)
    ans_words = lexemes(anchor_text)
    if not quote_words and not ans_words:
        return None

    best_score = (-1.0, -1, -1e9)
    best_span: tuple[int, int] | None = None

    n = len(sentences)
    for i in range(n):
        seg_start = float(sentences[i]["start"])
        if seg_start + 8.0 < min_start:
            continue
        for window_len in (1, 2, 3):
            j = i + window_len - 1
            if j >= n:
                break
            win_start = float(sentences[i]["start"])
            win_end = float(sentences[j]["end"])
            if window_len > 1 and win_end - win_start > 32.0:
                continue
            win_text = " ".join(str(sentences[k]["text"]).strip() for k in range(i, j + 1))
            win_words = lexemes(win_text)
            if not win_words:
                continue

            overlap_ratio = 0.0
            contig = 0
            if quote_words:
                q_set = set(quote_words)
                w_set = set(win_words)
                overlap_ratio = len(q_set & w_set) / len(q_set)
                for qi in range(len(quote_words)):
                    for wi in range(len(win_words)):
                        k = 0
                        while (
                            qi + k < len(quote_words)
                            and wi + k < len(win_words)
                            and quote_words[qi + k] == win_words[wi + k]
                        ):
                            k += 1
                        if k > contig:
                            contig = k

            has_ans = int(bool(ans_words) and all(aw in win_words for aw in ans_words))
            dist = abs(win_start - hint_start)
            score = (
                round(overlap_ratio * 10 + contig * 1.5 + has_ans * 3.0, 3),
                -window_len,
                -dist,
            )
            if score > best_score:
                best_score = score
                best_span = (i, j)

    if best_span is not None and best_score[0] >= 3.0:
        i, j = best_span
        clip_start = max(0.0, round(float(sentences[i]["start"]) - 0.25, 2))
        clip_end = min(round(duration_sec, 2), round(float(sentences[j]["end"]) + 0.35, 2))
        spoken = " ".join(str(sentences[k]["text"]).strip() for k in range(i, j + 1))
        return clip_start, clip_end, spoken
    return None


def align_clip_from_acoustics(
    question: dict[str, Any],
    sentences: list[dict[str, Any]],
    duration_sec: float,
    min_start: float,
    anchor_text: str = "",
) -> tuple[float, float, str]:
    quote = ((question.get("trap_analysis") or {}).get("target_quote") or "").strip()
    raw_ts = question.get("timestamps") or {}
    hint_start = float(raw_ts.get("start_sec", 0.0))

    matched = match_quote_in_sentences(quote, sentences, duration_sec, min_start, hint_start, anchor_text)
    if matched is not None:
        clip_start, clip_end, spoken = matched
        return clip_start, clip_end, quote if quote else spoken

    clip_start = max(0.0, round(hint_start, 2))
    clip_end = min(round(duration_sec, 2), round(float(raw_ts.get("end_sec", clip_start + 15.0)), 2))
    if clip_end <= clip_start:
        clip_end = min(round(duration_sec, 2), round(clip_start + 15.0, 2))
    return clip_start, clip_end, quote


def align_choice_clips(
    question: dict[str, Any],
    sentences: list[dict[str, Any]],
    duration_sec: float,
    min_start: float,
    select_count: int,
) -> tuple[float, float, str, list[dict[str, Any]] | None]:
    """Align single-choice or split multi-select quotes into exact sentence-bounded clips."""
    quote = ((question.get("trap_analysis") or {}).get("target_quote") or "").strip()
    raw_ts = question.get("timestamps") or {}
    hint_start = float(raw_ts.get("start_sec", 0.0))

    if select_count > 1:
        labeled = split_labeled_quotes(quote)
        if len(labeled) >= 2:
            clips: list[dict[str, Any]] = []
            cursor = min_start
            for letter, sub_quote in labeled:
                matched = match_quote_in_sentences(sub_quote, sentences, duration_sec, cursor, max(hint_start, cursor))
                if matched is None:
                    # Retry from min_start in case the two answers appeared in reverse quote order
                    matched = match_quote_in_sentences(sub_quote, sentences, duration_sec, min_start, hint_start)
                if matched is not None:
                    start_s, end_s, _ = matched
                    clips.append({"label": f"答案 {letter}", "start": start_s, "end": end_s})
                    cursor = max(cursor, start_s - 2.0)
            if len(clips) >= 2:
                clips.sort(key=lambda item: item["start"])
                return clips[0]["start"], clips[-1]["end"], quote, clips

    clip_start, clip_end, transcript = align_clip_from_acoustics(question, sentences, duration_sec, min_start)
    return clip_start, clip_end, transcript, None


def find_audio_path(book: int, test: int, part: int) -> Path:
    base = RAW_ROOT / f"cam{book}" / f"IELTS {book}" / f"Test {test}"
    stem = f"cambridge-ielts-{book}-academic-listening-{test}-audio"
    for candidate in (base / f"{stem}-{part}.mp3", base / f"{stem}-part-{part}.mp3"):
        if candidate.exists():
            return candidate
    raise FileNotFoundError(f"Missing audio MP3 for cam{book} T{test} P{part} in {base}")


def extract_review_meta(q: dict[str, Any]) -> tuple[str | None, list[str]]:
    trap = q.get("trap_analysis") or {}
    trap_detail = str(trap.get("trap_detail") or "").strip() or None
    distractors = [
        normalize_token(str(d))
        for d in (q.get("distractors") or [])
        if normalize_token(str(d))
    ]
    return trap_detail, distractors


def build_completion_block(
    part_questions: list[dict[str, Any]],
    segments: list[dict[str, Any]],
    duration_sec: float,
    min_start: float,
    audit_events: list[dict[str, Any]],
    group_id: str,
) -> tuple[dict[str, Any], float]:
    parsed_items: list[tuple[str | None, dict[str, Any]]] = []

    for idx, q in enumerate(part_questions):
        q_num = int(q["q_num"])
        raw_prompt = str(q["prompt"]).strip()
        heading, body = split_heading_and_body(raw_prompt)

        leaked_from = detect_leaked_heading(heading, part_questions[:idx])
        if leaked_from is not None:
            audit_events.append(
                {
                    "groupId": group_id,
                    "qNum": q_num,
                    "kind": "leak_stripped",
                    "detail": f"原前缀 {heading!r} 泄露了第 {leaked_from} 题答案，已自动剥离并归入上一分组",
                }
            )
            heading = "__ATTACH_PREV__"

        before, after = split_before_after(body if heading is not None else raw_prompt, q_num)
        answer = normalize_token(str(q["target_answer"]))
        accepted, rejected = clean_accepted_variants(answer, q.get("acceptable_variants"))
        if rejected:
            audit_events.append(
                {
                    "groupId": group_id,
                    "qNum": q_num,
                    "kind": "variants_cleaned",
                    "answer": answer,
                    "kept": accepted,
                    "rejected": rejected,
                }
            )

        clip_start, clip_end, transcript = align_clip_from_acoustics(
            q, segments, duration_sec, min_start, anchor_text=answer
        )
        min_start = max(min_start, clip_start - 2.0)
        trap_detail, distractors = extract_review_meta(q)

        parsed_items.append(
            (
                heading,
                {
                    "number": q_num,
                    "before": before,
                    "after": after,
                    "answer": answer,
                    "accepted": accepted,
                    "clipStart": clip_start,
                    "clipEnd": clip_end,
                    "transcript": transcript,
                    "trapDetail": trap_detail,
                    "distractors": distractors,
                },
            )
        )

    sections: list[dict[str, Any]] = []
    for i, (heading, item) in enumerate(parsed_items):
        if heading == "__ATTACH_PREV__":
            if sections:
                sections[-1]["questions"].append(item)
            else:
                sections.append({"heading": None, "questions": [item]})
            continue

        next_heading = parsed_items[i + 1][0] if i + 1 < len(parsed_items) else None
        if heading is not None and sections and sections[-1]["heading"] == heading:
            sections[-1]["questions"].append(item)
            continue

        inline_label = heading is not None and heading.lower() in {
            "company name",
            "name of restaurant",
            "location",
            "reason for recommendation",
            "other comments",
            "cost of family room per night",
            "this can give the carer",
        }
        if inline_label and next_heading != heading:
            item["before"] = f"{heading}: {item['before']}"
            if next_heading == "__ATTACH_PREV__" or not sections or sections[-1]["heading"] is not None:
                sections.append({"heading": None, "questions": [item]})
            else:
                sections[-1]["questions"].append(item)
            continue

        if heading is None:
            if sections and sections[-1]["heading"] is None:
                sections[-1]["questions"].append(item)
            else:
                sections.append({"heading": None, "questions": [item]})
        else:
            sections.append({"heading": heading, "questions": [item]})

    instructions = sorted({str(q.get("instruction") or "").strip() for q in part_questions if q.get("instruction")})
    instruction = instructions[0] if instructions else "ONE WORD AND/OR A NUMBER"
    nums = [int(q["q_num"]) for q in part_questions]
    return (
        {
            "kind": "completion",
            "firstQuestion": min(nums),
            "lastQuestion": max(nums),
            "instruction": instruction,
            "sections": sections,
        },
        min_start,
    )


def default_choice_instruction(select_count: int, option_keys: list[str]) -> str:
    if select_count == 1:
        if len(option_keys) >= 2:
            head = ", ".join(option_keys[:-1])
            return f"Choose the correct letter, {head} or {option_keys[-1]}."
        return "Choose the correct letter."
    word = {2: "TWO", 3: "THREE"}.get(select_count, str(select_count))
    if len(option_keys) >= 2:
        return f"Choose {word} letters, {option_keys[0]}–{option_keys[-1]}."
    return f"Choose {word} letters."


def normalize_choice_answers(raw_answer: Any, select_count: int, valid_keys: list[str]) -> list[str]:
    if isinstance(raw_answer, list):
        answers = [str(x).strip().upper() for x in raw_answer if str(x).strip()]
    else:
        answers = [part.strip().upper() for part in re.split(r"[,/\s]+", str(raw_answer)) if part.strip()]
    # Deduplicate preserving canonical key order
    deduped = list(dict.fromkeys(answers))
    if len(deduped) != select_count:
        raise ValueError(f"Expected {select_count} choice answers, got {deduped!r}")
    for key in deduped:
        if key not in valid_keys:
            raise ValueError(f"Choice answer {key!r} not in options {valid_keys!r}")
    return deduped


def build_choice_block(
    part_questions: list[dict[str, Any]],
    segments: list[dict[str, Any]],
    duration_sec: float,
    min_start: float,
) -> tuple[dict[str, Any], float]:
    built: list[dict[str, Any]] = []
    all_nums: list[int] = []
    option_keys_sample: list[str] = []
    select_count = len(flatten_q_nums(part_questions[0]["q_num"]))

    for q in part_questions:
        nums = sorted(flatten_q_nums(q["q_num"]))
        all_nums.extend(nums)
        raw_opts = q.get("options")
        if not isinstance(raw_opts, dict) or len(raw_opts) < 2:
            raise ValueError(f"Choice Q{nums}: missing options dict")
        options = [
            {"key": str(k).strip().upper(), "text": str(v).strip()}
            for k, v in raw_opts.items()
            if str(k).strip() and str(v).strip()
        ]
        keys = [o["key"] for o in options]
        if not option_keys_sample:
            option_keys_sample = keys
        answers = normalize_choice_answers(q["target_answer"], len(nums), keys)

        clip_start, clip_end, transcript, clips = align_choice_clips(
            q, segments, duration_sec, min_start, len(nums)
        )
        min_start = max(min_start, clip_start - 2.0)
        trap_detail, distractors = extract_review_meta(q)

        entry: dict[str, Any] = {
            "numbers": nums,
            "selectCount": len(nums),
            "prompt": str(q["prompt"]).strip(),
            "options": options,
            "answers": answers,
            "clipStart": clip_start,
            "clipEnd": clip_end,
            "transcript": transcript,
            "trapDetail": trap_detail,
            "distractors": distractors,
        }
        if clips:
            entry["clips"] = clips
        built.append(entry)

    instructions = sorted({str(q.get("instruction") or "").strip() for q in part_questions if q.get("instruction")})
    instruction = instructions[0] if instructions else default_choice_instruction(select_count, option_keys_sample)
    return (
        {
            "kind": "choice",
            "firstQuestion": min(all_nums),
            "lastQuestion": max(all_nums),
            "instruction": instruction,
            "questions": built,
        },
        min_start,
    )


def strip_shared_colon_prefix(prompts: list[str]) -> tuple[str | None, list[str]]:
    """If every item in a matching group repeats the exact same 'Prefix: ', strip it cleanly."""
    if len(prompts) < 2:
        return None, prompts
    prefixes: list[str] = []
    bodies: list[str] = []
    for p in prompts:
        idx = p.find(": ")
        if idx <= 0:
            return None, prompts
        prefixes.append(p[:idx].strip())
        bodies.append(p[idx + 2 :].strip())
    if len(set(prefixes)) == 1 and all(bodies):
        return prefixes[0], bodies
    return None, prompts


def build_matching_block(
    part_questions: list[dict[str, Any]],
    segments: list[dict[str, Any]],
    duration_sec: float,
    min_start: float,
    box_entry: dict[str, Any],
) -> tuple[dict[str, Any], float]:
    options = [
        {"key": str(o["key"]).strip().upper(), "text": str(o["text"]).strip()}
        for o in box_entry["options"]
    ]
    valid_keys = {o["key"] for o in options}
    raw_prompts = [str(q["prompt"]).strip() for q in part_questions]
    shared_prefix, clean_prompts = strip_shared_colon_prefix(raw_prompts)

    built: list[dict[str, Any]] = []
    nums: list[int] = []
    for q, clean_prompt in zip(part_questions, clean_prompts):
        q_num = int(q["q_num"])
        nums.append(q_num)
        answer = str(q["target_answer"]).strip().upper()
        if answer not in valid_keys:
            raise ValueError(f"Matching Q{q_num}: answer {answer!r} not in box keys {sorted(valid_keys)}")

        clip_start, clip_end, transcript = align_clip_from_acoustics(
            q, segments, duration_sec, min_start
        )
        min_start = max(min_start, clip_start - 2.0)
        trap_detail, distractors = extract_review_meta(q)

        built.append(
            {
                "number": q_num,
                "prompt": clean_prompt,
                "answer": answer,
                "clipStart": clip_start,
                "clipEnd": clip_end,
                "transcript": transcript,
                "trapDetail": trap_detail,
                "distractors": distractors,
            }
        )

    block: dict[str, Any] = {
        "kind": "matching",
        "firstQuestion": min(nums),
        "lastQuestion": max(nums),
        "instruction": str(box_entry["instruction"]).strip(),
        "boxTitle": box_entry.get("boxTitle"),
        "allowReuse": bool(box_entry.get("allowReuse", False)),
        "options": options,
        "questions": built,
    }
    lead_prompt = box_entry.get("leadPrompt") or shared_prefix
    if lead_prompt:
        block["leadPrompt"] = str(lead_prompt).strip()
    return block, min_start


def find_map_image_path(group_id: str) -> Path | None:
    for ext in MAP_IMAGE_EXTS:
        candidate = MAPS_RAW_DIR / f"{group_id}{ext}"
        if candidate.exists() and candidate.stat().st_size > 0:
            return candidate
    return None


def normalize_map_instruction(text: str) -> str:
    return re.sub(r"\bDrag the correct letter\b", "Write the correct letter", text.strip())


def build_map_block(
    part_questions: list[dict[str, Any]],
    segments: list[dict[str, Any]],
    duration_sec: float,
    min_start: float,
    map_entry: dict[str, Any],
    image_rel: str,
) -> tuple[dict[str, Any], float]:
    letter_range = [str(x).strip().upper() for x in map_entry["letterRange"] if str(x).strip()]
    valid_keys = set(letter_range)
    label_by_num = {int(item["q_num"]): item for item in map_entry["questionLabels"]}

    built: list[dict[str, Any]] = []
    nums: list[int] = []
    for q in part_questions:
        q_num = int(q["q_num"])
        nums.append(q_num)
        answer = str(q["target_answer"]).strip().upper()
        if answer not in valid_keys:
            raise ValueError(f"Map Q{q_num}: answer {answer!r} not in letterRange {letter_range}")
        label_item = label_by_num.get(q_num)
        if not label_item or not str(label_item.get("label") or "").strip():
            raise ValueError(f"Map Q{q_num}: missing verified question label")

        clip_start, clip_end, transcript = align_clip_from_acoustics(
            q, segments, duration_sec, min_start
        )
        min_start = max(min_start, clip_start - 2.0)
        trap_detail, distractors = extract_review_meta(q)
        if label_item.get("trapDetail"):
            trap_detail = str(label_item["trapDetail"]).strip()

        built.append(
            {
                "number": q_num,
                "prompt": str(label_item["label"]).strip(),
                "answer": answer,
                "clipStart": clip_start,
                "clipEnd": clip_end,
                "transcript": transcript,
                "trapDetail": trap_detail,
                "distractors": distractors,
            }
        )

    block: dict[str, Any] = {
        "kind": "map",
        "firstQuestion": min(nums),
        "lastQuestion": max(nums),
        "instruction": normalize_map_instruction(str(map_entry["instruction"])),
        "mapTitle": map_entry.get("mapTitle"),
        "image": image_rel,
        "letterRange": letter_range,
        "questions": built,
    }
    return block, min_start


def build_part_blocks(
    qs: list[dict[str, Any]],
    segments: list[dict[str, Any]],
    duration_sec: float,
    audit_events: list[dict[str, Any]],
    group_id: str,
    matching_boxes: dict[str, Any],
    map_sources: dict[str, Any],
    map_image_rel: str | None = None,
) -> list[dict[str, Any]]:
    """Split a group into contiguous blocks by (kind, selectCount)."""
    runs: list[tuple[str, int, list[dict[str, Any]]]] = []
    for q in qs:
        kind = resolve_question_kind(q)
        select_count = len(flatten_q_nums(q["q_num"])) if kind == "choice" else 0
        if runs and runs[-1][0] == kind and runs[-1][1] == select_count:
            runs[-1][2].append(q)
        else:
            runs.append((kind, select_count, [q]))

    blocks: list[dict[str, Any]] = []
    min_start = 0.0
    for kind, _select_count, run_qs in runs:
        if kind == "completion":
            block, min_start = build_completion_block(
                run_qs, segments, duration_sec, min_start, audit_events, group_id
            )
        elif kind == "choice":
            block, min_start = build_choice_block(run_qs, segments, duration_sec, min_start)
        elif kind == "matching":
            box_entry = matching_boxes.get(group_id)
            if not box_entry or box_entry.get("status") != "verified" or not box_entry.get("options"):
                raise ValueError(f"Missing verified matching box for {group_id}")
            block, min_start = build_matching_block(run_qs, segments, duration_sec, min_start, box_entry)
        elif kind == "map":
            map_entry = map_sources.get(group_id)
            if not map_entry or map_entry.get("status") != "verified" or not map_image_rel:
                raise ValueError(f"Missing verified map source or image for {group_id}")
            block, min_start = build_map_block(
                run_qs, segments, duration_sec, min_start, map_entry, map_image_rel
            )
        else:
            raise ValueError(f"Unsupported block kind {kind!r} in {group_id}")
        blocks.append(block)
    return blocks


def find_subrange_start_sec(
    first_q: int,
    part: int,
    blocks: list[dict[str, Any]],
    sentences: list[dict[str, Any]],
) -> float:
    """For a sub-range group that does not start at the Part's first question (1/11/21/31),
    find the narrator cue ('look at questions N to M') or ~12s before the first question's clip."""
    part_first = (part - 1) * 10 + 1
    if first_q <= part_first:
        return 0.0

    first_clip = None
    for b in blocks:
        if b["kind"] in ("choice", "matching", "map") and b["questions"]:
            first_clip = b["questions"][0]["clipStart"]
            break
        if b["kind"] == "completion" and b["sections"]:
            first_clip = b["sections"][0]["questions"][0]["clipStart"]
            break
    if first_clip is None or first_clip <= 10.0:
        return 0.0

    cue_re = re.compile(rf"\bquestions?\s+{first_q}\b", re.I)
    for s in reversed(sentences):
        if s["end"] <= first_clip + 2.0 and s["start"] >= max(0.0, first_clip - 60.0):
            if cue_re.search(str(s["text"])):
                return max(0.0, round(float(s["start"]) - 0.5, 2))
    return max(0.0, round(first_clip - 12.0, 2))


def split_part_into_groups(qs: list[dict[str, Any]]) -> list[tuple[bool, list[dict[str, Any]]]]:
    """Keep completion+choice Parts merged (e.g. cam16 T2 P3); keep matching and map sub-groups
    independent so existing choice/completion group IDs never shift."""
    kinds = {resolve_question_kind(q) for q in qs}
    if not (kinds & INDEPENDENT_KINDS):
        return [(kinds.issubset(SUPPORTED_KINDS), qs)]

    runs: list[tuple[str, list[dict[str, Any]]]] = []
    for q in qs:
        k = resolve_question_kind(q)
        bucket = k if k in INDEPENDENT_KINDS else "core"
        if runs and runs[-1][0] == bucket:
            runs[-1][1].append(q)
        else:
            runs.append((bucket, [q]))
    return [(all(resolve_question_kind(q) in SUPPORTED_KINDS for q in run_qs), run_qs) for _, run_qs in runs]


def build_book(
    book: int,
    matching_boxes: dict[str, Any],
    map_sources: dict[str, Any],
) -> tuple[list[dict[str, Any]], list[dict[str, Any]], list[dict[str, Any]]]:
    book_id = f"cam{book}"
    book_out = OUT_ROOT / book_id
    audio_out = book_out / "audio"
    maps_out = book_out / "maps"
    # Clean stale generated files for this book before regenerating
    if book_out.exists():
        for old_json in book_out.glob("*.json"):
            old_json.unlink()
    if audio_out.exists():
        for old_mp3 in audio_out.glob("*.mp3"):
            old_mp3.unlink()
    if maps_out.exists():
        for old_img in maps_out.iterdir():
            if old_img.is_file():
                old_img.unlink()
    audio_out.mkdir(parents=True, exist_ok=True)

    catalog: list[dict[str, Any]] = []
    details: list[dict[str, Any]] = []
    audit_events: list[dict[str, Any]] = []

    for test in range(1, 5):
        master_path = (
            RAW_ROOT / book_id / "data" / f"ielts_{book}_test_{test}" / f"ielts_{book}_test_{test}_master.json"
        )
        master = json.loads(master_path.read_text(encoding="utf-8"))
        by_part: dict[int, list[dict[str, Any]]] = {}
        for q in master["questions"]:
            q_nums = flatten_q_nums(q["q_num"])
            canonical_part = (min(q_nums) - 1) // 10 + 1
            by_part.setdefault(canonical_part, []).append(q)

        for part in sorted(by_part):
            part_qs = sorted(by_part[part], key=lambda item: min(flatten_q_nums(item["q_num"])))
            subgroups = split_part_into_groups(part_qs)

            acoustics_loaded: tuple[float, list[dict[str, Any]]] | None = None
            audio_rel = f"{book_id}/audio/{book_id}-t{test}-p{part}.mp3"
            audio_copied = False

            for is_supported, qs in subgroups:
                all_nums = sorted(n for q in qs for n in flatten_q_nums(q["q_num"]))
                first_q, last_q = all_nums[0], all_nums[-1]
                kinds = sorted(
                    {resolve_question_kind(q) for q in qs},
                    key=lambda k: KIND_ORDER[k],
                )
                group_id = f"{book_id}-t{test}-p{part}-q{first_q}-{last_q}"
                src_map_img: Path | None = None
                if kinds == ["matching"]:
                    box_entry = matching_boxes.get(group_id)
                    is_supported = bool(box_entry and box_entry.get("status") == "verified" and box_entry.get("options"))
                elif kinds == ["map"]:
                    map_entry = map_sources.get(group_id)
                    src_map_img = find_map_image_path(group_id)
                    is_supported = bool(
                        map_entry
                        and map_entry.get("status") == "verified"
                        and map_entry.get("questionLabels")
                        and src_map_img is not None
                    )

                catalog.append(
                    {
                        "id": group_id,
                        "bookId": book_id,
                        "bookNumber": book,
                        "test": test,
                        "part": part,
                        "kinds": kinds,
                        "firstQuestion": first_q,
                        "lastQuestion": last_q,
                        "availability": "available" if is_supported else "comingSoon",
                    }
                )

                if not is_supported:
                    continue

                if acoustics_loaded is None:
                    acoustics_path = (
                        RAW_ROOT / book_id / "data" / f"ielts_{book}_test_{test}" / f"part_{part}_acoustics.json"
                    )
                    acoustics = json.loads(acoustics_path.read_text(encoding="utf-8"))
                    acoustics_loaded = (round(float(acoustics["duration_sec"]), 2), build_word_sentences(acoustics))

                if not audio_copied:
                    src_audio = find_audio_path(book, test, part)
                    shutil.copy2(src_audio, OUT_ROOT / audio_rel)
                    audio_copied = True

                map_image_rel: str | None = None
                if src_map_img is not None:
                    maps_out.mkdir(parents=True, exist_ok=True)
                    img_name = f"{group_id}{src_map_img.suffix.lower()}"
                    map_image_rel = f"{book_id}/maps/{img_name}"
                    shutil.copy2(src_map_img, maps_out / img_name)

                duration_sec, sentences = acoustics_loaded
                blocks = build_part_blocks(
                    qs,
                    sentences,
                    duration_sec,
                    audit_events,
                    group_id,
                    matching_boxes,
                    map_sources,
                    map_image_rel,
                )
                start_sec = find_subrange_start_sec(first_q, part, blocks, sentences)
                detail: dict[str, Any] = {
                    "id": group_id,
                    "bookId": book_id,
                    "bookNumber": book,
                    "test": test,
                    "part": part,
                    "firstQuestion": first_q,
                    "lastQuestion": last_q,
                    "audio": audio_rel,
                    "durationSec": duration_sec,
                    "blocks": blocks,
                }
                if start_sec > 0:
                    detail["audioStartSec"] = start_sec
                (book_out / f"{group_id}.json").write_text(
                    json.dumps(detail, ensure_ascii=False, indent=2, allow_nan=False) + "\n",
                    encoding="utf-8",
                )
                details.append(detail)

    return catalog, details, audit_events


def validate_outputs(catalog: list[dict[str, Any]], details: list[dict[str, Any]]) -> None:
    allowed_catalog_keys = {
        "id",
        "bookId",
        "bookNumber",
        "test",
        "part",
        "kinds",
        "firstQuestion",
        "lastQuestion",
        "availability",
    }
    seen_ids: set[str] = set()
    for entry in catalog:
        assert set(entry.keys()) == allowed_catalog_keys, f"Unexpected keys in catalog: {entry.keys()}"
        assert entry["id"] not in seen_ids, f"Duplicate group id: {entry['id']}"
        seen_ids.add(entry["id"])

    detail_by_id = {d["id"]: d for d in details}
    for entry in catalog:
        if entry["availability"] != "available":
            continue
        assert entry["id"] in detail_by_id, f"Missing detail JSON for {entry['id']}"
        d = detail_by_id[entry["id"]]
        audio_file = OUT_ROOT / d["audio"]
        assert audio_file.exists() and audio_file.stat().st_size > 0, f"Missing audio: {audio_file}"
        actual_nums: list[int] = []
        for block in d["blocks"]:
            if block["kind"] == "completion":
                for sec in block["sections"]:
                    for q in sec["questions"]:
                        actual_nums.append(q["number"])
                        assert q["answer"].strip(), f"{entry['id']} Q{q['number']}: empty answer"
                        assert "[" not in q["before"] and "[" not in q["after"], (
                            f"{entry['id']} Q{q['number']}: unparsed bracket in prompt"
                        )
                        assert 0 <= q["clipStart"] < q["clipEnd"] <= d["durationSec"] + 0.01
                        assert math.isfinite(q["clipStart"]) and math.isfinite(q["clipEnd"])
            elif block["kind"] == "choice":
                for q in block["questions"]:
                    actual_nums.extend(q["numbers"])
                    assert q["prompt"].strip(), f"{entry['id']} Q{q['numbers']}: empty prompt"
                    keys = [o["key"] for o in q["options"]]
                    assert len(keys) >= 2 and len(keys) == len(set(keys))
                    assert len(q["answers"]) == q["selectCount"] == len(q["numbers"])
                    assert all(a in keys for a in q["answers"])
                    assert 0 <= q["clipStart"] < q["clipEnd"] <= d["durationSec"] + 0.01
                    assert math.isfinite(q["clipStart"]) and math.isfinite(q["clipEnd"])
                    for clip in q.get("clips") or []:
                        assert 0 <= clip["start"] < clip["end"] <= d["durationSec"] + 0.01
            elif block["kind"] == "matching":
                keys = [o["key"] for o in block["options"]]
                assert len(keys) >= 2 and len(keys) == len(set(keys))
                for q in block["questions"]:
                    actual_nums.append(q["number"])
                    assert q["prompt"].strip(), f"{entry['id']} Q{q['number']}: empty prompt"
                    assert q["answer"] in keys, f"{entry['id']} Q{q['number']}: answer {q['answer']} not in {keys}"
                    assert 0 <= q["clipStart"] < q["clipEnd"] <= d["durationSec"] + 0.01
                    assert math.isfinite(q["clipStart"]) and math.isfinite(q["clipEnd"])
            elif block["kind"] == "map":
                img_file = OUT_ROOT / block["image"]
                assert img_file.exists() and img_file.stat().st_size > 0, f"Missing map image: {img_file}"
                keys = list(block["letterRange"])
                assert len(keys) >= 2 and len(keys) == len(set(keys))
                for q in block["questions"]:
                    actual_nums.append(q["number"])
                    assert q["prompt"].strip(), f"{entry['id']} Q{q['number']}: empty prompt"
                    assert q["answer"] in keys, f"{entry['id']} Q{q['number']}: answer {q['answer']} not in {keys}"
                    assert 0 <= q["clipStart"] < q["clipEnd"] <= d["durationSec"] + 0.01
                    assert math.isfinite(q["clipStart"]) and math.isfinite(q["clipEnd"])
            else:
                raise AssertionError(f"Unknown block kind: {block['kind']}")

        expected_nums = list(range(entry["firstQuestion"], entry["lastQuestion"] + 1))
        assert actual_nums == expected_nums, f"{entry['id']}: expected {expected_nums}, got {actual_nums}"


def write_audit_report(
    book: int,
    catalog: list[dict[str, Any]],
    details: list[dict[str, Any]],
    audit_events: list[dict[str, Any]],
) -> Path:
    REVIEW_ROOT.mkdir(parents=True, exist_ok=True)
    report_path = REVIEW_ROOT / f"cam{book}-audit.md"
    open_groups = [c for c in catalog if c["availability"] == "available"]
    locked_groups = [c for c in catalog if c["availability"] == "comingSoon"]
    total_q = sum(d["lastQuestion"] - d["firstQuestion"] + 1 for d in details)
    leaks = [e for e in audit_events if e["kind"] == "leak_stripped"]
    cleaned = [e for e in audit_events if e["kind"] == "variants_cleaned"]

    lines = [
        f"# 剑桥雅思 {book} 真题自动构建核对表",
        "",
        f"- 目录总计：{len(catalog)} 个 Part（已开放 **{len(open_groups)} 组 / {total_q} 题**，待开放 **{len(locked_groups)} 组**）",
        f"- 填空严格清洗：处理 **{len(cleaned)} 题**（剔除单复数差异与不同词根同义词）",
        f"- 跨题剧透防护：自动剥离 **{len(leaks)} 处** 会泄露前题答案的前缀",
        "",
        "## 1. 跨题剧透自动修复记录",
        "",
    ]
    if leaks:
        for e in leaks:
            lines.append(f"- `{e['groupId']}` Q{e['qNum']}：{e['detail']}")
    else:
        lines.append("- 无")

    lines.extend(["", "## 2. 填空答案严格清洗记录", ""])
    lines.append("| 题组 | 题号 | 标准答案 | 保留格式变体 | 已剔除变体及原因 |")
    lines.append("| --- | --- | --- | --- | --- |")
    for e in cleaned:
        kept_str = "、".join(f"`{v}`" for v in e["kept"]) if e["kept"] else "（无）"
        rej_str = "；".join(f"`{v}`（{reason}）" for v, reason in e["rejected"])
        lines.append(f"| `{e['groupId']}` | Q{e['qNum']} | `{e['answer']}` | {kept_str} | {rej_str} |")

    lines.extend(["", f"## 3. 全部已开放 {total_q} 题核对", ""])
    for d in details:
        lines.append(f"### {d['id']}（Test {d['test']} · Part {d['part']} · {d['durationSec']}s）")
        lines.append("")
        for block in d["blocks"]:
            lines.append(f"#### Q{block['firstQuestion']}–{block['lastQuestion']} · `{block['kind']}` · `{block['instruction']}`")
            if block["kind"] == "completion":
                for sec in block["sections"]:
                    if sec["heading"]:
                        lines.append(f"**{sec['heading']}**")
                    for q in sec["questions"]:
                        acc = f"（可接受：{', '.join(q['accepted'])}）" if q["accepted"] else ""
                        lines.append(
                            f"- **Q{q['number']}**: {q['before']}`[____]`{q['after']} "
                            f"→ 答案：**`{q['answer']}`**{acc} ｜ 回听 `{q['clipStart']:.1f}s–{q['clipEnd']:.1f}s`"
                        )
            elif block["kind"] == "matching":
                opt_str = " / ".join(f"`{o['key']}` {o['text']}" for o in block["options"])
                lines.append(f"- 选项框（{'可复选' if block['allowReuse'] else '不复选'}）：{opt_str}")
                for q in block["questions"]:
                    lines.append(
                        f"- **Q{q['number']}**: {q['prompt']} → 答案：**`{q['answer']}`** "
                        f"｜ 回听 `{q['clipStart']:.1f}s–{q['clipEnd']:.1f}s`"
                    )
            elif block["kind"] == "map":
                title_part = f"（{block['mapTitle']}）" if block.get("mapTitle") else ""
                lines.append(
                    f"- 地图原图：`{block['image']}`{title_part} ｜ 字母范围 `{'–'.join([block['letterRange'][0], block['letterRange'][-1]])}`"
                )
                for q in block["questions"]:
                    lines.append(
                        f"- **Q{q['number']}**: {q['prompt']} → 答案：**`{q['answer']}`** "
                        f"｜ 回听 `{q['clipStart']:.1f}s–{q['clipEnd']:.1f}s`"
                    )
            else:
                for q in block["questions"]:
                    num_label = f"Q{q['numbers'][0]}" if len(q["numbers"]) == 1 else f"Q{q['numbers'][0]}–{q['numbers'][-1]}"
                    ans_str = ", ".join(q["answers"])
                    if q.get("clips"):
                        clip_str = " / ".join(f"{c['label']} `{c['start']:.1f}s–{c['end']:.1f}s`" for c in q["clips"])
                    else:
                        clip_str = f"`{q['clipStart']:.1f}s–{q['clipEnd']:.1f}s`"
                    lines.append(
                        f"- **{num_label}**: {q['prompt']} → 答案：**`{ans_str}`** "
                        f"（{len(q['options'])} 选项）｜ 回听 {clip_str}"
                    )
            lines.append("")

    report_path.write_text("\n".join(lines), encoding="utf-8")
    return report_path


def main() -> None:
    parser = argparse.ArgumentParser(description="Build IELTS paper JSON and audio assets.")
    parser.add_argument("--books", default="20,19,18,17,16", help="Comma-separated Cambridge IELTS book numbers")
    args = parser.parse_args()
    books = [int(x.strip()) for x in args.books.split(",") if x.strip()]

    matching_boxes = (
        json.loads(MATCHING_BOXES_PATH.read_text(encoding="utf-8"))
        if MATCHING_BOXES_PATH.exists()
        else {}
    )
    map_sources = (
        json.loads(MAP_SOURCES_PATH.read_text(encoding="utf-8"))
        if MAP_SOURCES_PATH.exists()
        else {}
    )

    OUT_ROOT.mkdir(parents=True, exist_ok=True)
    all_catalog: list[dict[str, Any]] = []
    all_details: list[dict[str, Any]] = []

    for book in books:
        catalog, details, audit_events = build_book(book, matching_boxes, map_sources)
        validate_outputs(catalog, details)
        report = write_audit_report(book, catalog, details, audit_events)
        all_catalog.extend(catalog)
        all_details.extend(details)
        print(f"Built cam{book}: {len(catalog)} parts ({len(details)} available), audit -> {report}")

    catalog = merge_file(OUT_ROOT / "catalog.json", all_catalog)
    print(f"Wrote {OUT_ROOT / 'catalog.json'} ({len(catalog)} groups total, {len(all_details)} available in this build)")


if __name__ == "__main__":
    main()
