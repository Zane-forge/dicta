import type { AssistantId } from "./types";

export interface ReviewAiAskRequest {
  lessonId: string;
  questionNumber: number;
  assistant: AssistantId;
  query: string;
  quote?: {
    sentenceIndex: number;
    text: string;
  };
  history?: Array<{
    role: "user" | "assistant";
    content: string;
  }>;
}

export interface ReviewAiStreamCallbacks {
  onDelta: (chunk: string) => void;
  onDone: (payload: { refs: number[]; blocked: boolean }) => void;
  onBlocked: (message: string) => void;
  onError: (code: string, message: string) => void;
}

export class ReviewAiHttpError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = "ReviewAiHttpError";
    this.status = status;
    this.code = code;
  }
}

function parseSseEventBlock(block: string): { event: string; data: string } | null {
  const lines = block.split(/\r?\n/);
  let event = "message";
  const dataLines: string[] = [];
  for (const line of lines) {
    if (!line || line.startsWith(":")) continue;
    if (line.startsWith("event:")) {
      event = line.slice(6).trim();
    } else if (line.startsWith("data:")) {
      dataLines.push(line.slice(5).trimStart());
    }
  }
  if (dataLines.length === 0) return null;
  return { event, data: dataLines.join("\n") };
}

/**
 * 调用后端四六级复盘 AI 流式接口 POST /api/papers/review-ai/ask。
 * 支持真实 SSE 流式 delta、前置无关问题 blocked 事件与标准 HTTP 状态错误。
 */
export async function streamReviewAiAsk(
  request: ReviewAiAskRequest,
  callbacks: ReviewAiStreamCallbacks,
  signal?: AbortSignal,
): Promise<void> {
  const response = await fetch("/api/papers/review-ai/ask", {
    method: "POST",
    credentials: "same-origin",
    headers: {
      "Content-Type": "application/json",
      "x-dicta-requested-with": "1",
    },
    body: JSON.stringify(request),
    signal,
  });

  if (!response.ok) {
    let code = "HTTP_ERROR";
    let message = "请求失败，请稍后重试";
    try {
      const errBody = (await response.json()) as { error?: { code?: string; message?: string }; code?: string; message?: string };
      code = errBody?.error?.code ?? errBody?.code ?? code;
      message = errBody?.error?.message ?? errBody?.message ?? message;
    } catch {
      // ignore non-json error body
    }
    throw new ReviewAiHttpError(response.status, code, message);
  }

  if (!response.body) {
    throw new ReviewAiHttpError(500, "EMPTY_STREAM", "服务端未返回流式数据");
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder("utf-8");
  let buffer = "";
  let completed = false;

  const handleBlock = (rawBlock: string) => {
    const parsed = parseSseEventBlock(rawBlock);
    if (!parsed) return;
    let payload: Record<string, unknown> = {};
    try {
      payload = JSON.parse(parsed.data) as Record<string, unknown>;
    } catch {
      return;
    }
    if (parsed.event === "delta" && typeof payload.text === "string") {
      callbacks.onDelta(payload.text);
    } else if (parsed.event === "blocked") {
      completed = true;
      const msg = typeof payload.message === "string" && payload.message.trim()
        ? payload.message
        : "这个问题和当前听力材料不太相关，试着问我原文里的词句或这道题的听法吧。";
      callbacks.onBlocked(msg);
    } else if (parsed.event === "done") {
      completed = true;
      const refs = Array.isArray(payload.refs)
        ? payload.refs.filter((n): n is number => typeof n === "number" && Number.isInteger(n))
        : [];
      callbacks.onDone({ refs, blocked: Boolean(payload.blocked) });
    } else if (parsed.event === "error") {
      completed = true;
      callbacks.onError(
        typeof payload.code === "string" ? payload.code : "REVIEW_AI_UPSTREAM_ERROR",
        typeof payload.message === "string" ? payload.message : "AI 服务响应中断，请稍后重试",
      );
    }
  };

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const parts = buffer.split(/\r?\n\r?\n/);
      buffer = parts.pop() ?? "";
      for (const part of parts) {
        if (part.trim()) handleBlock(part);
      }
    }
    buffer += decoder.decode();
    if (buffer.trim()) handleBlock(buffer);
    if (!completed && !signal?.aborted) {
      callbacks.onDone({ refs: [], blocked: false });
    }
  } finally {
    reader.releaseLock();
  }
}

export interface ReviewAiFeedbackPayload {
  action: "copy" | "like" | "dislike" | "clear";
  turnKey: string;
  lessonId: string;
  questionNumber: number;
  assistant: AssistantId;
  replyKind: "guided_passage" | "guided_question" | "remote_ai" | "offline_search";
  quoteText?: string;
  userQuery: string;
  assistantAnswer: string;
}

/**
 * 上报卷卷/波波回复的复制、点赞、点踩事件及关联对话（用于评测统计）。
 * 容错静默，不中断用户交互。
 */
export async function reportReviewAiFeedback(payload: ReviewAiFeedbackPayload): Promise<void> {
  try {
    await fetch("/api/papers/review-ai/feedback", {
      method: "POST",
      credentials: "same-origin",
      headers: {
        "Content-Type": "application/json",
        "x-dicta-requested-with": "1",
      },
      body: JSON.stringify(payload),
    });
  } catch {
    // 埋点失败不阻断前端体验
  }
}
