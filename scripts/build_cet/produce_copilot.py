#!/usr/bin/env python3
"""Batch producer for CET listening Copilot study content using DeepSeek API."""

from __future__ import annotations

import argparse
import concurrent.futures
import datetime as dt
import http.client
import importlib.util
import json
import os
import random
import sys
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path
from typing import Any


ROOT = Path(__file__).resolve().parents[2]
ENV_PATH = ROOT / ".env"
DEFAULT_WORK_DIR = ROOT / "outputs" / "copilot-production-v1"
LOG_LOCK = threading.Lock()
ABORT_EVENT = threading.Event()
ABORT_REASON = ""

# Official DeepSeek pricing (USD per 1M tokens, peak rates; off-peak is 50%).
MODEL_PRICING_PEAK: dict[str, tuple[float, float, float]] = {
    # model_id: (cache_hit_in, cache_miss_in, out)
    "deepseek-v4-pro": (0.044, 1.32, 3.96),
    "deepseek-flash": (0.006, 0.30, 1.20),
}


def load_dotenv(path: Path) -> dict[str, str]:
    env: dict[str, str] = {}
    if not path.exists():
        return env
    for raw in path.read_text(encoding="utf-8").splitlines():
        line = raw.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, val = line.split("=", 1)
        key = key.strip()
        val = val.strip()
        if len(val) >= 2 and val[0] == val[-1] and val[0] in ("'", '"'):
            val = val[1:-1]
        env[key] = val
    return env


def load_validator(validate_path: Path):
    spec = importlib.util.spec_from_file_location("cet_validate", validate_path)
    if spec is None or spec.loader is None:
        raise RuntimeError(f"无法加载校验器: {validate_path}")
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def atomic_write_text(path: Path, text: str) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(f".{path.name}.{os.getpid()}.{threading.get_ident()}.tmp")
    tmp.write_text(text, encoding="utf-8")
    os.replace(tmp, path)


def atomic_write_json(path: Path, obj: Any) -> None:
    atomic_write_text(path, json.dumps(obj, ensure_ascii=False, indent=2) + "\n")


def remove_if_exists(path: Path) -> None:
    try:
        path.unlink()
    except FileNotFoundError:
        pass


