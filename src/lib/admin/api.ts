import { ApiError, type ApiErrorPayload, type FeedbackCategory } from "../auth/types";

export type AdminFeedbackStatus = "pending" | "adopted" | "dismissed";
export type AdminFeedbackStatusFilter = "all" | AdminFeedbackStatus;
export type AdminFeedbackCategoryFilter = "all" | FeedbackCategory;

export interface AdminFeedbackSummary {
  total: number;
  pending: number;
  adopted: number;
  dismissed: number;
  today: number;
}

export interface AdminFeedbackUser {
  id: string;
  nickname: string;
  phoneMasked: string;
}

export interface AdminFeedbackItem {
  id: string;
  category: FeedbackCategory;
  content: string;
  status: AdminFeedbackStatus;
  hasImage: boolean;
  user: AdminFeedbackUser | null;
  pagePath: string | null;
  exam: string | null;
  visualMode: string | null;
  appearance: string | null;
  pointsAwarded: number;
  reviewedAt: string | null;
  createdAt: string;
}

export interface AdminFeedbackListResponse {
  summary: AdminFeedbackSummary;
  items: AdminFeedbackItem[];
  nextCursor: string | null;
  adoptBonusPoints: number;
}

export interface AdoptFeedbackResponse {
  id: string;
  status: "adopted";
  userId: string | null;
  pointsAwarded: number;
  newlyGranted: number;
  balance: number | null;
}

export interface DismissFeedbackResponse {
  id: string;
  status: "dismissed";
  reviewedAt: string;
}

export interface AdminDailyCostModelItem {
  key: string;
  model: string;
  official: boolean;
  calls: number;
  inputTokens: number;
  cacheHitTokens: number;
  cacheMissTokens: number;
  outputTokens: number;
  offPeakCny: number | null;
  peakCny: number | null;
}

export interface AdminDailyCostDayItem {
  day: string;
  completedSlots: number;
  approvedSlots: number;
  calls: number;
  inputTokens: number;
  cacheHitTokens: number;
  cacheMissTokens: number;
  outputTokens: number;
  cacheHitRate: number;
  offPeakCny: number | null;
  peakCny: number | null;
  pricedOffPeakCny: number;
  pricedPeakCny: number;
  hasUnpriced: boolean;
  skippedLines: number;
  models: AdminDailyCostModelItem[];
}

export interface AdminDailyCostResponse {
  totals: {
    days: number;
    calls: number;
    inputTokens: number;
    cacheHitTokens: number;
    cacheMissTokens: number;
    outputTokens: number;
    cacheHitRate: number;
    offPeakCny: number | null;
    peakCny: number | null;
    pricedOffPeakCny: number;
    pricedPeakCny: number;
    hasUnpriced: boolean;
    skippedLines: number;
  };
  days: AdminDailyCostDayItem[];
}

export interface AdminDailyApprovalMeta {
  approvedAt: string;
  approvedBy: "human" | "deepseek";
  operator?: string;
}

export interface AdminDailyAiReviewItem {
  exam: "cet4" | "cet6" | "ielts";
  topic: "campus" | "tech" | "culture" | "nature";
  title: string;
  verdict: "pass" | "warn" | "fail";
  issues: string[];
  note: string;
}

export interface AdminDailyAiReviewReport {
  day: string;
  reviewedAt: string;
  model: string;
  overallVerdict: "pass" | "fail";
  autoApproved: boolean;
  summary: string;
  items: AdminDailyAiReviewItem[];
}

export interface AdminDailyEditionSummary {
  day: string;
  completedSlots: number;
  expectedSlots: number;
  approved: boolean;
  approval: AdminDailyApprovalMeta | null;
  aiReview: {
    reviewedAt: string;
    overallVerdict: "pass" | "fail";
    autoApproved: boolean;
    failCount: number;
    warnCount: number;
    summary: string;
  } | null;
  notifiedAt: string | null;
}

export interface AdminDailyMaterialDetail {
  day: string;
  exam: "cet4" | "cet6" | "ielts";
  topic: "campus" | "tech" | "culture" | "nature";
  title: string;
  summary: string;
  difficulty: string;
  durationSec: number;
  status: string;
  audioUrl: string;
  sentences: Array<{ index: number; text: string; start: number; end: number }>;
  questions: Array<{
    stem: string;
    options: string[];
    answer: number;
    evidenceIndex: number;
    phrase: string;
    explanation: string;
  }>;
}

export interface AdminDailyEditionDetail {
  day: string;
  completedSlots: number;
  expectedSlots: number;
  approved: boolean;
  approval: AdminDailyApprovalMeta | null;
  aiReview: AdminDailyAiReviewReport | null;
  notifiedAt: string | null;
  items: AdminDailyMaterialDetail[];
}

export interface ApproveDailyEditionResponse {
  day: string;
  approved: true;
  alreadyApproved: boolean;
  approvedCount: number;
  approval: AdminDailyApprovalMeta;
}

const ADMIN_TOKEN_STORAGE_KEY = "dicta_admin_token";
const CSRF_HEADER = "X-Dicta-Requested-With";

export function readStoredAdminToken(): string {
  try {
    return window.sessionStorage.getItem(ADMIN_TOKEN_STORAGE_KEY) ?? "";
  } catch {
    return "";
  }
}

