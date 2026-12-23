import { ApiError } from "../auth/types";
import { buildCetPaperSetKey, evaluateRedeemEligibility } from "./access";
import { computeWeekUpgradeQuote, createUnconfiguredMembershipState, MEMBERSHIP_PLANS } from "./plans";
import type {
  CreateOrderInput, DevPaymentOutcome, DevSimScenarioId, MembershipOrder,
  MembershipPlanId, MembershipState, OrderStatus, RedeemTrialResult,
} from "./types";

const STORAGE_KEY = "dicta-membership-dev-sim-v1";
const DAY_MS = 86_400_000;
const scenarios: readonly DevSimScenarioId[] = [
  "off", "free_default", "free_shadowing_at_29", "free_shadowing_exhausted", "free_cet_trial_used",
  "free_points_insufficient", "free_already_redeemed", "member_week_upgradeable", "member_quarter_active",
  "member_quota_exhausted", "load_error",
];
const outcomeStatus = {
  success: "paid", cancel: "cancelled", fail: "failed", timeout: "expired", unknown_then_paid: "unknown",
} satisfies Record<DevPaymentOutcome, OrderStatus>;

interface SimSession {
  scenario: Exclude<DevSimScenarioId, "off">;
  outcome: DevPaymentOutcome;
  membership: MembershipState;
  pointsBalance: number;
  orders: { key: string; order: MembershipOrder }[];
  redemption: { key: string; result: RedeemTrialResult } | null;
}

// Keep a private copy when sessionStorage is absent or access to it is denied.
let memory: SimSession | null | undefined;

export function isDevSimSupported(): boolean {
  return import.meta.env.DEV || import.meta.env.MODE === "test";
}

function readSession(): SimSession | null {
  if (memory !== undefined) return memory;
  try {
    const raw = sessionStorage.getItem(STORAGE_KEY);
    const saved: SimSession | null = raw ? JSON.parse(raw) : null;
    if (saved && scenarios.includes(saved.scenario) && saved.membership?.isSimulated
        && Object.hasOwn(outcomeStatus, saved.outcome) && Array.isArray(saved.orders)) {
      memory = saved;
      return saved;
    }
  } catch {
    // A new session can still be selected from the URL.
  }
  memory = null;
  return null;
}

function save(session: SimSession | null): void {
  memory = session;
  try {
    if (session) sessionStorage.setItem(STORAGE_KEY, JSON.stringify(session));
    else sessionStorage.removeItem(STORAGE_KEY);
  } catch {
    // The in-memory session remains usable.
  }
}

function nextMonth(now: Date): string {
  return new Date(now.getFullYear(), now.getMonth() + 1, 1).toISOString();
}

function activatePlan(state: MembershipState, planId: MembershipPlanId, start: string, used: number): void {
  const plan = MEMBERSHIP_PLANS[planId];
  const startMs = Date.parse(start);
  state.status = "active";
  state.planId = planId;
  state.startedAt = start;
  state.expiresAt = new Date(startMs + plan.durationDays * DAY_MS).toISOString();
  state.canUpgradeWeekToMonth = planId === "week";
  state.quotas.shadowingUsed = used;
  state.quotas.shadowingLimit = plan.quotas.shadowingScore;
  state.quotas.shadowingResetAt = plan.resetMode === "monthly"
    ? new Date(startMs + MEMBERSHIP_PLANS.month.durationDays * DAY_MS).toISOString()
    : state.expiresAt;
}

function preset(scenario: SimSession["scenario"]): SimSession {
  const now = new Date();
  const membership = createUnconfiguredMembershipState();
  membership.status = "free";
  membership.isSimulated = true;
  membership.availableChannels = ["wechat", "alipay"];
  const { quotas, redeem } = membership;
  quotas.shadowingResetAt = nextMonth(now);
  switch (scenario) {
    case "free_shadowing_at_29":
      quotas.shadowingUsed = quotas.shadowingLimit - 1;
      break;
    case "free_shadowing_exhausted":
      quotas.shadowingUsed = quotas.shadowingLimit;
      break;
    case "free_cet_trial_used":
      quotas.cetTrialPaperSetKeys = [buildCetPaperSetKey("cet4y202406", 1)];
      break;
    case "free_already_redeemed":
      redeem.redeemedThisMonth = true;
      redeem.nextEligibleAt = nextMonth(now);
      break;
    case "member_week_upgradeable":
      activatePlan(membership, "week", new Date(now.getTime() - DAY_MS).toISOString(), 12);
      break;
    case "member_quarter_active":
    case "member_quota_exhausted":
      activatePlan(membership, "quarter", now.toISOString(), 0);
      if (scenario === "member_quota_exhausted") quotas.shadowingUsed = quotas.shadowingLimit;
      break;
  }
  return {
    scenario, membership, pointsBalance: redeem.costPoints + (scenario === "free_points_insufficient" ? -1 : 60),
    outcome: "success", orders: [], redemption: null,
  };
}

