import type { Config } from "../config.ts";
import type { Message } from "./prompt.ts";

export interface ReviewAiUsage {
  promptTokens: number;
  cacheHitTokens: number;
  cacheMissTokens: number;
  completionTokens: number;
}

export interface ReviewAiClient {
  stream(
    messages: Message[],
    signal: AbortSignal,
    onUsage?: (usage: ReviewAiUsage) => void,
  ): AsyncIterable<string>;
}

function toNonNegInt(v: unknown): number {
  return typeof v === "number" && Number.isFinite(v) && v > 0 ? Math.trunc(v) : 0;
}

export function createReviewAiClient(config: Config, fetchImpl = fetch): ReviewAiClient {
  return {
    async *stream(messages, signal, onUsage) {
      const url = config.reviewAiBaseUrl.replace(/\/+$/, "") + "/chat/completions";
      const response = await fetchImpl(url, {
        method: "POST", signal,
        headers: { Authorization: `Bearer ${config.reviewAiApiKey}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          model: config.reviewAiModel,
          messages,
          stream: true,
          stream_options: { include_usage: true },
          max_tokens: 450,
          temperature: 0.4,
        }),
      });
      if (!response.ok || !response.body) {
        await response.body?.cancel();
        throw new Error("Review AI request failed");
      }
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      let data: string[] = [];
      try {
        while (true) {
          const chunk = await reader.read();
          if (chunk.done) throw new Error("Incomplete review AI stream");
          buffer += decoder.decode(chunk.value, { stream: true });
          let end: number;
          while ((end = buffer.indexOf("\n")) !== -1) {
            const line = buffer.slice(0, end).replace(/\r$/, "");
            buffer = buffer.slice(end + 1);
            if (line.startsWith("data:")) data.push(line.slice(5).trimStart());
            if (line || !data.length) continue;
            const payload = data.join("\n");
            data = [];
            if (payload === "[DONE]") return;
            const frame = JSON.parse(payload);
            if (frame.error || !Array.isArray(frame.choices)) throw new Error("Invalid review AI stream");
            if (frame.usage && typeof frame.usage === "object" && onUsage) {
              const promptTokens = toNonNegInt(frame.usage.prompt_tokens);
              const cacheHitTokens = toNonNegInt(frame.usage.prompt_cache_hit_tokens);
              const rawMiss = frame.usage.prompt_cache_miss_tokens;
              const cacheMissTokens =
                rawMiss !== undefined && rawMiss !== null
                  ? toNonNegInt(rawMiss)
                  : Math.max(0, promptTokens - cacheHitTokens);
              const completionTokens = toNonNegInt(frame.usage.completion_tokens);
              onUsage({ promptTokens, cacheHitTokens, cacheMissTokens, completionTokens });
            }
            const text = frame.choices[0]?.delta?.content;
            if (typeof text === "string" && text) yield text;
          }
        }
      } finally {
        try { await reader.cancel(); } finally { reader.releaseLock(); }
      }
    },
  };
}
