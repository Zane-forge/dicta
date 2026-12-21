import { HttpError } from "../errors.ts";

export interface TranscribeAudioInput {
  audio: Buffer;
  mimeType: string;
  language?: string;
}

export interface TranscribeAudioResult {
  text: string;
  provider: string;
  model: string;
}

export interface ShadowingAsrProvider {
  readonly configured: boolean;
  readonly provider: string;
  readonly model: string;
  transcribe(input: TranscribeAudioInput): Promise<TranscribeAudioResult>;
}

const MIME_TO_FORMAT: Readonly<Record<string, string>> = {
  "audio/webm": "webm",
  "audio/ogg": "ogg",
  "audio/mp4": "mp4",
  "audio/x-m4a": "m4a",
  "audio/m4a": "m4a",
  "audio/mpeg": "mp3",
  "audio/mp3": "mp3",
  "audio/wav": "wav",
  "audio/x-wav": "wav",
};

export function normalizeAudioMime(raw: string): { mimeType: string; format: string } | null {
  const base = raw.split(";")[0]?.trim().toLowerCase() ?? "";
  if (!base || !Object.hasOwn(MIME_TO_FORMAT, base)) return null;
  return { mimeType: base, format: MIME_TO_FORMAT[base]! };
}

function extractTranscriptText(payload: unknown): string {
  if (!payload || typeof payload !== "object") return "";
  const root = payload as Record<string, unknown>;

  // OpenAI compatible-mode response: choices[0].message.content
  const choices = Array.isArray(root.choices) ? root.choices : null;
  const first = choices?.[0];
  if (first && typeof first === "object") {
    const message = (first as Record<string, unknown>).message;
    if (message && typeof message === "object") {
      const content = (message as Record<string, unknown>).content;
      if (typeof content === "string") return content.trim();
      if (Array.isArray(content)) {
        return content
          .map((item) => {
            if (typeof item === "string") return item;
            if (item && typeof item === "object" && typeof (item as Record<string, unknown>).text === "string") {
              return String((item as Record<string, unknown>).text);
            }
            return "";
          })
          .join(" ")
          .trim();
      }
    }
  }

  // DashScope native response fallback: output.choices[0].message.content
  const output = root.output;
  if (output && typeof output === "object") {
    return extractTranscriptText(output);
  }
  return "";
}

export interface DashScopeAsrOptions {
  apiKey: string;
  model?: string;
  baseUrl?: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

export function createDashScopeAsrProvider(options: DashScopeAsrOptions): ShadowingAsrProvider {
  const apiKey = options.apiKey.trim();
  const model = options.model?.trim() || "qwen3-asr-flash";
  const baseUrl = (options.baseUrl?.trim() || "https://dashscope.aliyuncs.com/compatible-mode/v1").replace(/\/+$/, "");
  const timeoutMs = options.timeoutMs ?? 25_000;
  const fetchImpl = options.fetchImpl ?? fetch;

  return {
    configured: apiKey.length > 0,
    provider: "dashscope",
    model,
    async transcribe(input: TranscribeAudioInput): Promise<TranscribeAudioResult> {
      if (!apiKey) {
        throw new HttpError(503, "ASR_NOT_CONFIGURED", "语音识别服务暂未配置，请先在服务端配置阿里云百炼密钥");
      }
      const normalized = normalizeAudioMime(input.mimeType);
      if (!normalized) {
        throw new HttpError(400, "INVALID_AUDIO_FORMAT", "不支持的录音格式，请使用 WebM、OGG、MP4、MP3 或 WAV");
      }

      const dataUri = `data:${normalized.mimeType};base64,${input.audio.toString("base64")}`;
      const endpoint = `${baseUrl}/chat/completions`;
      const body = {
        model,
        stream: false,
        messages: [
          {
            role: "user",
            content: [
              {
                type: "input_audio",
                input_audio: {
                  data: dataUri,
                  format: normalized.format,
                },
              },
            ],
          },
        ],
        asr_options: {
          language: input.language || "en",
          enable_itn: false,
        },
      };

      let response: Response;
      try {
        response = await fetchImpl(endpoint, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${apiKey}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(timeoutMs),
        });
      } catch (err) {
        const isAbort = err instanceof Error && (err.name === "TimeoutError" || err.name === "AbortError");
        throw new HttpError(
          isAbort ? 504 : 502,
          isAbort ? "ASR_TIMEOUT" : "ASR_NETWORK_ERROR",
          isAbort ? "语音识别超时，请稍后重试" : "语音识别服务暂时不可用，请稍后重试",
        );
      }

      if (!response.ok) {
        if (response.status === 429) {
          throw new HttpError(429, "ASR_UPSTREAM_RATE_LIMITED", "语音识别请求过多，请稍后再试");
        }
        throw new HttpError(502, "ASR_UPSTREAM_ERROR", "语音识别服务返回异常，请稍后重试");
      }

      let payload: unknown;
      try {
        payload = await response.json();
      } catch {
        throw new HttpError(502, "ASR_INVALID_RESPONSE", "语音识别响应解析失败");
      }

      const text = extractTranscriptText(payload);
      return {
        text,
        provider: "dashscope",
        model,
      };
    },
  };
}
