import type {
  MembershipPlanBenefit, MembershipPlanId, MembershipPlanSpec, MembershipState,
  PlanPricingSummary, WeekUpgradeQuote,
} from "./types";

export const MEMBERSHIP_PLAN_IDS = ["week", "month", "quarter", "halfYear"] as const;
export const DEFAULT_RECOMMENDED_PLAN_ID = "quarter" as const;
export const TRIAL_REDEEM_POINTS = 800;
export const TRIAL_REDEEM_DAYS = 3;
export const WEEK_UPGRADE_DIFF_CENTS = 500;
const MONTH_DAYS = 30;
const FREE_SHADOWING_LIMIT = 30;
const FREE_CET_LIMIT = 1;

const commonQuotas = { importDailyMax: 3, retroCheckInCardsPerMonth: 2 };
const weekQuotas = { ...commonQuotas, aiFollowUp: 75, importMaterial: 8, mistakeDialogue: 2, shadowingScore: 125 };
const monthlyQuotas = { ...commonQuotas, aiFollowUp: 300, importMaterial: 30, mistakeDialogue: 7, shadowingScore: 500 };

function plan(id: MembershipPlanId, name: string, durationDays: number, priceCents: number): MembershipPlanSpec {
  const weekly = id === "week";
  const quotas = weekly ? weekQuotas : monthlyQuotas;
  const period = weekly ? "共" : "每月";
  const benefits: MembershipPlanBenefit[] = [
    { key: "cetReview", label: "四六级真题详解", freeValue: `试用 ${FREE_CET_LIMIT} 套`, paidValue: "全部开放" },
    { key: "aiFollowUp", label: "AI 追问", freeValue: "试用卷免费 2 次，之后 50 积分/次", paidValue: `${period} ${quotas.aiFollowUp} 次` },
    { key: "importMaterial", label: "导入素材", freeValue: "试用 1 篇", paidValue: `${period} ${quotas.importMaterial} 篇` },
    { key: "mistakeDialogue", label: "错词对话", freeValue: "注册试用 1 组", paidValue: `${period} ${quotas.mistakeDialogue} 组` },
    { key: "shadowingScore", label: "跟读评分", freeValue: `每月 ${FREE_SHADOWING_LIMIT} 句`, paidValue: `${period} ${quotas.shadowingScore} 句` },
  ];
  return {
    id, name, durationDays, priceCents, resetMode: weekly ? "lifetime_pack" : "monthly",
    ...(id === DEFAULT_RECOMMENDED_PLAN_ID && { recommended: true }), quotas, benefits,
  };
}

export const MEMBERSHIP_PLANS = {
  week: plan("week", "周卡", 7, 1990),
  month: plan("month", "月卡", MONTH_DAYS, 2490),
  quarter: plan("quarter", "季卡", 90, 6990),
  halfYear: plan("halfYear", "半年卡", 180, 12990),
} satisfies Record<MembershipPlanId, MembershipPlanSpec>;

export function formatCentsYuan(cents: number): string {
  const absolute = Math.abs(cents);
  const yuan = Math.floor(absolute / 100);
  const fraction = String(absolute % 100).padStart(2, "0").replace(/0+$/, "");
  return `${cents < 0 ? "-" : ""}${yuan}${fraction ? "." + fraction : ""}`;
}

export function computePlanPricing(planId: MembershipPlanId): PlanPricingSummary {
  const { priceCents, durationDays, resetMode } = MEMBERSHIP_PLANS[planId];
  const week = MEMBERSHIP_PLANS.week;
  const month = MEMBERSHIP_PLANS.month;
  const dailyRate = priceCents / durationDays;
  const weekDailyRate = week.priceCents / week.durationDays;
  const dailyEquivalentCents = Math.round(dailyRate);
  const savingsPercentVsWeek =
    planId === "week" ? null : Math.round((1 - dailyRate / weekDailyRate) * 100);
  const monthsCount = resetMode === "monthly" ? durationDays / month.durationDays : null;
  const monthlyEquivalentCents = monthsCount === null ? null : Math.round(priceCents / monthsCount);
  const savingsVsMonthlyCents = monthsCount === null ? 0 : month.priceCents * monthsCount - priceCents;
  return {
    planId, priceCents, priceYuanText: formatCentsYuan(priceCents), durationDays,
    dailyEquivalentCents,
    dailyEquivalentText: formatCentsYuan(dailyEquivalentCents),
    savingsPercentVsWeek,
    monthsCount, monthlyEquivalentCents, savingsVsMonthlyCents,
    monthlyEquivalentText: monthlyEquivalentCents === null ? null : formatCentsYuan(monthlyEquivalentCents),
    savingsVsMonthlyText: savingsVsMonthlyCents > 0 ? formatCentsYuan(savingsVsMonthlyCents) : null,
  };
}

export function computeWeekUpgradeQuote(state: MembershipState, now = new Date()): WeekUpgradeQuote {
  const newEnd = Date.parse(state.startedAt ?? "") + MONTH_DAYS * 86_400_000;
  const eligible = state.status === "active" && state.planId === "week" && state.canUpgradeWeekToMonth
    && Number.isFinite(new Date(newEnd).getTime()) && Date.parse(state.expiresAt ?? "") > now.getTime();
  return {
    eligible, diffPriceCents: WEEK_UPGRADE_DIFF_CENTS, diffPriceYuanText: formatCentsYuan(WEEK_UPGRADE_DIFF_CENTS),
    targetPlanId: "month", targetDurationDays: MONTH_DAYS,
    effectiveFrom: eligible ? state.startedAt : null, newExpiresAt: eligible ? new Date(newEnd).toISOString() : null,
  };
}

export function getPlanUsageNotes(): readonly string[] {
  return [
    `会员每天最多导入 ${commonQuotas.importDailyMax} 篇素材，每月赠 ${commonQuotas.retroCheckInCardsPerMonth} 张补签卡。`,
    "周卡到期额度清零。",
    `周卡到期前补 ¥${formatCentsYuan(WEEK_UPGRADE_DIFF_CENTS)} 可升级月卡，${MONTH_DAYS} 天从周卡开通日算起，已用额度计入月卡。`,
    "一次支付，到期不自动续费。",
    "雅思真题详解暂未开放。",
  ];
}

export function createUnconfiguredMembershipState(): MembershipState {
  return {
    status: "unknown", planId: null, startedAt: null, expiresAt: null, canUpgradeWeekToMonth: false,
    quotas: {
      shadowingUsed: 0, shadowingLimit: FREE_SHADOWING_LIMIT, shadowingResetAt: null,
      cetTrialPaperSetKeys: [], cetTrialLimit: FREE_CET_LIMIT,
    },
    redeem: { costPoints: TRIAL_REDEEM_POINTS, trialDays: TRIAL_REDEEM_DAYS, redeemedThisMonth: false, nextEligibleAt: null },
    serviceConfigured: false, isSimulated: false, availableChannels: [],
  };
}