export function writeStoredAdminToken(token: string): void {
  try {
    if (token) {
      window.sessionStorage.setItem(ADMIN_TOKEN_STORAGE_KEY, token);
    } else {
      window.sessionStorage.removeItem(ADMIN_TOKEN_STORAGE_KEY);
    }
  } catch {
    // 忽略隐私模式或存储受限
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

async function parseErrorResponse(response: Response): Promise<ApiError> {
  let data: unknown = null;
  try {
    data = await response.json();
  } catch {
    data = null;
  }
  const rawErr = isRecord(data) && isRecord(data.error) ? data.error : null;
  const payload: ApiErrorPayload = {
    code: typeof rawErr?.code === "string" ? rawErr.code : "REQUEST_FAILED",
    message: typeof rawErr?.message === "string" ? rawErr.message : "请求失败，请稍后重试",
  };
  return new ApiError(response.status, payload);
}

async function requestAdminJson<T>(
  url: string,
  token: string,
  options: { method?: "GET" | "POST"; body?: unknown; signal?: AbortSignal } = {},
): Promise<T> {
  const method = options.method ?? "GET";
  const headers: Record<string, string> = {
    Authorization: `Bearer ${token}`,
  };
  if (method !== "GET") {
    headers[CSRF_HEADER] = "1";
    headers["Content-Type"] = "application/json";
  }

  let response: Response;
  try {
    response = await fetch(url, {
      method,
      headers,
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
      signal: options.signal,
    });
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") {
      throw error;
    }
    throw new ApiError(0, { code: "NETWORK_ERROR", message: "网络连接不可用，请检查网络后重试" });
  }

  if (!response.ok) {
    throw await parseErrorResponse(response);
  }

  return (await response.json()) as T;
}

export function fetchAdminFeedback(
  token: string,
  params: {
    status?: AdminFeedbackStatusFilter;
    category?: AdminFeedbackCategoryFilter;
    limit?: number;
    cursor?: string | null;
  } = {},
  signal?: AbortSignal,
): Promise<AdminFeedbackListResponse> {
  const search = new URLSearchParams();
  if (params.status && params.status !== "all") search.set("status", params.status);
  if (params.category && params.category !== "all") search.set("category", params.category);
  if (params.limit) search.set("limit", String(params.limit));
  if (params.cursor) search.set("cursor", params.cursor);
  const qs = search.toString();
  return requestAdminJson<AdminFeedbackListResponse>(
    qs ? `/api/admin/feedback?${qs}` : "/api/admin/feedback",
    token,
    { method: "GET", signal },
  );
}

export async function fetchAdminFeedbackImage(
  token: string,
  feedbackId: string,
  signal?: AbortSignal,
): Promise<Blob> {
  let response: Response;
  try {
    response = await fetch(`/api/admin/feedback/${encodeURIComponent(feedbackId)}/image`, {
      method: "GET",
      headers: { Authorization: `Bearer ${token}` },
      signal,
    });
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") {
      throw error;
    }
    throw new ApiError(0, { code: "NETWORK_ERROR", message: "网络连接不可用，无法加载截图" });
  }

  if (!response.ok) {
    throw await parseErrorResponse(response);
  }
  return await response.blob();
}

export function adoptAdminFeedback(token: string, feedbackId: string): Promise<AdoptFeedbackResponse> {
  return requestAdminJson<AdoptFeedbackResponse>("/api/admin/feedback/adopt", token, {
    method: "POST",
    body: { feedbackId },
  });
}

export function dismissAdminFeedback(token: string, feedbackId: string): Promise<DismissFeedbackResponse> {
  return requestAdminJson<DismissFeedbackResponse>("/api/admin/feedback/dismiss", token, {
    method: "POST",
    body: { feedbackId },
  });
}

export function fetchAdminDailyCost(
  token: string,
  days: number = 30,
  signal?: AbortSignal,
): Promise<AdminDailyCostResponse> {
  return requestAdminJson<AdminDailyCostResponse>(
    `/api/admin/daily-cost?days=${encodeURIComponent(String(days))}`,
    token,
    { method: "GET", signal },
  );
}

export function fetchAdminDailyEditions(
  token: string,
  limit: number = 14,
  signal?: AbortSignal,
): Promise<{ editions: AdminDailyEditionSummary[] }> {
  return requestAdminJson<{ editions: AdminDailyEditionSummary[] }>(
    `/api/admin/daily/editions?limit=${encodeURIComponent(String(limit))}`,
    token,
    { method: "GET", signal },
  );
}

export function fetchAdminDailyEditionDetail(
  token: string,
  day: string,
  signal?: AbortSignal,
): Promise<AdminDailyEditionDetail> {
  return requestAdminJson<AdminDailyEditionDetail>(
    `/api/admin/daily/${encodeURIComponent(day)}`,
    token,
    { method: "GET", signal },
  );
}

export function approveAdminDailyEdition(
  token: string,
  day: string,
): Promise<ApproveDailyEditionResponse> {
  return requestAdminJson<ApproveDailyEditionResponse>(
    `/api/admin/daily/${encodeURIComponent(day)}/approve`,
    token,
    { method: "POST", body: { approvedBy: "human" } },
  );
}