def build_system_prompt(readme_text: str, example_text: str) -> str:
    return f"""你是一位资深的大学英语四六级（CET-4 / CET-6）听力教研专家与内容编辑。
请严格按照下面的《逐听 · 方案 A 听力解析生产准则 v1.0》和完整成品样例 `example.json`，将用户提供的一篇四六级听力基础稿 JSON 加工为高质量成品 JSON。

==================== 生产准则 README.md ====================
{readme_text}
==========================================================

==================== 成品标准 example.json ====================
{example_text}
=============================================================

==================== 严格输出要求（必须遵守） ====================
1. 你必须且只能输出一个合法的 JSON 对象（不要输出任何 Markdown 代码块标记或解释性文字）。
2. 先通读整篇英文原文和全部题目，独立判断每道题的答案，再对照基础稿的 `answer` 与 `evidence`。
3. 不可变字段与数组顺序必须与基础稿完全一致（严禁修改、留空或调换顺序）：
   - 篇章级：`id`, `groupId`, `section`, `source`, `title`, `audio`, `passageAudio`
   - 句子级：`sentences[i].index`, `start`, `end`, `text`（特别注意 `index` 是章节内编号，可能不是从 0 开始，禁止重排）
   - 题目级：`questions[i].number`, `prompt`, `answer`, `evidence`, `clip`
   - 选项级：`options[j].key`, `text`
4. 去掉根级 `status` 字段和每题内的 `draft` 外壳，将 `promptZh`、`marks`、`guidedQA` 直接放在题对象上，另在根级写入篇级 `guidedQA`。
5. 固定问句必须逐字一致：
   - 根级 `guidedQA` 只有 1 项，`question` 必须是 `"帮我讲讲这段原文"`（无标点）。
   - 每题 `guidedQA` 只有 1 项，`question` 必须是 `"这道题应该怎么听？"`（中文问号）。
6. 严禁虚构音频细节：当前为仅文本核验，不得声称录音中存在“吞音、连读、重读、停顿”等语音现象，也不得填写 `spoken` 字段。
7. 面向学生的讲解文案（`summary`、`difficulty`、`listen`、`strategy`、`reason`、`guidedQA.answer`）的表达要求：
   - **不要在给学生看的中文文案里直接写“第9句”“句14”这类内部索引编号**（因为章节内索引往往不从 1 开始，学生会困惑），请改用“开头”“结尾”“听到 `and so` 后”等可听信号定位。
   - `listen` 只给重听前的一句听辨目标（不提前泄题）；`strategy` 讲定位与判断逻辑；题级 `guidedQA` 按音频顺序展开完整听法，三处避免互相照抄。
   - 译文和讲解严守原文限定词（如 `long`、`some`、`likely`、否定词、人物归因边界），不混用“看到”与“听到”。
8. 高亮 `marks` 与 `pairs` 必须逐字精确匹配对应 `sentences[index].text`：
   - `marks[k].quote` 必须是对应句 `text` 中的**唯一**连续子串（严格区分大小写、标点、空格）；同题同句不同 `marks` 不得重叠。
   - `role == "answer"` 时，`option` 必须等于 `answer` 且 `index` 必须在 `evidence` 中；`role == "trap"` 时，`option` 不能等于 `answer`。
   - `pairs[k].phrase` 必须是对应句 `text` 的子串；`pairs[k].equivalent` 必须是题干 `prompt` 或正确选项 `text` 的子串。
9. 所有 `refs` 数组必须只包含本篇真实存在的 `sentences[].index`，严格升序且无重复；正确选项和题级 `guidedQA` 的 `refs` 必须包含该题全部 `evidence`；无依据的错项可填 `[]`。
10. `structure` 必须按顺序无缺漏、无重叠地覆盖本篇全部句子索引（首尾闭区间）。
11. **冲突处理机制**：如果你在独立审题后发现“原文与标准答案明显冲突、依据句错位、原文缺失导致无法推出标准答案，或多项同样成立”，**严禁自行修改标准答案或强行凑解释**。请在返回的 JSON 根级额外附加字段：
   `"_conflict": {{ "reason": "简明说明冲突点", "items": [ {{ "question": 题号, "sentenceIndices": [相关句索引], "excerpt": "关键原文摘录", "issue": "具体疑点", "suggestion": "建议人工核查内容" }} ] }}`
   其余字段仍尽力按规范补全。若无冲突，则**不要**包含 `_conflict` 字段。
"""


def _norm_ws(s: Any) -> str:
    if not isinstance(s, str):
        return ""
    return " ".join(s.split())


def verify_and_normalize_locked_fields(doc: dict[str, Any], base: dict[str, Any]) -> dict[str, Any]:
    """Verify structural identity, order, and verbatim texts before preserving immutable fields."""
    doc.pop("status", None)

    if doc.get("id") != base["id"]:
        raise ValueError(f"篇章 id 错位：返回 {doc.get('id')!r}，应为 {base['id']!r}")
    for k in ("id", "groupId", "section", "source", "title", "audio", "passageAudio"):
        doc[k] = base[k]

    sentences = doc.get("sentences")
    base_sentences = base["sentences"]
    if not isinstance(sentences, list) or len(sentences) != len(base_sentences):
        raise ValueError(
            f"sentences 数量不符：返回 {len(sentences) if isinstance(sentences, list) else type(sentences).__name__}，"
            f"应为 {len(base_sentences)}"
        )
    for pos, (s, raw) in enumerate(zip(sentences, base_sentences)):
        if not isinstance(s, dict):
            raise ValueError(f"sentences[{pos}] 不是对象")
        if s.get("index") != raw["index"]:
            raise ValueError(f"sentences[{pos}].index 错位：返回 {s.get('index')!r}，应为 {raw['index']!r}")
        if not isinstance(s.get("text"), str) or _norm_ws(s.get("text")) != _norm_ws(raw["text"]):
            raise ValueError(f"句 {raw['index']} text 缺失或与原稿不符，拒绝静默覆盖")
        for k in ("index", "text", "start", "end"):
            s[k] = raw[k]

    questions = doc.get("questions")
    base_questions = base["questions"]
    if not isinstance(questions, list) or len(questions) != len(base_questions):
        raise ValueError(
            f"questions 数量不符：返回 {len(questions) if isinstance(questions, list) else type(questions).__name__}，"
            f"应为 {len(base_questions)}"
        )
    for q_pos, (q, raw) in enumerate(zip(questions, base_questions)):
        if not isinstance(q, dict):
            raise ValueError(f"questions[{q_pos}] 不是对象")
        if q.get("number") != raw["number"]:
            raise ValueError(f"questions[{q_pos}].number 错位：返回 {q.get('number')!r}，应为 {raw['number']!r}")
        if not isinstance(q.get("prompt"), str) or _norm_ws(q.get("prompt")) != _norm_ws(raw["prompt"]):
            raise ValueError(f"Q{raw['number']}.prompt 缺失或与原稿不符，拒绝静默覆盖")
        if q.get("answer") != raw["answer"]:
            raise ValueError(
                f"Q{raw['number']}.answer 与标准答案不符：返回 {q.get('answer')!r}，"
                f"应为 {raw['answer']!r}（若有冲突请用 _conflict 上报）"
            )
        q.pop("draft", None)
        q.pop("spoken", None)

        options = q.get("options")
        base_options = raw["options"]
        if not isinstance(options, list) or len(options) != len(base_options):
            raise ValueError(f"Q{raw['number']}.options 数量不符")
        for o_pos, (opt, src) in enumerate(zip(options, base_options)):
            if not isinstance(opt, dict):
                raise ValueError(f"Q{raw['number']}.options[{o_pos}] 不是对象")
            if opt.get("key") != src["key"]:
                raise ValueError(f"Q{raw['number']}.options[{o_pos}].key 顺序错位：返回 {opt.get('key')!r}，应为 {src['key']!r}")
            if not isinstance(opt.get("text"), str) or _norm_ws(opt.get("text")) != _norm_ws(src["text"]):
                raise ValueError(f"Q{raw['number']}.{src['key']}.text 缺失或与原稿不符，拒绝静默覆盖")
            opt["key"] = src["key"]
            opt["text"] = src["text"]

        for k in ("number", "prompt", "answer", "evidence", "clip"):
            q[k] = raw[k]

    return doc


