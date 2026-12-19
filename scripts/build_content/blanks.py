"""Ground answer spans in timed transcript words, then rank frequent-word blanks."""

from collections import Counter
import re

from common import MAX_BLANKS, number

COVERAGE = 0.52
TOKEN = re.compile(r"[^\W_]+(?:['’\-][^\W_]+)*")
STOP = set("""the and is to of in a an that it you we they this was were are be have has had for on
with at by from but or so if not i he she my your our their its his her me us them as do does did
doing done been being am can could will would should shall may might must all some any one there
here these those which who whom whose what when where why how then than too very just also only
about into over under after before again because although through while until between both each
other another much more most many such really quite well yes no sure okay right thank thanks hello
please actually something anything everything nothing someone anyone everyone myself yourself
ourselves themselves itself they're we're you're there's that's don't didn't isn't wasn't aren't
won't can't couldn't wouldn't shouldn't i'll you'll we'll they'll i've you've we've they've""".split())
PHRASES = ("take up", "find out", "look after", "set up", "carry out", "give up", "turn down",
           "work out", "pick up", "come across")
MONTH = (r"(?:January|February|March|April|May|June|July|August|September|October|November|"
         r"December)")
DAY = r"(?:Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday)"
DATE = re.compile(r"\b(?:" + MONTH + r"\s+\d{1,2}(?:st|nd|rd|th)?(?:,?\s+\d{4})?|"
                  r"\d{1,2}(?:st|nd|rd|th)?\s+(?:of\s+)?" + MONTH + r"(?:\s+\d{4})?|"
                  + DAY + r"|" + MONTH + r")\b", re.I)
UNIT = (r"(?:%|(?:km|cm|mm|kg|mg|miles?|kilomet(?:res?|ers?)|met(?:res?|ers?)|pounds?|"
        r"dollars?|euros?|litres?|hours?|minutes?|seconds?|days?|years?|grams?|kilograms?|"
        r"mph|am|pm|m|g|l)\b)")
QUANTITY = re.compile(r"(?<!\w)(?:[£$€])?\d+(?:[.,:/-]\d+)*(?:st|nd|rd|th)?"
                      r"(?:\s?" + UNIT + r")?(?!\w)", re.I)
ONES = r"(?:one|two|three|four|five|six|seven|eight|nine)"
NUMBER_WORD = re.compile(r"\b(?:(?:twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety)"
                         r"(?:[- ]" + ONES + r")?|" + ONES + r"|ten|eleven|twelve|"
                         r"(?:thir|four|fif|six|seven|eigh|nine)teen|hundred|thousand)"
                         r"\b(?:\s+" + UNIT + r")?", re.I)
PHRASE = re.compile(r"\b(?:" + "|".join(PHRASES) + r")\b", re.I)


def lexemes(text):
    return [m[0].casefold() for m in TOKEN.finditer(text)]


def alternatives(question):
    answer = question["target_answer"].strip()
    if not answer:
        raise ValueError(f"Q{question['q_num']}: empty target_answer")
    return list(dict.fromkeys(v.strip() for v in [answer, *question["acceptable_variants"]] if v.strip()))


def context_score(before, after, quote, form):
    """Count contiguous quote words aligned with this particular occurrence."""
    score = 0
    for i in range(len(quote) - len(form) + 1):
        if quote[i:i + len(form)] != form:
            continue
        n = len(form)
        for x, y in zip(reversed(before), reversed(quote[:i])):
            if x != y:
                break
            n += 1
        for x, y in zip(after, quote[i + len(form):]):
            if x != y:
                break
            n += 1
        score = max(score, n)
    return score


def whole_form(form):
    # Include punctuation intrinsic to a form. Do not take "5" out of "5.50",
    # or a partial word out of a possessive or hyphenated compound.
    pattern = r"\s+".join(re.escape(piece) for piece in form.split())
    return re.compile(r"(?<!\w)(?<!\w['’\-])(?<!\d[,.])" + pattern
                      + r"(?!\w|['’\-]\w|[.,]\d)", re.I)


