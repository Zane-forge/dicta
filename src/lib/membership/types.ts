export type MembershipPlanId = "week" | "month" | "quarter" | "halfYear";
export type PaymentChannel = "wechat" | "alipay";
export type MembershipStatus = "unknown" | "free" | "active" | "expired";
export type PaywallReason = "shadowing_limit" | "cet_review_limit";
export type QuotaResetMode = "lifetime_pack" | "monthly";

export interface MembershipPlanBenefit {
  key: "cetReview" | "aiFollowUp" | "importMaterial" | "mistakeDialogue" | "shadowingScore";
  label: string;
  freeValue: string;
  paidValue: string;
}

export interface MembershipPlanSpec {
  id: MembershipPlanId;
  name: string;
  durationDays: number;
  priceCents: number;
  recommended?: boolean;
  resetMode: QuotaResetMode;
  quotas: {
    aiFollowUp: number;
    importMaterial: number;
    importDailyMax: number;
    mistakeDialogue: number;
    shadowingScore: number;
    retroCheckInCardsPerMonth: number;
  };
  benefits: readonly MembershipPlanBenefit[];
}

export interface PlanPricingSummary {
  planId: MembershipPlanId;
  priceCents: number;
  priceYuanText: string;
  durationDays: number;
  dailyEquivalentCents: number;
  dailyEquivalentText: string;
  savingsPercentVsWeek: number | null;
  monthlyEquivalentCents: number | null;
  monthlyEquivalentText: string | null;
  savingsVsMonthlyCents: number;
  savingsVsMonthlyText: string | null;
  monthsCount: number | null;
}

export interface WeekUpgradeQuote {
  eligible: boolean;
  diffPriceCents: number;
  diffPriceYuanText: string;
  targetPlanId: "month";
  targetDurationDays: 30;
  effectiveFrom: string | null;
  newExpiresAt: string | null;
}

export interface MembershipQuotaUsage {
  shadowingUsed: number;
  shadowingLimit: number;
  shadowingResetAt: string | null;
  cetTrialPaperSetKeys: readonly string[];
  cetTrialLimit: number;
}

export interface TrialRedeemState {
  costPoints: number;
  trialDays: number;
  redeemedThisMonth: boolean;
  nextEligibleAt: string | null;
}

export interface MembershipState {
  status: MembershipStatus;
  planId: MembershipPlanId | null;
  startedAt: string | null;
  expiresAt: string | null;
  canUpgradeWeekToMonth: boolean;
  quotas: MembershipQuotaUsage;
  redeem: TrialRedeemState;
  serviceConfigured: boolean;
  isSimulated: boolean;
  availableChannels: readonly PaymentChannel[];
}

type DeniedUsage = { reason: PaywallReason; used: number; limit: number };
export type AccessDecision =
  | { allowed: true }
  | ({ allowed: false; kind: "paywall_free_limit" } & DeniedUsage)
  | ({ allowed: false; kind: "member_quota_exhausted"; resetAt: string | null } & DeniedUsage);

export type OrderStatus = "pending" | "paid" | "cancelled" | "failed" | "expired" | "unknown";

export interface MembershipOrder {
  orderId: string;
  planId: MembershipPlanId;
  orderKind: "standard" | "week_upgrade";
  amountCents: number;
  durationDays: number;
  channel: PaymentChannel;
  status: OrderStatus;
  createdAt: string;
  expiresAt: string | null;
  failureMessage?: string;
  isSimulated: boolean;
}

export interface RedeemTrialResult {
  redeemed: true;
  pointsSpent: number;
  pointsBalanceAfter: number;
  membership: MembershipState;
  isSimulated: boolean;
}

export type DevSimScenarioId =
  | "off"
  | "free_default"
  | "free_shadowing_at_29"
  | "free_shadowing_exhausted"
  | "free_cet_trial_used"
  | "free_points_insufficient"
  | "free_already_redeemed"
  | "member_week_upgradeable"
  | "member_quarter_active"
  | "member_quota_exhausted"
  | "load_error";

export type DevPaymentOutcome = "success" | "cancel" | "fail" | "timeout" | "unknown_then_paid";

export interface CreateOrderInput {
  planId: MembershipPlanId;
  channel: PaymentChannel;
  orderKind: MembershipOrder["orderKind"];
  idempotencyKey: string;
}