function currentSession(): SimSession | null {
  if (!isDevSimSupported()) return null;
  const previous = readSession();
  if (typeof window === "undefined") return previous;
  const search = new URLSearchParams(window.location.search);
  const hash = window.location.hash;
  const hashParams = new URLSearchParams(hash.includes("?") ? hash.slice(hash.indexOf("?") + 1) : "");
  const scenarioParam = search.get("memberSim") ?? hashParams.get("memberSim");
  const scenario = scenarios.find(id => id === scenarioParam);
  if (scenario === "off") {
    if (previous) save(null);
    return null;
  }
  const session = scenario && scenario !== previous?.scenario ? preset(scenario) : previous;
  if (!session) return null;
  const outcome = search.get("payOutcome") ?? hashParams.get("payOutcome");
  const changedOutcome = outcome !== null && Object.hasOwn(outcomeStatus, outcome) && session.outcome !== outcome;
  if (changedOutcome) session.outcome = outcome as DevPaymentOutcome;
  if (session !== previous || changedOutcome) save(session);
  return session;
}

export function getActiveDevScenario(): DevSimScenarioId {
  return currentSession()?.scenario ?? "off";
}

export function getDevPointsBalance(): number | null {
  return currentSession()?.pointsBalance ?? null;
}

export function simFetchMembershipState(): MembershipState | null {
  const session = currentSession();
  if (session?.scenario === "load_error") {
    throw new ApiError(503, { code: "MEMBERSHIP_UNAVAILABLE", message: "会员服务暂时不可用，请稍后重试" });
  }
  return session ? structuredClone(session.membership) : null;
}

function confirmOrder(session: SimSession, order: MembershipOrder): void {
  const state = session.membership;
  if (order.orderKind === "week_upgrade") {
    const quote = computeWeekUpgradeQuote(state);
    if (!quote.eligible || !quote.effectiveFrom) {
      throw new ApiError(409, { code: "UPGRADE_INELIGIBLE", message: "当前周卡无法升级" });
    }
    activatePlan(state, "month", quote.effectiveFrom, state.quotas.shadowingUsed);
  } else {
    activatePlan(state, order.planId, new Date().toISOString(), 0);
  }
  order.status = "paid";
}

export function simCreateOrder(input: CreateOrderInput): MembershipOrder | null {
  const session = currentSession();
  if (!session) return null;
  const existing = session.orders.find(entry => entry.key === input.idempotencyKey);
  if (existing) return structuredClone(existing.order);

  const plan = MEMBERSHIP_PLANS[input.planId];
  const upgrade = input.orderKind === "week_upgrade" ? computeWeekUpgradeQuote(session.membership) : null;
  if (upgrade && (!upgrade.eligible || input.planId !== upgrade.targetPlanId)) {
    throw new ApiError(409, { code: "UPGRADE_INELIGIBLE", message: "当前周卡无法升级" });
  }
  const status = outcomeStatus[session.outcome];
  const order: MembershipOrder = {
    orderId: `sim-${crypto.randomUUID()}`, planId: input.planId, orderKind: input.orderKind,
    amountCents: upgrade?.diffPriceCents ?? plan.priceCents, durationDays: plan.durationDays,
    channel: input.channel, status, createdAt: new Date().toISOString(), expiresAt: null, isSimulated: true,
    ...(status === "failed" && { failureMessage: "模拟支付失败" }),
  };
  if (status === "paid") confirmOrder(session, order);
  session.orders.push({ key: input.idempotencyKey, order });
  save(session);
  return structuredClone(order);
}

export function simQueryOrder(orderId: string): MembershipOrder | null {
  const session = currentSession();
  if (!session) return null;
  const order = session.orders.find(entry => entry.order.orderId === orderId)?.order;
  if (!order) throw new ApiError(404, { code: "ORDER_NOT_FOUND", message: "订单不存在" });
  if (order.status === "unknown") {
    confirmOrder(session, order);
    save(session);
  }
  return structuredClone(order);
}

export function simRedeemTrial(idempotencyKey: string): RedeemTrialResult | null {
  const session = currentSession();
  if (!session) return null;
  if (session.redemption?.key === idempotencyKey) return structuredClone(session.redemption.result);
  const state = session.membership;
  const decision = evaluateRedeemEligibility(state, session.pointsBalance);
  if (!decision.eligible) {
    throw new ApiError(409, { code: decision.reason, message: "当前无法兑换会员体验" });
  }
  const now = new Date();
  state.status = "active";
  state.planId = null;
  state.startedAt = now.toISOString();
  state.expiresAt = new Date(now.getTime() + state.redeem.trialDays * DAY_MS).toISOString();
  state.redeem.redeemedThisMonth = true;
  state.redeem.nextEligibleAt = nextMonth(now);
  session.pointsBalance = decision.remainingPoints;
  const result: RedeemTrialResult = {
    redeemed: true, pointsSpent: state.redeem.costPoints, pointsBalanceAfter: session.pointsBalance,
    membership: structuredClone(state), isSimulated: true,
  };
  session.redemption = { key: idempotencyKey, result };
  save(session);
  return structuredClone(result);
}

export function simRecordShadowingUse(): MembershipState | null {
  const session = currentSession();
  if (!session) return null;
  session.membership.quotas.shadowingUsed += 1;
  save(session);
  return structuredClone(session.membership);
}

export function simRecordCetTrialPaperSet(paperSetKey: string): MembershipState | null {
  const session = currentSession();
  if (!session) return null;
  const keys = session.membership.quotas.cetTrialPaperSetKeys;
  if (!keys.includes(paperSetKey)) {
    session.membership.quotas.cetTrialPaperSetKeys = [...keys, paperSetKey];
    save(session);
  }
  return structuredClone(session.membership);
}