def locate(lines, question, forms):
    window = question["timestamps"]
    start, end = window["start_sec"], window["end_sec"]
    if not (number(start) and number(end) and 0 <= start < end):
        return None, "invalid_timestamp_window"
    quote = lexemes((question.get("trap_analysis") or {}).get("target_quote") or "")
    candidates = {}
    for form in forms:
        pattern = whole_form(form)
        for line in lines:
            if line.spans[-1][2].end < start or line.spans[0][2].start > end:
                continue
            sentence = line.sentence
            text = sentence["text"]
            for match in pattern.finditer(text):
                a, b = match.span()
                words = [w for left, right, w in line.spans if left < b and right > a]
                low, high = words[0].start, words[-1].end
                if high <= start or low >= end:
                    continue
                score = context_score(lexemes(text[:a]), lexemes(text[b:]), quote, lexemes(match[0]))
                distance = abs((low + high) - (start + end))
                rank = (score, start <= low and high <= end, form == forms[0], -round(distance, 6))
                key = sentence["index"], a, b
                candidates[key] = max(rank, candidates.get(key, rank))
    if not candidates and quote:
        # TaroFlink timestamps often mark the topic opener before the actual answer;
        # fall back to quote-anchored search from (start - 5s) onward when context matches.
        for form in forms:
            pattern = whole_form(form)
            form_len = len(lexemes(form))
            for line in lines:
                if line.spans[-1][2].end < start - 5.0:
                    continue
                sentence = line.sentence
                text = sentence["text"]
                for match in pattern.finditer(text):
                    a, b = match.span()
                    score = context_score(lexemes(text[:a]), lexemes(text[b:]), quote, lexemes(match[0]))
                    if score < form_len + 2:
                        continue
                    words = [w for left, right, w in line.spans if left < b and right > a]
                    low, high = words[0].start, words[-1].end
                    distance = abs((low + high) - (start + end))
                    rank = (score, False, form == forms[0], -round(distance, 6))
                    key = sentence["index"], a, b
                    candidates[key] = max(rank, candidates.get(key, rank))
    if not candidates:
        return None, "no_exact_match"
    best = max(candidates.values())
    winners = [key for key, rank in candidates.items() if rank == best]
    if len(winners) > 1:
        return None, "ambiguous_match"
    return winners[0], None


def keypoints(sid, lines, questions, issues):
    for q in questions:
        if q["options"] is not None:
            continue
        qtype = (q.get("type") or "").lower()
        if any(k in qtype for k in ("match", "map", "multiple", "multi_select", "choice")):
            continue
        forms = alternatives(q)
        if len(forms[0]) == 1 and forms[0].isalpha():
            continue
        match, reason = locate(lines, q, forms)
        issue = dict(section=sid, kind="unlocated_keypoint", questionNo=q["q_num"],
                     answer=forms[0], text=(q.get("trap_analysis") or {}).get("target_quote") or "",
                     start=q["timestamps"]["start_sec"], end=q["timestamps"]["end_sec"])
        if match is not None:
            index, a, b = match
            sentence = lines[index].sentence
            blanks = sentence["blanks"]
            issue["index"] = index
            if len(blanks) >= MAX_BLANKS:
                reason = "sentence_blank_limit"
            elif any(blank["charStart"] < b and blank["charEnd"] > a for blank in blanks):
                reason = "overlapping_keypoint"
            else:
                # Preserve the literal spelling/case used in the transcript for validation.
                accepted = list(dict.fromkeys([*forms, sentence["text"][a:b]]))[1:]
                blanks.append(dict(kind="keypoint", questionNo=q["q_num"], charStart=a, charEnd=b,
                                   answer=forms[0], accepted=accepted))
                continue
        issues.append(dict(issue, reason=reason))


def frequency(lines):
    return Counter(word for line in lines for word in lexemes(line.sentence["text"]) if word not in STOP)


def nominations(text, counts):
    for priority, pattern in ((5, PHRASE), (5, DATE), (4, QUANTITY), (3, NUMBER_WORD)):
        for match in pattern.finditer(text):
            if match[0].casefold() in STOP and (match[0] != "May" or match.start() == 0):
                continue
            yield (priority, len(match[0]), counts[match[0].casefold()]), match.span()
    for pos, match in enumerate(TOKEN.finditer(text)):
        token = match[0]
        key = token.casefold().replace("’", "'")
        if key in STOP or not token[0].isalpha():
            continue
        if pos and token[0].isupper():
            yield (2, counts[key], len(token)), match.span()
        elif len(token) >= 5:
            yield (1, counts[key], len(token)), match.span()


def frequent(lines, counts, coverage):
    target = max(1, int(len(lines) * coverage + 0.5))
    ranked = []
    filled = 0
    for line in lines:
        sentence = line.sentence
        if sentence["blanks"]:
            filled += 1
            continue
        best = max(nominations(sentence["text"], counts), key=lambda item: item[0], default=None)
        if best:
            score, span = best
            ranked.append((score, sentence, span))
    ranked.sort(key=lambda item: item[0], reverse=True)
    for _, sentence, (a, b) in ranked[:max(0, target - filled)]:
        sentence["blanks"].append(dict(kind="frequent", questionNo=None, charStart=a, charEnd=b,
                                       answer=sentence["text"][a:b], accepted=[]))


def assign_ids(sid, lines):
    serial = 0
    for line in lines:
        blanks = line.sentence["blanks"]
        blanks.sort(key=lambda blank: blank["charStart"])
        for blank in blanks:
            serial += 1
            blank["id"] = f"{sid}-b{serial:03d}"
