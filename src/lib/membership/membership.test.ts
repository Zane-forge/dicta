import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "../auth/types";
import {
  buildCetPaperSetKey, computePlanPricing, computeWeekUpgradeQuote, createMembershipOrder,
  createUnconfiguredMembershipState, DEFAULT_RECOMMENDED_PLAN_ID, evaluateCetReviewAccess,
  evaluateRedeemEligibility, evaluateShadowingAccess, fetchMembershipState, formatCentsYuan,
  getActiveDevScenario, getDevPointsBalance, getPlanUsageNotes, isDevSimSupported,
  MEMBERSHIP_PLAN_IDS, MEMBERSHIP_PLANS, queryMembershipOrder, redeemTrial,
  simCreateOrder, simFetchMembershipState, simQueryOrder, simRedeemTrial,
} from "./index";
import type { CreateOrderInput, DevPaymentOutcome, DevSimScenarioId, MembershipState } from "./types";

const now = new Date("2026-12-23T07:00:00.000Z");
const weekStart = "2026-12-20T07:00:00.000Z";
const weekEnd = "2026-12-27T07:00:00.000Z";

function state(overrides: Partial<MembershipState> = {}): MembershipState {
  return { ...createUnconfiguredMembershipState(), status: "free", serviceConfigured: true, ...overrides };
}

function selectScenario(id: DevSimScenarioId, outcome: DevPaymentOutcome = "success"): void {
  vi.stubGlobal("window", { location: { search: "", hash: `#/membership?memberSim=${id}&payOutcome=${outcome}` } });
}

const purchase: CreateOrderInput = {
  planId: "quarter", channel: "wechat", orderKind: "standard", idempotencyKey: "purchase-1",
};

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("价格与权益配置", () => {
  it.each([
    [0, "0"], [500, "5"], [1990, "19.9"], [480, "4.8"], [1950, "19.5"], [2165, "21.65"], [1, "0.01"],
  ] as const)("将 %i 分格式化为 %s 元", (cents, text) => {
    expect(formatCentsYuan(cents)).toBe(text);
  });

  it.each([
    ["week", 1990, "19.9", 7, 284, "2.84", null, null, null, null, 0, null],
    ["month", 2490, "24.9", 30, 83, "0.83", 71, 1, 2490, "24.9", 0, null],
    ["quarter", 6990, "69.9", 90, 78, "0.78", 73, 3, 2330, "23.3", 480, "4.8"],
    ["halfYear", 12990, "129.9", 180, 72, "0.72", 75, 6, 2165, "21.65", 1950, "19.5"],
  ] as const)("计算 %s 实付、日均、比周卡省百分比、月均与节省金额", (
    planId, priceCents, priceYuanText, durationDays, dailyEquivalentCents, dailyEquivalentText,
    savingsPercentVsWeek, monthsCount, monthlyEquivalentCents,
    monthlyEquivalentText, savingsVsMonthlyCents, savingsVsMonthlyText,
  ) => {
    expect(computePlanPricing(planId)).toEqual({
      planId, priceCents, priceYuanText, durationDays, dailyEquivalentCents, dailyEquivalentText,
      savingsPercentVsWeek, monthsCount, monthlyEquivalentCents,
      monthlyEquivalentText, savingsVsMonthlyCents, savingsVsMonthlyText,
    });
  });

  it.each(MEMBERSHIP_PLAN_IDS)("%s 使用同一份额度生成权益对照", id => {
    const plan = MEMBERSHIP_PLANS[id];
    const weekly = id === "week";
    expect(plan.resetMode).toBe(weekly ? "lifetime_pack" : "monthly");
    expect(Boolean(plan.recommended)).toBe(id === DEFAULT_RECOMMENDED_PLAN_ID);
    expect(plan.quotas).toEqual({
      aiFollowUp: weekly ? 75 : 300, importMaterial: weekly ? 8 : 30, mistakeDialogue: weekly ? 2 : 7,
      shadowingScore: weekly ? 125 : 500, importDailyMax: 3, retroCheckInCardsPerMonth: 2,
    });
    expect(plan.benefits.map(b => b.freeValue)).toEqual([
      "试用 1 套", "试用卷免费 2 次，之后 50 积分/次", "试用 1 篇", "注册试用 1 组", "每月 30 句",
    ]);
    expect(plan.benefits.map(b => b.paidValue)).toEqual(weekly
      ? ["全部开放", "共 75 次", "共 8 篇", "共 2 组", "共 125 句"]
      : ["全部开放", "每月 300 次", "每月 30 篇", "每月 7 组", "每月 500 句"]);
  });

  it("给出限额、升级、续费及雅思说明", () => {
    const notes = getPlanUsageNotes().join("\n");
    for (const phrase of ["每天最多导入 3 篇", "每月赠 2 张补签卡", "周卡到期额度清零", "补 ¥5", "30 天从周卡开通日算起",
      "已用额度计入月卡", "一次支付，到期不自动续费", "雅思真题详解暂未开放"]) {
      expect(notes).toContain(phrase);
    }
  });
});

