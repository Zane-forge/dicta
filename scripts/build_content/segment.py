"""Turn word timings into sentences. Boundary rules and cut thresholds live here."""

from dataclasses import dataclass
import re

from common import number

MAX_SECONDS = 12.0
LONG_PAUSE = 0.4
LOW_CONFIDENCE = 0.6
PRE_BUFFER = 0.08
POST_BUFFER = 0.12
RESPONSES = set("yes yeah yep no nope sure okay ok right exactly absolutely certainly "
                "thanks hello hi sorry fine correct great really goodbye please".split())
CLAUSES = set("and but or so because although though when while which who where if since".split())
PART_NO = r"(?:\d+|one|two|three|four)"
ONES = r"(?:one|two|three|four|five|six|seven|eight|nine)"
QUESTION_NO = (r"(?:\d+|(?:twenty|thirty)(?:[- ]" + ONES + r")?|forty|ten|eleven|twelve|"
               r"thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|" + ONES + r")")
# Recognise the complete question range even when the next speaker starts without a full stop.
QUESTION_RANGE = r"questions?\s+" + QUESTION_NO + r"(?:\s*(?:to|through|and|[-–])\s*" + QUESTION_NO + r")?"
INSTRUCTION_END = re.compile(r"\b" + QUESTION_RANGE + r"\b(?: on page \d+| as you listen)?", re.I)
NARRATION = tuple(re.compile(pattern, re.I) for pattern in (
    r"^(?:cambridge\s+)?ielts\s+(?:1[0-9]|2[0-9]|sixteen|seventeen|eighteen|nineteen|twenty(?:[- ]one)?)\b",
    r"^(?:published by|copyright(?: ©)?(?: by)?)\s+cambridge\b",
    r"^this recording is copyright\b",
    r"^this is (?:the|an?) (?:ielts|international english language testing system) listening test\b",
    r"^(?:there will be time for you to read the instructions|all (?:the )?recordings will be played|"
    r"the test is in four parts|at the end of the test.*transfer your answers)\b",
    r"^(?:listening\s+)?test\s+" + PART_NO + r"(?:[.,:]|$)",
    r"^listening[.!]?$",
    r"^(?:now turn to\s+)?(?:part|section)\s+" + PART_NO + r"(?:[.,:]|$)",
    r"^(?:part|section)\s+" + PART_NO + r"\s+you(?: will|['’]ll)\s+hear\b",
    r"^(?:first[, ]+|now[, ]+|before you listen[, ]+)?you (?:now |will )?have "
    r"(?:some time|\w+(?: a)? (?:seconds?|minutes?)|half a minute) to "
    r"(?:(?:look at|read) (?:the )?questions?|check (?:your|the) answers?)\b",
    r"^(?:now[, ]+)?listen (?:carefully\s+)?and answer\s+questions?\b",
    r"^(?:but )?before you hear the rest of (?:the|this) (?:conversation|discussion|talk|recording|lecture|programme|program|podcast|broadcast|tour|presentation|session).*"
    r"(?:look at|read) (?:the )?questions?\b",
    r"^" + QUESTION_RANGE + r"[.?!]?$",
    r"^(?:now[, ]+)?listen (?:carefully\s+)?to (?:the|this) (?:conversation|recording|talk)\b",
    r"^(?:that|this) is the end of (?:part|section|the (?:ielts )?listening test|the video)\b",
    r"^(?:(?:now )?you(?: will|['’]ll) (?:now )?hear|you (?:are going to|are about to) hear|following instructions[^.?!]*you(?: will|['’]ll) hear) "
    r"(?:a number of|the recording|.*\b(?:talk|conversation|discussion|presentation|"
    r"speaking|talking|discussing|calling|telephoning|phoning|giving|asking|interview|lecture|"
    r"introducing|reporting|welcoming|explaining|describing|outlining)\b)",
    r"^answer (?:the )?questions?\s+" + QUESTION_NO + r"\b",
    r"^(?:in the ielts test[, ]+)?you (?:would )?(?:now )?have .*\btransfer your answers\b",
))
TRAILING_NARRATION = re.compile(
    r"[,;:\s]+(?:(?:that|this) is the end of (?:part|section|the (?:ielts )?listening test)|"
    r"(?:you (?:now )?have )?(?:half a minute|30 seconds|thirty seconds) to check your answers)\b.*$", re.I
)
SUSPECT = re.compile(r"\b(?:look at questions?|answer questions? \d|listening test|"
                     r"check your answers|question paper|answer sheet|published by cambridge)\b", re.I)
