"""Produce a reviewed listening passage and evidence-grounded questions."""
import json
import os
import random
import re
from collections import Counter
from functools import cache
from pathlib import Path
from urllib.request import Request, urlopen

from prompts import EXAM_PROMPTS

TOPICS = {"campus": "校园与生活", "tech": "科技与社会", "culture": "文化与人文", "nature": "自然与健康"}
OPTION_COUNT = {"cet4": 4, "cet6": 4, "ielts": 3}
# Editorial targets for extensive listening, rather than official exam score mappings.
EXAMS = {
    "cet4": ("B1", "CET-4 Section C passage: BBC/VOA-style everyday or brief informative talk, concrete details, explicit reasons, core B1 vocabulary."),
    "cet6": ("B1+/B2", "CET-6 Section C recording: NPR/Economist/Scientific American-style report or lecture, paraphrase, contrast and implied reasons."),
    "ielts": ("B2", "IELTS Part 2/4 monologue: Cambridge-style guided talk or introductory university mini-lecture with oral signposting and spoken contrasts."),
}


def call(stage, prompt, data, usage):
    model = os.getenv("DAILY_MODEL") or "deepseek-flash"
    if stage == "review":
        model = os.getenv("DAILY_REVIEW_MODEL") or model
    base = os.getenv("DAILY_LLM_BASE_URL") or "https://api.deepseek.com"
    key = os.getenv("DAILY_LLM_API_KEY")
    if base.rstrip("/") == "https://api.deepseek.com":
        key = key or os.getenv("DEEPSEEK_API_KEY")
    if not key:
        raise RuntimeError("Missing daily LLM API key")
    body = dict(model=model, response_format={"type": "json_object"},
                messages=[dict(role="system", content=prompt), dict(role="user", content=json.dumps(data, ensure_ascii=False))])
    if base.rstrip("/") == "https://api.deepseek.com":
        body["thinking"] = {"type": "disabled"}
    req = Request(base.rstrip("/") + "/chat/completions", data=json.dumps(body).encode(),
                  headers={"Authorization": "Bearer " + key, "Content-Type": "application/json"})
    with urlopen(req, timeout=150) as response:
        result = json.load(response)
    metric = dict(stage=stage, model=model, baseUrl=base.rstrip("/"), usage=result.get("usage"))
    if callable(usage):
        usage(metric)
    else:
        usage.append(metric)
    return json.loads(result["choices"][0]["message"]["content"])


@cache
def reference_words(exam):
    # The checked-in exam transcripts provide a versioned vocabulary sample per exam.
    corpus = Path(os.getenv("DIALOGUE_CONTENT_DIR") or Path(__file__).resolve().parents[2] / "public/content")
    prefix = "cam" if exam == "ielts" else exam
    words = set()
    for path in corpus.glob(f"{prefix}*/t?s?.json"):
        for sentence in json.loads(path.read_text(encoding="utf-8"))["sentences"]:
            words.update(re.findall("[a-z]+", sentence["text"].lower()))
    if not words:
        raise RuntimeError(f"Missing {exam} reference transcripts in {corpus}")
    return words


def check_vocabulary(exam, lines):
    tokens = re.findall("[a-z]+", " ".join(lines).lower())
    unseen = [word for word in tokens if word not in reference_words(exam)]
    if len(unseen) > 0.25 * len(tokens):
        examples = ", ".join(word for word, _ in Counter(unseen).most_common(8))
        raise ValueError(f"Simplify vocabulary: over 25% of words absent from exam transcripts, including {examples}")


def passage_ok(draft):
    if not isinstance(draft, dict) or not isinstance(draft.get("title"), str) or not draft["title"].strip():
        raise ValueError("Missing title")
    summary = draft.get("summary")
    if (
        not isinstance(summary, str)
        or not summary.strip()
        or not re.search(r"[A-Za-z]", summary)
        or re.search(r"[\u3400-\u9fff\U00010000-\U0010ffff]", summary)
    ):
        raise ValueError("Missing English summary")
    summary_words = len(re.findall(r"[A-Za-z0-9]+(?:['’-][A-Za-z0-9]+)*", summary))
    if not 1 <= summary_words <= 8:
        raise ValueError(f"Shorten summary: {summary_words} words (maximum 8 words)")
    lines = draft.get("sentences")
    if not isinstance(lines, list) or not lines:
        raise ValueError("Missing sentences")
    for line in lines:
        if not isinstance(line, str) or not re.search(r"[A-Za-z]", line) or re.search(r"[\u3400-\u9fff\U00010000-\U0010ffff]", line):
            raise ValueError("Expected spoken English sentences")
    lengths = [len(re.findall(r"[A-Za-z0-9]+(?:['’-][A-Za-z0-9]+)*", line)) for line in lines]
    if not 265 <= sum(lengths) <= 395 or min(lengths) < 1 or max(lengths) > 30:
        raise ValueError(f"Revise length: {sum(lengths)} words, longest sentence {max(lengths)} words")