class TransientAPIError(RuntimeError):
    """Rate limit (429), timeout, or 5xx error that should be retried with backoff."""


class FatalAPIError(RuntimeError):
    """Auth (401/403) or bad request (400) error that should not be retried as JSON fix."""


def estimate_cost_usd(
    usage: dict[str, int],
    model: str,
    base_url: str = "https://api.deepseek.com",
    off_peak: bool = False,
) -> float | None:
    parsed = urllib.parse.urlparse(base_url)
    if (parsed.hostname or "").lower() != "api.deepseek.com":
        return None
    pricing = MODEL_PRICING_PEAK.get(model)
    if pricing is None:
        return None
    hit_rate, miss_rate, out_rate = pricing
    hit = usage.get("prompt_cache_hit_tokens", 0)
    miss = usage.get("prompt_cache_miss_tokens", 0)
    if hit == 0 and miss == 0:
        miss = usage.get("prompt_tokens", 0)
    out = usage.get("completion_tokens", 0)
    mult = 0.5 if off_peak else 1.0
    return mult * (hit * hit_rate + miss * miss_rate + out * out_rate) / 1_000_000


def safe_append_jsonl(path: Path, record: dict[str, Any]) -> None:
    """Append a JSONL record; never raise so logging I/O cannot trigger duplicate paid calls."""
    try:
        path.parent.mkdir(parents=True, exist_ok=True)
        with LOG_LOCK:
            with path.open("a", encoding="utf-8") as f:
                f.write(json.dumps(record, ensure_ascii=False) + "\n")
                f.flush()
    except OSError as exc:
        print(f"  [warn] 写入流水日志失败 ({path}): {exc}", file=sys.stderr, flush=True)