END = re.compile(r"""[.!?]+["'”’)]*$""")
ABBREVIATIONS = {"mr.", "mrs.", "ms.", "dr.", "prof.", "e.g.", "i.e."}


@dataclass(frozen=True)
class Word:
    text: str
    start: float
    end: float
    probability: float


@dataclass
class Line:
    sentence: dict
    # (start character, end character, timed word) in rendered sentence text.
    spans: list
    clip_start: float
    clip_end: float


def render(words):
    text = ""
    spans = []
    for word in words:
        token = word.text
        attached = re.match(r"^(?:[,.;:!?%)\]]|['’](?:s|re|ve|d|ll|m)\b|n['’]t\b)", token)
        if text and not attached and text[-1] not in "([":
            text += " "
        start = len(text)
        text += token
        spans.append((start, len(text), word))
    return text, spans


def read_words(data):
    duration = data["duration_sec"]
    if not number(duration) or duration <= 0:
        raise ValueError("invalid duration_sec")
    words = []
    for i, raw in enumerate(data["words"]):
        word = Word(raw["word"].strip(), raw["start"], raw["end"], raw["probability"])
        if (not word.text or not all(number(n) for n in (word.start, word.end, word.probability))
                or not 0 <= word.start <= word.end <= duration
                or not 0 <= word.probability <= 1
                or (words and (word.start < words[-1].start or word.end < words[-1].end))):
            raise ValueError(f"invalid word or timing at words[{i}]: {word}")
        words.append(word)
    return words


def natural_ranges(words):
    start = 0
    for i, word in enumerate(words):
        huge_gap = i + 1 < len(words) and (words[i + 1].start - word.end) >= 5.0
        if (END.search(word.text) and word.text.lower() not in ABBREVIATIONS) or huge_gap:
            yield start, i + 1
            start = i + 1
    if start < len(words):
        yield start, len(words)


def split_long(words, start, end):
    while end - start >= 4 and words[end - 1].end - words[start].start > MAX_SECONDS:
        choices = []
        for i in range(start + 2, end - 1):
            if words[i - 1].end - words[start].start > MAX_SECONDS:
                break
            pause = round(words[i].start - words[i - 1].end, 6)
            clause = words[i - 1].text.endswith((",", ";", ":")) or words[i].text.lower() in CLAUSES
            choices.append((pause >= LONG_PAUSE, clause, i))
        # Keep a two-word tail whenever possible, even with anomalously slow word timings.
        cut = max(choices)[2] if choices else start + 2
        yield start, cut
        start = cut
    yield start, end


def short_kind(words, a, b):
    lexical = [w.text.strip(".?!,'\"“”’").lower() for w in words[a:b] if re.search(r"\w", w.text)]
    if len(lexical) > 1:
        return "sentence"
    return "reply" if lexical and lexical[0] in RESPONSES else "fragment"


def merge_fragments(words, ranges):
    merged = []
    for a, b in ranges:
        if merged and merged[-1][1] == a:
            p, q = merged[-1]
            kinds = {short_kind(words, p, q), short_kind(words, a, b)}
            if "fragment" in kinds and "reply" not in kinds:
                merged[-1] = (p, b)
                continue
        merged.append((a, b))
    return merged


