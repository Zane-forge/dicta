import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { IncomingMessage, ServerResponse } from "node:http";
import {
  buildIeltsSentenceMap,
  findIeltsQuestionByNumber,
  isIeltsReviewLesson,
  type IeltsReviewLesson,
  type IeltsReviewQuestion,
} from "../../src/lib/papers/ieltsReviewContent.ts";
import {
  buildSentenceMap,
  isReviewLesson,
  type ReviewLesson,
  type ReviewQuestion,
} from "../../src/lib/papers/reviewContent.ts";
import type { Config } from "../config.ts";
import { HttpError } from "../errors.ts";
import { appendUsageLog } from "../usageLog.ts";
import type { ReviewAiClient, ReviewAiUsage } from "./client.ts";
import { blockedMessage, shouldBlock } from "./guard.ts";
import { buildMessages, type HistoryMessage, type Quote } from "./prompt.ts";
import type { ReviewAiRateLimiter } from "./rateLimit.ts";

function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function parseAsk(body: Record<string, unknown>) {
  const { lessonId, questionNumber, assistant = "juanjuan", history = [] } = body;
  const query = typeof body.query === "string" ? body.query.trim() : "";
  if (typeof lessonId !== "string" || !/^[a-zA-Z0-9_-]+$/.test(lessonId)
    || typeof questionNumber !== "number" || !Number.isSafeInteger(questionNumber) || questionNumber < 1
    || (assistant !== "juanjuan" && assistant !== "bobo") || !query || [...query].length > 300
    || !Array.isArray(history)) throw new HttpError(400, "INVALID_REVIEW_AI_REQUEST", "听力追问参数无效");

  let quote: Quote | undefined;
  if (body.quote !== undefined) {
    const q = body.quote;
    if (!record(q) || typeof q.sentenceIndex !== "number" || !Number.isSafeInteger(q.sentenceIndex)
      || q.sentenceIndex < 0 || typeof q.text !== "string" || !q.text.trim() || [...q.text].length > 300) {
      throw new HttpError(400, "INVALID_QUOTE", "引用内容无效");
    }
    quote = { sentenceIndex: q.sentenceIndex, text: q.text };
  }
  const recent: HistoryMessage[] = [];
  for (let i = history.length - 1; i >= 0 && recent.length < 6; i--) {
    const entry: unknown = history[i];
    if (record(entry) && (entry.role === "user" || entry.role === "assistant")
      && typeof entry.content === "string" && entry.content.trim()) {
      recent.unshift({ role: entry.role, content: [...entry.content.trim()].slice(0, 600).join("") });
    }
  }
  return { lessonId, questionNumber, assistant, query, quote, history: recent } as const;
}

function missingLesson() {
  return new HttpError(404, "REVIEW_LESSON_NOT_FOUND", "未找到对应的听力解析");
}

async function loadLesson(
  dir: string,
  id: string,
): Promise<{ kind: "cet"; lesson: ReviewLesson } | { kind: "ielts"; lesson: IeltsReviewLesson }> {
  try {
    const file = await readFile(join(dir, "papers/reviews/v1", id + ".json"), "utf8");
    const lesson: unknown = JSON.parse(file);
    if (!isReviewLesson(lesson) || lesson.id !== id) throw missingLesson();
    return { kind: "cet", lesson };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }

  let file: string;
  try {
    file = await readFile(join(dir, "papers/reviews/ielts-v1", id + ".json"), "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") throw missingLesson();
    throw error;
  }
  const lesson: unknown = JSON.parse(file);
  if (!isIeltsReviewLesson(lesson) || lesson.id !== id) throw missingLesson();
  return { kind: "ielts", lesson };
}

export async function handleReviewAiAsk(req: IncomingMessage, res: ServerResponse, body: Record<string, unknown>,
  { config, userId, now, client, limiter }: {
    config: Config; userId: string; now: number; client: ReviewAiClient; limiter: ReviewAiRateLimiter;
  }) {
  const { lessonId, questionNumber, assistant, query, quote, history } = parseAsk(body);
  const loaded = await loadLesson(config.dialogueContentDir, lessonId);
  const lesson = loaded.lesson;
  const question: ReviewQuestion | IeltsReviewQuestion | undefined =
    loaded.kind === "cet"
      ? loaded.lesson.questions.find(q => q.number === questionNumber)
      : findIeltsQuestionByNumber(loaded.lesson, questionNumber);
  if (!question) throw missingLesson();
  const sentences = loaded.kind === "cet" ? buildSentenceMap(loaded.lesson) : buildIeltsSentenceMap(loaded.lesson);
  const quotedSentence = quote && sentences.get(quote.sentenceIndex);
  if (quote && !quotedSentence) throw new HttpError(400, "INVALID_QUOTE_SENTENCE", "引用的句子不存在");

  function startStream() {
    res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
    res.setHeader("X-Accel-Buffering", "no");
    res.flushHeaders();
  }
  function send(event: string, data: object) {
    res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  }

  if (res.destroyed) return;
  if (shouldBlock(query, lesson, !!quote)) {
    appendUsageLog(
      config.usageLogsDir,
      {
        module: "review_ai",
        model: config.reviewAiModel,
        baseUrl: config.reviewAiBaseUrl,
        calls: 0,
        blocked: 1,
      },
      now,
    );
    startStream();
    send("blocked", { message: blockedMessage[assistant] });
    res.end();
    return;
  }
  if (!config.reviewAiApiKey) throw new HttpError(503, "REVIEW_AI_NOT_CONFIGURED", "听力搭子 AI 服务暂未配置");
  limiter.consume(`user:${userId}`, now);
  const evidence = question.evidence.map(index => sentences.get(index)!);
  const messages = buildMessages(assistant, lesson, question, evidence, quotedSentence, quote, history, query);
  const refs = quote ? [quote.sentenceIndex] : [...new Set(question.evidence)];
  const controller = new AbortController();
  const abort = () => controller.abort();
  // IncomingMessage also emits close when the request body finishes normally.
  const requestClosed = () => { if (!req.complete) abort(); };
  req.once("close", requestClosed);
  res.once("close", abort);
  const usageHolder: { value: ReviewAiUsage | null } = { value: null };
  let emittedChars = 0;
  try {
    startStream();
    for await (const text of client.stream(messages, controller.signal, (u) => { usageHolder.value = u; })) {
      if (controller.signal.aborted) break;
      emittedChars += text.length;
      send("delta", { text });
    }
    if (!controller.signal.aborted) {
      send("done", { refs, blocked: false });
      const u = usageHolder.value;
      appendUsageLog(
        config.usageLogsDir,
        {
          module: "review_ai",
          model: config.reviewAiModel,
          baseUrl: config.reviewAiBaseUrl,
          calls: 1,
          blocked: 0,
          inputTokens: u ? u.cacheHitTokens + u.cacheMissTokens : 0,
          cacheHitTokens: u?.cacheHitTokens ?? 0,
          cacheMissTokens: u?.cacheMissTokens ?? 0,
          outputTokens: u?.completionTokens ?? 0,
          chars: emittedChars,
        },
        now,
      );
    }
  } catch {
    if (!controller.signal.aborted) send("error", { code: "REVIEW_AI_UPSTREAM_ERROR", message: "AI 服务响应中断，请稍后重试" });
  } finally {
    req.off("close", requestClosed);
    res.off("close", abort);
    res.end();
  }
}