def quiz_ok(questions, lines, exam="ielts"):
    expected_opts = OPTION_COUNT.get(exam, 3)
    if not isinstance(questions, list) or len(questions) != 3:
        raise ValueError("Expected three questions")
    stems, evidence = set(), set()
    for q in questions:
        if not isinstance(q, dict) or not all(isinstance(q.get(k), str) and q[k].strip() for k in ("stem", "phrase", "explanation")):
            raise ValueError("Missing question text")
        opts = q.get("options")
        if not isinstance(opts, list) or len(opts) != expected_opts or not all(isinstance(o, str) and o.strip() for o in opts):
            raise ValueError(f"Expected {expected_opts} English options")
        if len({o.strip().casefold() for o in opts}) != expected_opts:
            raise ValueError("Expected distinct options")
        i = q.get("evidenceIndex")
        if type(q.get("answer")) != int or q["answer"] not in range(expected_opts):
            raise ValueError("Invalid answer index")
        if type(i) != int or i not in range(len(lines)) or q["phrase"] not in lines[i]:
            raise ValueError("Invalid answer or evidence span")
        evidence.add(i)
        stems.add(q["stem"].strip().casefold())
    indices = [q["evidenceIndex"] for q in questions]
    if len(stems) != 3 or len(evidence) != 3:
        raise ValueError("Questions must cover distinct evidence")
    if not (indices[0] < indices[1] < indices[2]):
        raise ValueError("Questions must follow chronological order (evidenceIndex ascending)")


def shuffle_options(questions):
    for q in questions:
        correct = q["options"][q["answer"]]
        random.shuffle(q["options"])
        q["answer"] = q["options"].index(correct)


def review(exam, data, usage):
    pack = EXAM_PROMPTS[exam]
    prompt = pack["review_quiz"] if "questions" in data else pack["review_passage"]
    verdict = call("review", prompt, data, usage)
    if verdict.get("pass") is not True:
        raise ValueError(str(verdict.get("feedback") or "Editorial review failed"))


def exam_profile(exam):
    level, style = EXAMS[exam]
    return dict(exam=exam, level=level, style=style)


def write_passage(exam, theme, day, recent, usage):
    profile = exam_profile(exam)
    prompt = EXAM_PROMPTS[exam]["write"]
    context = dict(day=day, theme=theme, recent=recent, **profile)
    draft = None
    for attempt in range(3):
        try:
            draft = call("write", prompt, context, usage)
            passage_ok(draft)
            check_vocabulary(exam, draft["sentences"])
            if draft["title"].strip().casefold() in {title.casefold() for title in recent}:
                raise ValueError("Duplicate title")
            review(exam, dict(theme=theme, recent=recent, draft=draft, **profile), usage)
            return draft
        except (ValueError, KeyError, TypeError, AttributeError) as exc:
            if attempt == 2:
                raise
            context.update(feedback=str(exc), previous=draft)


def generate_questions(exam, theme, draft, usage):
    profile = exam_profile(exam)
    prompt = EXAM_PROMPTS[exam]["quiz"]
    questions = None
    numbered = [dict(index=i, text=s) for i, s in enumerate(draft["sentences"])]
    quiz_input = dict(title=draft["title"], sentences=numbered, **profile)
    for attempt in range(4):
        try:
            questions = call("quiz", prompt, quiz_input, usage)["questions"]
            quiz_ok(questions, draft["sentences"], exam)
            shuffle_options(questions)
            review(exam, dict(theme=theme, passage=draft, questions=questions, **profile), usage)
            return questions
        except (KeyError, TypeError, ValueError, AttributeError) as exc:
            if attempt == 3:
                raise
            quiz_input.update(feedback=str(exc), previous=questions)