def content_ranges(words, sid, issues):
    for a, b in natural_ranges(words):
        while a < b:
            text, spans = render(words[a:b])
            if not any(rule.match(text) for rule in NARRATION):
                break
            boundary = INSTRUCTION_END.search(text)
            removed_end = b
            if boundary and text[boundary.end():].strip(" .,:;?!"):
                removed_end = a + next(i for i, (_, stop, _) in enumerate(spans, 1)
                                       if stop >= boundary.end())
            issues.append({"section": sid, "kind": "filtered_narration", "start": words[a].start,
                           "end": words[removed_end - 1].end, "text": render(words[a:removed_end])[0]})
            issues.extend(confidence_issues(words[a:removed_end], section=sid))
            a = removed_end
        if a < b:
            text, spans = render(words[a:b])
            tail = TRAILING_NARRATION.search(text)
            if tail:
                cut_idx = a + next((i for i, (s, _, _) in enumerate(spans) if s >= tail.start()), b - a)
                if cut_idx < b:
                    issues.append({"section": sid, "kind": "filtered_narration", "start": words[cut_idx].start,
                                   "end": words[b - 1].end, "text": render(words[cut_idx:b])[0]})
                    issues.extend(confidence_issues(words[cut_idx:b], section=sid))
                    b = cut_idx
        if a < b:
            # Drop isolated ultra-low-confidence Whisper hallucinations (e.g. "Of" prob=0.017 before silence)
            if b - a <= 2 and max(w.probability for w in words[a:b]) < 0.15:
                issues.append({"section": sid, "kind": "filtered_narration", "start": words[a].start,
                               "end": words[b - 1].end, "text": render(words[a:b])[0]})
                continue
            yield a, b


def confidence_issues(words, **where):
    for w in words:
        if w.probability < LOW_CONFIDENCE:
            yield dict(where, kind="low_probability", start=w.start, end=w.end, text=w.text,
                       probability=w.probability)


def segment(data, sid, issues, pre=PRE_BUFFER, post=POST_BUFFER):
    words = read_words(data)
    lines = []
    ranges = []
    for a, b in merge_fragments(words, content_ranges(words, sid, issues)):
        if not ranges and b - a <= 3 and words[a].text[:1].islower():
            issues.append({"section": sid, "kind": "filtered_narration", "start": words[a].start,
                           "end": words[b - 1].end, "text": render(words[a:b])[0]})
            continue
        # Drop pathological Whisper silence-bridging fragments (<= 3 words spanning > 15s)
        if b - a <= 3 and (words[b - 1].end - words[a].start) > 15.0:
            issues.append({"section": sid, "kind": "filtered_narration", "start": words[a].start,
                           "end": words[b - 1].end, "text": render(words[a:b])[0]})
            continue
        long = words[b - 1].end - words[a].start > MAX_SECONDS
        ranges.extend((p, q, long) for p, q in split_long(words, a, b))
    for i, (a, b, was_long) in enumerate(ranges):
        text, spans = render(words[a:b])
        start, end = words[a].start, words[b - 1].end
        previous_end = words[a - 1].end if a else 0
        next_start = words[b].start if b < len(words) else data["duration_sec"]
        if previous_end > start or end > next_start or round(start, 2) >= round(end, 2):
            raise ValueError(f"{sid} sentence {i}: unusable or overlapping word boundaries {start}–{end}")
        sentence = dict(index=i, audio=f"audio/{sid}/{i:03d}.mp3", start=round(start, 2),
                        end=round(end, 2), text=text, blanks=[])
        lines.append(Line(sentence, spans, max(previous_end, start - pre), min(next_start, end + post)))
        where = dict(section=sid, index=i, start=start, end=end)
        if was_long:
            issues.append(dict(where, kind="long_sentence", text=text))
        if SUSPECT.search(text):
            issues.append(dict(where, kind="suspect_narration", text=text))
        issues.extend(confidence_issues(words[a:b], section=sid, index=i))
    return lines