describe("周卡补差价", () => {
  const week = state({ status: "active", planId: "week", startedAt: weekStart, expiresAt: weekEnd, canUpgradeWeekToMonth: true });

  it("从原开通时间算满 30 天", () => {
    expect(computeWeekUpgradeQuote(week, now)).toEqual({
      eligible: true, diffPriceCents: 500, diffPriceYuanText: "5", targetPlanId: "month", targetDurationDays: 30,
      effectiveFrom: weekStart, newExpiresAt: "2027-01-19T07:00:00.000Z",
    });
  });

  it.each([
    { status: "expired" }, { planId: "month" }, { canUpgradeWeekToMonth: false }, { startedAt: null },
    { startedAt: "invalid" }, { expiresAt: null }, { expiresAt: now.toISOString() }, { expiresAt: weekStart },
  ] satisfies Partial<MembershipState>[])("不符资格时不给出新有效期 %#", overrides => {
    expect(computeWeekUpgradeQuote({ ...week, ...overrides }, now)).toMatchObject({
      eligible: false, effectiveFrom: null, newExpiresAt: null,
    });
  });
});

describe("跟读和真题准入", () => {
  const key = buildCetPaperSetKey("cet4y202406", 1);
  const otherKey = buildCetPaperSetKey("cet4y202406", 2);
  it.each(["free", "expired"] as const)("%s 的最后一句可用，详解按套计数", status => {
    const user = state({ status });
    user.quotas.shadowingUsed = 29;
    expect(evaluateShadowingAccess(user)).toEqual({ allowed: true });
    user.quotas.shadowingUsed = 30;
    expect(evaluateShadowingAccess(user)).toEqual({
      allowed: false, kind: "paywall_free_limit", reason: "shadowing_limit", used: 30, limit: 30,
    });

    expect(key).toBe("cet4y202406:1");
    expect(evaluateCetReviewAccess(user, key, "cet4")).toEqual({ allowed: true });
    user.quotas.cetTrialPaperSetKeys = [key];
    expect(evaluateCetReviewAccess(user, key, "cet4")).toEqual({ allowed: true });
    expect(evaluateCetReviewAccess(user, otherKey, "cet4")).toEqual({
      allowed: false, kind: "paywall_free_limit", reason: "cet_review_limit", used: 1, limit: 1,
    });
    expect(evaluateCetReviewAccess(user, otherKey, "ielts")).toEqual({ allowed: true });
  });

  it("会员评分耗尽返回恢复时间，详解仍然开放", () => {
    const member = state({ status: "active" });
    member.quotas.shadowingLimit = 500;
    member.quotas.shadowingUsed = 499;
    member.quotas.shadowingResetAt = weekEnd;
    member.quotas.cetTrialLimit = 0;
    expect(evaluateShadowingAccess(member)).toEqual({ allowed: true });
    member.quotas.shadowingUsed++;
    expect(evaluateShadowingAccess(member)).toEqual({
      allowed: false, kind: "member_quota_exhausted", reason: "shadowing_limit", used: 500, limit: 500, resetAt: weekEnd,
    });
    expect(evaluateCetReviewAccess(member, otherKey, "cet6")).toEqual({ allowed: true });
  });

  it.each([{ status: "unknown" }, { serviceConfigured: false }] as const)("未知或未配置时放行 %#", overrides => {
    const user = state(overrides);
    user.quotas.shadowingLimit = 0;
    user.quotas.cetTrialLimit = 0;
    expect(evaluateShadowingAccess(user)).toEqual({ allowed: true });
    expect(evaluateCetReviewAccess(user, key, "cet6")).toEqual({ allowed: true });
  });
});