def call_deepseek(
    api_key: str,
    base_url: str,
    model: str,
    messages: list[dict[str, str]],
    pid: str,
    attempt: int,
    api_usage_log: Path,
    max_tokens: int = 32768,
    timeout: int = 180,
    max_http_retries: int = 3,
) -> tuple[str, str, dict[str, Any], str]:
    """Call DeepSeek Chat Completions API using SSE streaming to prevent IncompleteRead on long thinking."""
    global ABORT_REASON
    if ABORT_EVENT.is_set():
        raise FatalAPIError(f"批量任务已熔断停止: {ABORT_REASON}")

    url = base_url.rstrip("/") + "/chat/completions"
    payload = {
        "model": model,
        "messages": messages,
        "response_format": {"type": "json_object"},
        "thinking": {"type": "enabled"},
        "max_tokens": max_tokens,
        "stream": True,
        "stream_options": {"include_usage": True},
    }
    data = json.dumps(payload, ensure_ascii=False).encode("utf-8")

    last_exc: Exception | None = None
    for retry in range(max_http_retries + 1):
        if ABORT_EVENT.is_set():
            raise FatalAPIError(f"批量任务已熔断停止: {ABORT_REASON}")

        req = urllib.request.Request(
            url,
            data=data,
            headers={
                "Content-Type": "application/json",
                "Authorization": f"Bearer {api_key}",
            },
            method="POST",
        )
        try:
            content_parts: list[str] = []
            reasoning_parts: list[str] = []
            resp_model = model
            raw_usage: dict[str, Any] = {}
            saw_done = False

            with urllib.request.urlopen(req, timeout=timeout) as resp:
                http_status = getattr(resp, "status", 200)
                for raw_line in resp:
                    line = raw_line.decode("utf-8", errors="replace").strip()
                    if not line or line.startswith(":"):
                        continue
                    if not line.startswith("data:"):
                        continue
                    chunk_str = line[5:].strip()
                    if chunk_str == "[DONE]":
                        saw_done = True
                        break
                    chunk = json.loads(chunk_str)
                    if chunk.get("model"):
                        resp_model = chunk["model"]
                    if chunk.get("usage"):
                        raw_usage = chunk["usage"]
                    choices = chunk.get("choices") or []
                    if choices:
                        delta = choices[0].get("delta") or {}
                        if delta.get("content"):
                            content_parts.append(delta["content"])
                        if delta.get("reasoning_content"):
                            reasoning_parts.append(delta["reasoning_content"])

            req_usage = {
                "prompt_tokens": int(raw_usage.get("prompt_tokens", 0)),
                "prompt_cache_hit_tokens": int(raw_usage.get("prompt_cache_hit_tokens", 0)),
                "prompt_cache_miss_tokens": int(raw_usage.get("prompt_cache_miss_tokens", 0)),
                "completion_tokens": int(raw_usage.get("completion_tokens", 0)),
                "reasoning_tokens": int((raw_usage.get("completion_tokens_details") or {}).get("reasoning_tokens", 0)),
            }
            safe_append_jsonl(
                api_usage_log,
                {
                    "timestamp": dt.datetime.now().isoformat(timespec="seconds"),
                    "id": pid,
                    "attempt": attempt,
                    "http_retry": retry,
                    "http_status": http_status,
                    "stream_complete": saw_done,
                    "requested_model": model,
                    "response_model": resp_model,
                    "base_url": base_url,
                    "usage": req_usage,
                    "cost_peak_usd": estimate_cost_usd(req_usage, resp_model, base_url, off_peak=False),
                    "cost_off_peak_usd": estimate_cost_usd(req_usage, resp_model, base_url, off_peak=True),
                },
            )

            content = "".join(content_parts).strip()
            reasoning = "".join(reasoning_parts).strip()
            if not content:
                raise ValueError("流式响应结束但 content 为空")
            return content, reasoning, req_usage, resp_model
        except urllib.error.HTTPError as e:
            err_body = e.read().decode("utf-8", errors="replace")[:500]
            safe_append_jsonl(
                api_usage_log,
                {
                    "timestamp": dt.datetime.now().isoformat(timespec="seconds"),
                    "id": pid,
                    "attempt": attempt,
                    "http_retry": retry,
                    "http_status": e.code,
                    "requested_model": model,
                    "base_url": base_url,
                    "error": err_body,
                },
            )
            if e.code in (401, 402, 403):
                ABORT_REASON = f"HTTP {e.code}: {err_body}"
                ABORT_EVENT.set()
                raise FatalAPIError(ABORT_REASON) from e
            if e.code == 429 or 500 <= e.code <= 599:
                last_exc = TransientAPIError(f"HTTP {e.code}: {err_body}")
                if retry < max_http_retries:
                    delay = min(60.0, (2 ** (retry + 1)) + random.uniform(0.5, 2.5))
                    time.sleep(delay)
                    continue
                raise last_exc from e
            raise FatalAPIError(f"HTTP {e.code}: {err_body}") from e
        except (urllib.error.URLError, http.client.IncompleteRead, http.client.HTTPException, TimeoutError, ConnectionError, OSError) as e:
            safe_append_jsonl(
                api_usage_log,
                {
                    "timestamp": dt.datetime.now().isoformat(timespec="seconds"),
                    "id": pid,
                    "attempt": attempt,
                    "http_retry": retry,
                    "http_status": None,
                    "requested_model": model,
                    "base_url": base_url,
                    "error": str(e),
                },
            )
            last_exc = TransientAPIError(f"网络/流读取异常: {e}")
            if retry < max_http_retries:
                delay = min(60.0, (2 ** (retry + 1)) + random.uniform(0.5, 2.5))
                time.sleep(delay)
                continue
            raise last_exc from e

    assert last_exc is not None
    raise last_exc


