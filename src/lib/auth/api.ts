import { sanitizeLearningSnapshot, type LearningSnapshot } from "../sync/snapshot";
import {
  ApiError,
  type ApiErrorPayload,
  type AuthMeResponse,
  type DailyCheckInResponse,
  type PointsOverviewResponse,
  type SendSmsResponse,
  type SnapshotResponse,
  type SubmitFeedbackPayload,
  type SubmitFeedbackResponse,
  type UserProfile,
  type VerifySmsResponse,
} from "./types";

const CSRF_HEADER = "X-Dicta-Requested-With";
const EXPECTED_USER_HEADER = "X-Dicta-Expected-User";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

async function sendApiRequest<T>(
  url: string,
  options: {
    method?: "GET" | "POST" | "PATCH" | "PUT";
    headers?: Record<string, string>;
    body?: BodyInit;
    expectedUserId?: string;
    signal?: AbortSignal;
  } = {},
): Promise<T> {
  const method = options.method ?? "GET";
  const headers: Record<string, string> = { ...options.headers };
  if (method !== "GET") {
    headers[CSRF_HEADER] = "1";
  }
  if (options.expectedUserId) {
    headers[EXPECTED_USER_HEADER] = options.expectedUserId;
  }

  let response: Response;
  try {
    response = await fetch(url, {
      method,
      headers,
      credentials: "same-origin",
      body: options.body,
      signal: options.signal,
    });
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") {
      throw error;
    }
    throw new ApiError(0, { code: "NETWORK_ERROR", message: "网络连接不可用，请检查网络后重试" });
  }

  let data: unknown = null;
  try {
    data = await response.json();
  } catch {
    data = null;
  }

  if (!response.ok) {
    const rawErr = isRecord(data) && isRecord(data.error) ? data.error : null;
    const payload: ApiErrorPayload = {
      code: typeof rawErr?.code === "string" ? rawErr.code : "REQUEST_FAILED",
      message: typeof rawErr?.message === "string" ? rawErr.message : "请求失败，请稍后重试",
      retryAfterSeconds: typeof rawErr?.retryAfterSeconds === "number" ? rawErr.retryAfterSeconds : undefined,
      remainingAttempts: typeof rawErr?.remainingAttempts === "number" ? rawErr.remainingAttempts : undefined,
    };

    let conflictData: { revision: number; snapshot: LearningSnapshot } | undefined;
    if (
      response.status === 409 &&
      payload.code === "SYNC_REVISION_CONFLICT" &&
      isRecord(data) &&
      typeof data.revision === "number"
    ) {
      const parsed = sanitizeLearningSnapshot(data.snapshot);
      if (parsed) {
        conflictData = { revision: data.revision, snapshot: parsed };
      }
    }
    throw new ApiError(response.status, payload, conflictData);
  }

  return data as T;
}

export function requestJson<T>(
  url: string,
  options: {
    method?: "GET" | "POST" | "PATCH" | "PUT";
    body?: unknown;
    expectedUserId?: string;
    signal?: AbortSignal;
  } = {},
): Promise<T> {
  const method = options.method ?? "GET";
  return sendApiRequest<T>(url, {
    method,
    headers: method === "GET" ? undefined : { "Content-Type": "application/json" },
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
    expectedUserId: options.expectedUserId,
    signal: options.signal,
  });
}

export function fetchMe(signal?: AbortSignal): Promise<AuthMeResponse> {
  return requestJson<AuthMeResponse>("/api/auth/me", { method: "GET", signal });
}

export function sendSmsCode(phone: string, signal?: AbortSignal): Promise<SendSmsResponse> {
  return requestJson<SendSmsResponse>("/api/auth/sms/send", {
    method: "POST",
    body: { phone },
    signal,
  });
}

export function verifySmsLogin(
  input: {
    phone: string;
    code: string;
    agreedLegal: boolean;
    termsVersion: string;
    privacyVersion: string;
  },
  signal?: AbortSignal,
): Promise<VerifySmsResponse> {
  return requestJson<VerifySmsResponse>("/api/auth/sms/verify", {
    method: "POST",
    body: input,
    signal,
  });
}

export function logoutSession(expectedUserId?: string, signal?: AbortSignal): Promise<{ ok: boolean }> {
  return requestJson<{ ok: boolean }>("/api/auth/logout", {
    method: "POST",
    body: {},
    expectedUserId,
    signal,
  });
}

export function logoutAllSessions(
  scope: "others" | "all" = "others",
  expectedUserId?: string,
  signal?: AbortSignal,
): Promise<{ ok: boolean; revokedCount: number }> {
  return requestJson<{ ok: boolean; revokedCount: number }>("/api/auth/logout-all", {
    method: "POST",
    body: { scope },
    expectedUserId,
    signal,
  });
}

export function updateAccountProfile(
  patch: { nickname?: string; avatarId?: string },
  expectedUserId?: string,
  signal?: AbortSignal,
): Promise<{ user: UserProfile }> {
  return requestJson<{ user: UserProfile }>("/api/account/profile", {
    method: "PATCH",
    body: patch,
    expectedUserId,
    signal,
  });
}

export function uploadAccountAvatar(
  blob: Blob,
  expectedUserId?: string,
  signal?: AbortSignal,
): Promise<{ user: UserProfile }> {
  return sendApiRequest<{ user: UserProfile }>("/api/account/avatar", {
    method: "POST",
    headers: { "Content-Type": blob.type || "image/webp" },
    body: blob,
    expectedUserId,
    signal,
  });
}

export function fetchCloudSnapshot(expectedUserId?: string, signal?: AbortSignal): Promise<SnapshotResponse> {
  return requestJson<SnapshotResponse>("/api/learning/snapshot", {
    method: "GET",
    expectedUserId,
    signal,
  });
}

export function pushCloudSnapshot(
  baseRevision: number,
  snapshot: LearningSnapshot,
  expectedUserId?: string,
  signal?: AbortSignal,
): Promise<SnapshotResponse> {
  return requestJson<SnapshotResponse>("/api/learning/sync", {
    method: "PUT",
    body: { baseRevision, snapshot },
    expectedUserId,
    signal,
  });
}

export function requestDailyCheckIn(method: "GET" | "POST", expectedUserId: string, signal: AbortSignal) {
  return requestJson<DailyCheckInResponse>(
    "/api/account/check-in", { method, expectedUserId, signal },
  );
}

export function fetchPointsOverview(
  options: { cursor?: number; limit?: number } = {},
  expectedUserId?: string,
  signal?: AbortSignal,
): Promise<PointsOverviewResponse> {
  const params = new URLSearchParams();
  if (options.cursor !== undefined) params.set("cursor", String(options.cursor));
  if (options.limit !== undefined) params.set("limit", String(options.limit));
  const query = params.toString();
  return requestJson<PointsOverviewResponse>(
    query ? `/api/account/points?${query}` : "/api/account/points",
    { method: "GET", expectedUserId, signal },
  );
}

export function submitFeedback(
  payload: SubmitFeedbackPayload,
  expectedUserId?: string,
  signal?: AbortSignal,
): Promise<SubmitFeedbackResponse> {
  return requestJson<SubmitFeedbackResponse>("/api/feedback", {
    method: "POST",
    body: payload,
    expectedUserId,
    signal,
  });
}
