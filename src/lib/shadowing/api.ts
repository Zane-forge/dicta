import { ApiError, type ApiErrorPayload } from "../auth/types";
import type { ShadowingEvaluation } from "./types";

const CSRF_HEADER = "X-Dicta-Requested-With";
const EXPECTED_USER_HEADER = "X-Dicta-Expected-User";

export interface ShadowingStatusResponse {
  asrConfigured: boolean;
  provider: string;
  model: string;
  maxAudioBytes: number;
  maxDurationSec: number;
  limits: {
    perMinute: number;
    perDay: number;
  };
}

export interface ShadowingAudioEvaluationResponse extends ShadowingEvaluation {
  provider: string;
  model: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseErrorPayload(data: unknown, fallback: string): ApiErrorPayload {
  if (isRecord(data) && isRecord(data.error)) {
    const code = typeof data.error.code === "string" ? data.error.code : "API_ERROR";
    const message = typeof data.error.message === "string" ? data.error.message : fallback;
    return { code, message };
  }
  return { code: "API_ERROR", message: fallback };
}

async function requestJson<T>(
  url: string,
  options: {
    method?: "GET" | "POST";
    body?: Record<string, unknown>;
    expectedUserId?: string;
    signal?: AbortSignal;
  } = {},
): Promise<T> {
  const method = options.method ?? "GET";
  const headers: Record<string, string> = {};
  if (method !== "GET") {
    headers[CSRF_HEADER] = "1";
    headers["Content-Type"] = "application/json";
  }
  if (options.expectedUserId) {
    headers[EXPECTED_USER_HEADER] = options.expectedUserId;
  }

  let res: Response;
  try {
    res = await fetch(url, {
      method,
      headers,
      credentials: "same-origin",
      body: options.body ? JSON.stringify(options.body) : undefined,
      signal: options.signal,
    });
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") throw err;
    throw new ApiError(0, { code: "NETWORK_ERROR", message: "网络连接不可用，请检查网络后重试" });
  }

  let data: unknown = null;
  try {
    data = await res.json();
  } catch {
    data = null;
  }

  if (!res.ok) {
    throw new ApiError(res.status, parseErrorPayload(data, `请求失败（${res.status}）`));
  }
  return data as T;
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const result = typeof reader.result === "string" ? reader.result : "";
      const comma = result.indexOf(",");
      resolve(comma >= 0 ? result.slice(comma + 1) : result);
    };
    reader.onerror = () => reject(new Error("读取录音失败"));
    reader.readAsDataURL(blob);
  });
}

export function fetchShadowingStatus(signal?: AbortSignal): Promise<ShadowingStatusResponse> {
  return requestJson<ShadowingStatusResponse>("/api/shadowing/status", { method: "GET", signal });
}

export async function evaluateShadowingAudio(params: {
  expectedText: string;
  audioBlob: Blob;
  durationSec?: number;
  expectedUserId?: string;
  signal?: AbortSignal;
}): Promise<ShadowingAudioEvaluationResponse> {
  const audioBase64 = await blobToBase64(params.audioBlob);
  return requestJson<ShadowingAudioEvaluationResponse>("/api/shadowing/evaluate", {
    method: "POST",
    expectedUserId: params.expectedUserId,
    signal: params.signal,
    body: {
      expectedText: params.expectedText,
      audioBase64,
      mimeType: params.audioBlob.type || "audio/webm",
      ...(params.durationSec && params.durationSec > 0
        ? { durationSec: Number(params.durationSec.toFixed(2)) }
        : {}),
    },
  });
}

export function evaluateShadowingText(params: {
  expectedText: string;
  recognizedText: string;
  expectedUserId?: string;
  signal?: AbortSignal;
}): Promise<ShadowingEvaluation> {
  return requestJson<ShadowingEvaluation>("/api/shadowing/evaluate-text", {
    method: "POST",
    expectedUserId: params.expectedUserId,
    signal: params.signal,
    body: {
      expectedText: params.expectedText,
      recognizedText: params.recognizedText,
    },
  });
}