def parse_json_object(text: str) -> dict[str, Any]:
    cleaned = text.strip()
    if cleaned.startswith("```"):
        lines = cleaned.splitlines()
        if lines[0].startswith("```"):
            lines = lines[1:]
        if lines and lines[-1].strip() == "```":
            lines = lines[:-1]
        cleaned = "\n".join(lines).strip()
    obj = json.loads(cleaned)
    if not isinstance(obj, dict):
        raise ValueError("返回的不是 JSON 对象")
    return obj


def is_valid_existing_state(pid: str, input_path: Path, work_dir: Path, validator: Any) -> str | None:
    """Return 'output' or 'review' only if state is clean, unambiguous, and valid; else None."""
    out_path = work_dir / "output" / f"{pid}.json"
    rev_path = work_dir / "review" / f"{pid}.json"
    rev_meta = work_dir / "review" / f"{pid}.conflict.json"

    has_out = out_path.exists()
    has_rev_any = rev_path.exists() or rev_meta.exists()

    if has_out and has_rev_any:
        return None

    if has_out:
        try:
            base = json.loads(input_path.read_text(encoding="utf-8-sig"))
            doc = json.loads(out_path.read_text(encoding="utf-8-sig"))
            validator.validate(doc, base)
            return "output"
        except Exception:
            return None

    if rev_path.exists() and rev_meta.exists():
        try:
            base = json.loads(input_path.read_text(encoding="utf-8-sig"))
            doc = json.loads(rev_path.read_text(encoding="utf-8-sig"))
            meta = json.loads(rev_meta.read_text(encoding="utf-8-sig"))
            conflict = meta.get("conflict") if isinstance(meta, dict) else None
            if (
                isinstance(doc, dict)
                and doc.get("id") == pid
                and isinstance(doc.get("sentences"), list)
                and len(doc["sentences"]) == len(base["sentences"])
                and isinstance(doc.get("questions"), list)
                and len(doc["questions"]) == len(base["questions"])
                and meta.get("id") == pid
                and isinstance(conflict, dict)
                and bool(conflict.get("reason") or conflict.get("items"))
            ):
                return "review"
        except Exception:
            return None

    return None