describe("兑换资格按顺序判定", () => {
  it("区分未知、服务未配置、会员、本月已兑、余额不足和可兑换", () => {
    const user = createUnconfiguredMembershipState();
    expect(evaluateRedeemEligibility(user, 0)).toEqual({ eligible: false, reason: "unknown_state" });
    user.status = "active";
    expect(evaluateRedeemEligibility(user, 0)).toEqual({ eligible: false, reason: "service_unavailable" });
    user.serviceConfigured = true;
    user.redeem = { costPoints: 800, trialDays: 3, redeemedThisMonth: true, nextEligibleAt: weekEnd };
    expect(evaluateRedeemEligibility(user, 0)).toEqual({ eligible: false, reason: "already_member" });
    user.status = "expired";
    expect(evaluateRedeemEligibility(user, 0)).toEqual({
      eligible: false, reason: "already_redeemed_this_month", nextEligibleAt: weekEnd,
    });
    user.redeem.redeemedThisMonth = false;
    expect(evaluateRedeemEligibility(user, 790)).toEqual({ eligible: false, reason: "insufficient_points", missingPoints: 10 });
    expect(evaluateRedeemEligibility(user, 800)).toEqual({ eligible: true, remainingPoints: 0 });
    expect(evaluateRedeemEligibility(user, 860)).toEqual({ eligible: true, remainingPoints: 60 });
  });
});

