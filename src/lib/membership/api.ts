import { ApiError } from "../auth/types";
import {
  getActiveDevScenario, isDevSimSupported, simCreateOrder, simFetchMembershipState, simQueryOrder, simRedeemTrial,
} from "./devSimulator";
import { createUnconfiguredMembershipState } from "./plans";
import type { CreateOrderInput, MembershipOrder, MembershipState, RedeemTrialResult } from "./types";

interface RequestOptions {
  expectedUserId?: string;
  signal?: AbortSignal;
}

function useSimulator(): boolean {
  return isDevSimSupported() && getActiveDevScenario() !== "off";
}

async function request<T>(path: string, options: RequestOptions, body?: Record<string, string>): Promise<T> {
  const headers: Record<string, string> = {};
  if (options.expectedUserId) headers["X-Dicta-Expected-User"] = options.expectedUserId;
  if (body) {
    headers["X-Dicta-Requested-With"] = "1";
    headers["Content-Type"] = "application/json";
  }

  let response: Response;
  try {
    response = await fetch(`/api/membership/${path}`, {
      method: body ? "POST" : "GET", headers, credentials: "same-origin", signal: options.signal,
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch (error) {
    if (options.signal?.aborted || (error instanceof Error && error.name === "AbortError")) throw error;
    throw new ApiError(0, { code: "NETWORK_ERROR", message: "网络连接不可用，请检查网络后重试" });
  }

  if (!response.ok) {
    const data: unknown = await response.json().catch(() => null);
    const error = data && typeof data === "object" && "error" in data ? data.error : null;
    const payload = error && typeof error === "object" ? error : {};
    throw new ApiError(response.status, {
      code: "code" in payload && typeof payload.code === "string" ? payload.code : "API_ERROR",
      message: "message" in payload && typeof payload.message === "string" ? payload.message : `请求失败（${response.status}）`,
    });
  }
  return await response.json() as T;
}

export async function fetchMembershipState(options: RequestOptions = {}): Promise<MembershipState> {
  if (useSimulator()) return simFetchMembershipState()!;
  try {
    return await request<MembershipState>("state", options);
  } catch (error) {
    if (error instanceof ApiError && (error.status === 404 || error.status === 501)) {
      return createUnconfiguredMembershipState();
    }
    throw error;
  }
}

export async function createMembershipOrder(input: CreateOrderInput & RequestOptions): Promise<MembershipOrder> {
  if (useSimulator()) return simCreateOrder(input)!;
  const { planId, channel, orderKind, idempotencyKey } = input;
  return request("orders", input, { planId, channel, orderKind, idempotencyKey });
}

export async function queryMembershipOrder(orderId: string, options: RequestOptions = {}): Promise<MembershipOrder> {
  if (useSimulator()) return simQueryOrder(orderId)!;
  return request(`orders/${encodeURIComponent(orderId)}`, options);
}

export async function redeemTrial(input: { idempotencyKey: string } & RequestOptions): Promise<RedeemTrialResult> {
  if (useSimulator()) return simRedeemTrial(input.idempotencyKey)!;
  return request("redeem-trial", input, { idempotencyKey: input.idempotencyKey });
}