def process_one(
    input_path: Path,
    work_dir: Path,
    system_prompt: str,
    validator: Any,
    api_key: str,
    base_url: str,
    model: str,
    max_attempts: int = 3,
) -> dict[str, Any]:
    pid = input_path.stem
    base = json.loads(input_path.read_text(encoding="utf-8-sig"))
    raw_text = json.dumps(base, ensure_ascii=False, indent=2)

    messages: list[dict[str, str]] = [
        {"role": "system", "content": system_prompt},
        {
            "role": "user",
            "content": (
                f"请按规范将以下材料（id: {pid}）加工为成品 JSON。"
                "务必独立审题核对原文与标准答案，确保所有字段、顺序、原文、题干、引用、逐字摘录严格符合校验规则。\n\n"
                f"基础稿 JSON：\n{raw_text}"
            ),
        },
    ]

    total_usage = {
        "prompt_tokens": 0,
        "prompt_cache_hit_tokens": 0,
        "prompt_cache_miss_tokens": 0,
        "completion_tokens": 0,
        "reasoning_tokens": 0,
    }
    api_usage_log = work_dir / "api_usage.jsonl"
    out_path = work_dir / "output" / f"{pid}.json"
    rev_path = work_dir / "review" / f"{pid}.json"
    rev_meta = work_dir / "review" / f"{pid}.conflict.json"

    t0 = time.time()
    last_error = ""
    attempts_made = 0
    last_resp_model = model

    for attempt in range(1, max_attempts + 1):
        attempts_made = attempt
        try:
            content, _reasoning, req_usage, resp_model = call_deepseek(
                api_key=api_key,
                base_url=base_url,
                model=model,
                messages=messages,
                pid=pid,
                attempt=attempt,
                api_usage_log=api_usage_log,
            )
            last_resp_model = resp_model
            for k, v in req_usage.items():
                total_usage[k] += v

            if not content:
                raise ValueError("模型返回空内容")

            doc = parse_json_object(content)
            conflict = doc.pop("_conflict", None)
            doc = verify_and_normalize_locked_fields(doc, base)

            if conflict:
                # Write conflict evidence first, then review doc, then remove old output.
                atomic_write_json(
                    rev_meta,
                    {
                        "id": pid,
                        "timestamp": dt.datetime.now().isoformat(timespec="seconds"),
                        "model": resp_model,
                        "conflict": conflict,
                    },
                )
                atomic_write_json(rev_path, doc)
                remove_if_exists(out_path)
                elapsed = round(time.time() - t0, 1)
                return {
                    "id": pid,
                    "status": "review",
                    "attempts": attempts_made,
                    "elapsed_sec": elapsed,
                    "model": resp_model,
                    "usage": total_usage,
                    "conflict": conflict,
                    "path": str(rev_path),
                }

            ns, nq, no = validator.validate(doc, base)
            atomic_write_json(out_path, doc)
            remove_if_exists(rev_path)
            remove_if_exists(rev_meta)
            elapsed = round(time.time() - t0, 1)
            return {
                "id": pid,
                "status": "passed",
                "attempts": attempts_made,
                "elapsed_sec": elapsed,
                "model": resp_model,
                "sentences": ns,
                "questions": nq,
                "options": no,
                "usage": total_usage,
                "path": str(out_path),
            }
        except (TransientAPIError, FatalAPIError) as exc:
            last_error = str(exc)
            print(f"  [api-error] {pid}: {last_error}", flush=True)
            break
        except Exception as exc:
            last_error = str(exc)
            print(f"  [retry {attempt}/{max_attempts}] {pid}: {last_error}", flush=True)
            if attempt < max_attempts:
                messages = [
                    messages[0],
                    messages[1],
                    {
                        "role": "user",
                        "content": (
                            f"上一次生成的 JSON 未通过校验或解析失败，具体报错：{last_error}\n"
                            "请严格修复上述问题，保持所有句索引、原文、题号、题干、选项键与选项原文顺序与基础稿完全一致，"
                            "并重新输出完整的合法成品 JSON（不要遗漏任何字段）。"
                        ),
                    },
                ]
                time.sleep(2)

    elapsed = round(time.time() - t0, 1)
    return {
        "id": pid,
        "status": "failed",
        "attempts": attempts_made,
        "elapsed_sec": elapsed,
        "model": last_resp_model,
        "error": last_error,
        "usage": total_usage,
    }