describe("开发场景与服务客户端", () => {
  beforeEach(() => {
    vi.stubGlobal("fetch", vi.fn<typeof fetch>());
    selectScenario("off");
    expect(getActiveDevScenario()).toBe("off");
  });

  it.each([
    ["free_default", 0, 30], ["free_shadowing_at_29", 29, 30], ["free_shadowing_exhausted", 30, 30],
    ["member_quarter_active", 0, 500], ["member_quota_exhausted", 500, 500],
  ] as const)("%s 的跟读额度", async (id, used, limit) => {
    selectScenario(id);
    const user = await fetchMembershipState();
    expect(user.isSimulated).toBe(true);
    expect(user.quotas).toMatchObject({ shadowingUsed: used, shadowingLimit: limit });
    expect(evaluateShadowingAccess(user).allowed).toBe(used < limit);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("已用详解试卷可重看", async () => {
    selectScenario("free_cet_trial_used");
    const user = await fetchMembershipState();
    const [key] = user.quotas.cetTrialPaperSetKeys;
    expect(key).toBeTruthy();
    expect(evaluateCetReviewAccess(user, key, "cet4").allowed).toBe(true);
    expect(evaluateCetReviewAccess(user, "another:1", "cet6").allowed).toBe(false);
  });

  it("未知订单先查单再确认，同 key 和连续查单只授予一次权益", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(now);
    selectScenario("free_default", "unknown_then_paid");
    const [first, second] = await Promise.all([createMembershipOrder(purchase), createMembershipOrder(purchase)]);
    expect(first).toMatchObject({ status: "unknown", amountCents: 6990, durationDays: 90, isSimulated: true });
    expect(second).toEqual(first);
    expect((await fetchMembershipState()).status).toBe("free");
    const confirmed = await queryMembershipOrder(first.orderId);
    expect(confirmed).toEqual({ ...first, status: "paid" });
    const member = await fetchMembershipState();
    expect(member).toMatchObject({ status: "active", planId: "quarter", expiresAt: "2027-03-23T07:00:00.000Z" });
    vi.advanceTimersByTime(60_000);
    expect(await queryMembershipOrder(first.orderId)).toEqual(confirmed);
    expect(await createMembershipOrder(purchase)).toEqual(confirmed);
    expect(await fetchMembershipState()).toEqual(member);
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each([["cancel", "cancelled"], ["fail", "failed"], ["timeout", "expired"]] as const)(
    "%s 未激活权益", async (outcome, status) => {
      selectScenario("free_default", outcome);
      const order = await createMembershipOrder(purchase);
      expect(order.status).toBe(status);
      expect(await queryMembershipOrder(order.orderId)).toEqual(order);
      expect((await fetchMembershipState()).status).toBe("free");
    },
  );

  it("周卡升级按差价下单，保留开通日及已用额度", async () => {
    selectScenario("member_week_upgradeable");
    const week = await fetchMembershipState();
    const quote = computeWeekUpgradeQuote(week);
    const input = { ...purchase, planId: "month", orderKind: "week_upgrade" } as const;
    const order = await createMembershipOrder(input);
    expect(order).toMatchObject({ status: "paid", amountCents: 500, durationDays: 30 });
    expect(await fetchMembershipState()).toMatchObject({
      status: "active", planId: "month", startedAt: week.startedAt, expiresAt: quote.newExpiresAt,
      quotas: { shadowingUsed: week.quotas.shadowingUsed, shadowingLimit: 500 },
    });
    expect(await createMembershipOrder(input)).toEqual(order);
    await expect(createMembershipOrder({ ...input, idempotencyKey: "again" })).rejects.toMatchObject({ status: 409 });
  });

  it("体验兑换仅从模拟余额扣一次，授予 3 天会员", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(now);
    selectScenario("free_default");
    const balance = getDevPointsBalance()!;
    const input = { idempotencyKey: "redeem-1" };
    const result = await redeemTrial(input);
    expect(result).toMatchObject({
      redeemed: true, pointsSpent: 800, pointsBalanceAfter: balance - 800, isSimulated: true,
      membership: { status: "active", startedAt: now.toISOString(), expiresAt: "2026-12-26T07:00:00.000Z",
        redeem: { redeemedThisMonth: true }, isSimulated: true },
    });
    expect(await fetchMembershipState()).toEqual(result.membership);
    expect(await redeemTrial(input)).toEqual(result);
    await expect(redeemTrial({ idempotencyKey: "another" })).rejects.toMatchObject({ code: "already_member" });
    expect(getDevPointsBalance()).toBe(balance - 800);
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each([
    ["free_points_insufficient", "insufficient_points"], ["free_already_redeemed", "already_redeemed_this_month"],
  ] as const)("%s 拒绝兑换并保持模拟余额", async (scenario, reason) => {
    selectScenario(scenario);
    const balance = getDevPointsBalance();
    await expect(redeemTrial({ idempotencyKey: "reject" })).rejects.toMatchObject({ code: reason });
    expect(getDevPointsBalance()).toBe(balance);
    expect((await fetchMembershipState()).status).toBe("free");
  });

  it("load_error 产生约定的 ApiError", async () => {
    selectScenario("load_error");
    await expect(fetchMembershipState()).rejects.toBeInstanceOf(ApiError);
    await expect(fetchMembershipState()).rejects.toMatchObject({
      status: 503, code: "MEMBERSHIP_UNAVAILABLE", message: "会员服务暂时不可用，请稍后重试",
    });
  });

  it("解析 search，重载后从 sessionStorage 恢复订单，关闭后清理", async () => {
    const storage = new Map<string, string>();
    vi.stubGlobal("sessionStorage", {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => storage.set(key, value),
      removeItem: (key: string) => storage.delete(key),
    });
    const localWrite = vi.fn();
    vi.stubGlobal("localStorage", { setItem: localWrite });
    vi.stubGlobal("window", { location: { search: "?memberSim=free_default&payOutcome=unknown_then_paid", hash: "" } });
    const order = await createMembershipOrder(purchase);
    expect([...storage.keys()]).toEqual(["dicta-membership-dev-sim-v1"]);
    vi.stubGlobal("window", { location: { search: "", hash: "#/practice" } });
    vi.resetModules();
    const restored = await import("./api");
    expect(await restored.createMembershipOrder(purchase)).toEqual(order);
    expect((await restored.queryMembershipOrder(order.orderId)).status).toBe("paid");
    expect((await restored.fetchMembershipState()).planId).toBe("quarter");
    selectScenario("off");
    expect(getActiveDevScenario()).toBe("off");
    expect(storage.size).toBe(0);
    expect(localWrite).not.toHaveBeenCalled();
  });

  it("生产环境忽略模拟 URL 和已有会话，四个操作均走服务端", async () => {
    selectScenario("free_default");
    expect(getActiveDevScenario()).toBe("free_default");
    vi.stubEnv("DEV", false);
    vi.stubEnv("MODE", "production");
    expect(isDevSimSupported()).toBe(false);
    expect(getActiveDevScenario()).toBe("off");
    expect(getDevPointsBalance()).toBeNull();
    expect(simFetchMembershipState()).toBeNull();
    expect(simCreateOrder(purchase)).toBeNull();
    expect(simQueryOrder("order")).toBeNull();
    expect(simRedeemTrial("redeem")).toBeNull();

    const options = { expectedUserId: "user", signal: new AbortController().signal };
    const orderInput = { ...options, ...purchase, amountCents: 1 };
    const redeemInput = { ...options, idempotencyKey: "redeem", costPoints: 1 };
    const realState = state();
    const realOrder = {
      orderId: "a/b", planId: "quarter", orderKind: "standard", amountCents: 6990, durationDays: 90,
      channel: "wechat", status: "pending", createdAt: now.toISOString(), expiresAt: null, isSimulated: false,
    };
    const realRedemption = {
      redeemed: true, pointsSpent: 800, pointsBalanceAfter: 5, membership: realState, isSimulated: false,
    };
    for (const data of [realState, realOrder, realOrder, realRedemption]) {
      vi.mocked(fetch).mockResolvedValueOnce(Response.json(data));
    }
    expect(await fetchMembershipState(options)).toEqual(realState);
    expect(await createMembershipOrder(orderInput)).toEqual(realOrder);
    expect(await queryMembershipOrder("a/b", options)).toEqual(realOrder);
    expect(await redeemTrial(redeemInput)).toEqual(realRedemption);
    const get = {
      method: "GET", credentials: "same-origin", headers: { "X-Dicta-Expected-User": "user" }, signal: options.signal,
      body: undefined,
    };
    const post = {
      ...get, method: "POST",
      headers: { ...get.headers, "X-Dicta-Requested-With": "1", "Content-Type": "application/json" },
    };
    expect(vi.mocked(fetch).mock.calls).toEqual([
      ["/api/membership/state", get], ["/api/membership/orders", { ...post, body: JSON.stringify(purchase) }],
      ["/api/membership/orders/a%2Fb", get], ["/api/membership/redeem-trial", { ...post, body: '{"idempotencyKey":"redeem"}' }],
    ]);
  });

  it.each([404, 501])("状态接口 %i 回退至未知，仅对状态接口生效", async status => {
    vi.mocked(fetch).mockResolvedValueOnce(new Response("未接入", { status }));
    expect(await fetchMembershipState()).toEqual(createUnconfiguredMembershipState());
    vi.mocked(fetch).mockResolvedValueOnce(new Response(null, { status }));
    await expect(createMembershipOrder(purchase)).rejects.toMatchObject({ status });
  });

  it("保留其他服务错误、网络错误与取消请求", async () => {
    vi.mocked(fetch).mockResolvedValueOnce(Response.json({ error: { code: "DOWN", message: "稍后再试" } }, { status: 503 }));
    await expect(fetchMembershipState()).rejects.toMatchObject({ status: 503, code: "DOWN", message: "稍后再试" });
    vi.mocked(fetch).mockRejectedValueOnce(new TypeError("offline"));
    await expect(fetchMembershipState()).rejects.toMatchObject({ status: 0, code: "NETWORK_ERROR" });
    const abort = new DOMException("cancel", "AbortError");
    vi.mocked(fetch).mockRejectedValueOnce(abort);
    await expect(fetchMembershipState()).rejects.toBe(abort);
  });
});