def main() -> int:
    parser = argparse.ArgumentParser(description="Produce CET Copilot JSON files via DeepSeek API.")
    parser.add_argument("--work-dir", type=Path, default=DEFAULT_WORK_DIR)
    parser.add_argument("--ids", nargs="*", help="Specific passage IDs to produce")
    parser.add_argument("--all", action="store_true", help="Produce all files in input/")
    parser.add_argument("--workers", type=int, default=6, help="Concurrent API workers")
    parser.add_argument("--force", action="store_true", help="Overwrite existing output/review files")
    parser.add_argument("--max-attempts", type=int, default=3)
    args = parser.parse_args()

    dotenv = load_dotenv(ENV_PATH)
    api_key = os.environ.get("COPILOT_CONTENT_API_KEY") or dotenv.get("COPILOT_CONTENT_API_KEY", "")
    model = os.environ.get("COPILOT_CONTENT_MODEL") or dotenv.get("COPILOT_CONTENT_MODEL", "deepseek-v4-pro")
    base_url = os.environ.get("COPILOT_CONTENT_BASE_URL") or dotenv.get("COPILOT_CONTENT_BASE_URL", "https://api.deepseek.com")

    if not api_key:
        print("错误：.env 中未配置 COPILOT_CONTENT_API_KEY", file=sys.stderr)
        return 1

    work_dir: Path = args.work_dir
    input_dir = work_dir / "input"
    (work_dir / "output").mkdir(parents=True, exist_ok=True)
    (work_dir / "review").mkdir(parents=True, exist_ok=True)

    readme_text = (work_dir / "README.md").read_text(encoding="utf-8")
    example_text = (work_dir / "example.json").read_text(encoding="utf-8")
    validator = load_validator(work_dir / "validate.py")
    system_prompt = build_system_prompt(readme_text, example_text)

    if args.all:
        targets = sorted(input_dir.glob("*.json"))
    elif args.ids:
        seen: set[str] = set()
        targets = []
        for pid in args.ids:
            if pid in seen:
                continue
            seen.add(pid)
            p = input_dir / f"{pid}.json"
            if not p.exists():
                print(f"错误：找不到输入文件 {p}", file=sys.stderr)
                return 1
            targets.append(p)
    else:
        print("请指定 --ids <id...> 或 --all", file=sys.stderr)
        return 1

    if not args.force:
        filtered = []
        for p in targets:
            pid = p.stem
            state = is_valid_existing_state(pid, p, work_dir, validator)
            if state:
                print(f"[skip] {pid} 已有有效 {state}", flush=True)
                continue
            filtered.append(p)
        targets = filtered

    if not targets:
        print("没有需要处理的篇目。")
        return 0

    print(f"开始生产：{len(targets)} 篇 | 模型：{model} | 并发：{args.workers}", flush=True)
    usage_log = work_dir / "usage_log.jsonl"
    results: list[dict[str, Any]] = []

    def run_task(p: Path) -> dict[str, Any]:
        print(f"[start] {p.stem}", flush=True)
        res = process_one(
            input_path=p,
            work_dir=work_dir,
            system_prompt=system_prompt,
            validator=validator,
            api_key=api_key,
            base_url=base_url,
            model=model,
            max_attempts=args.max_attempts,
        )
        res["timestamp"] = dt.datetime.now().isoformat(timespec="seconds")
        safe_append_jsonl(usage_log, res)
        u = res["usage"]
        print(
            f"[done] {res['id']} -> {res['status']} "
            f"(attempts={res['attempts']}, {res['elapsed_sec']}s, "
            f"in={u['prompt_tokens']}[hit={u['prompt_cache_hit_tokens']}], out={u['completion_tokens']})",
            flush=True,
        )
        return res

    with concurrent.futures.ThreadPoolExecutor(max_workers=args.workers) as pool:
        futs = [pool.submit(run_task, p) for p in targets]
        for fut in concurrent.futures.as_completed(futs):
            results.append(fut.result())

    passed = [r for r in results if r["status"] == "passed"]
    review = [r for r in results if r["status"] == "review"]
    failed = [r for r in results if r["status"] == "failed"]

    agg = {
        "prompt_tokens": sum(r["usage"]["prompt_tokens"] for r in results),
        "prompt_cache_hit_tokens": sum(r["usage"]["prompt_cache_hit_tokens"] for r in results),
        "prompt_cache_miss_tokens": sum(r["usage"]["prompt_cache_miss_tokens"] for r in results),
        "completion_tokens": sum(r["usage"]["completion_tokens"] for r in results),
        "reasoning_tokens": sum(r["usage"]["reasoning_tokens"] for r in results),
    }
    cost_peak = estimate_cost_usd(agg, model, base_url, off_peak=False)
    cost_off = estimate_cost_usd(agg, model, base_url, off_peak=True)

    print("\n================ 本轮生产汇总 ================")
    print(f"通过: {len(passed)} 篇 | 待复核(冲突): {len(review)} 篇 | 失败: {len(failed)} 篇")
    print(
        f"Token 用量: input={agg['prompt_tokens']} "
        f"(cache_hit={agg['prompt_cache_hit_tokens']}, cache_miss={agg['prompt_cache_miss_tokens']}), "
        f"output={agg['completion_tokens']} (reasoning={agg['reasoning_tokens']})"
    )
    if cost_peak is not None and cost_off is not None:
        print(f"估算费用 ({model}): 高峰 ${cost_peak:.4f} / 非高峰 ${cost_off:.4f}")
    else:
        print(f"估算费用 ({model} @ {base_url}): 无内置费率表，请查看 api_usage.jsonl 按实际账单核算")
    if review:
        print("待复核篇目:", [r["id"] for r in review])
    if failed:
        print("失败篇目:", [(r["id"], r.get("error")) for r in failed])

    return 0 if not failed else 1


if __name__ == "__main__":
    sys.exit(main())
