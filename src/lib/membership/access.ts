import type { ExamId } from "../exam";
import type { AccessDecision, MembershipState } from "./types";

export function buildCetPaperSetKey(bookId: string, test: number): string {
  return `${bookId}:${test}`;
}

function canCheckLimits(state: MembershipState): boolean {
  return state.status !== "unknown" && (state.serviceConfigured || state.isSimulated);
}

export function evaluateShadowingAccess(state: MembershipState): AccessDecision {
  const { shadowingUsed: used, shadowingLimit: limit, shadowingResetAt: resetAt } = state.quotas;
  if (!canCheckLimits(state) || used < limit) return { allowed: true };
  if (state.status === "active") {
    return { allowed: false, kind: "member_quota_exhausted", reason: "shadowing_limit", used, limit, resetAt };
  }
  return { allowed: false, kind: "paywall_free_limit", reason: "shadowing_limit", used, limit };
}

export function evaluateCetReviewAccess(state: MembershipState, paperSetKey: string, examKind: ExamId): AccessDecision {
  if (examKind === "ielts" || !canCheckLimits(state) || state.status === "active") return { allowed: true };
  const { cetTrialPaperSetKeys: keys, cetTrialLimit: limit } = state.quotas;
  if (keys.includes(paperSetKey) || keys.length < limit) return { allowed: true };
  return { allowed: false, kind: "paywall_free_limit", reason: "cet_review_limit", used: keys.length, limit };
}

type RedeemEligibility =
  | { eligible: true; remainingPoints: number }
  | { eligible: false; reason: "unknown_state" | "service_unavailable" | "already_member" }
  | { eligible: false; reason: "already_redeemed_this_month"; nextEligibleAt: string | null }
  | { eligible: false; reason: "insufficient_points"; missingPoints: number };

export function evaluateRedeemEligibility(state: MembershipState, pointsBalance: number): RedeemEligibility {
  if (state.status === "unknown") return { eligible: false, reason: "unknown_state" };
  if (!state.serviceConfigured && !state.isSimulated) return { eligible: false, reason: "service_unavailable" };
  if (state.status === "active") return { eligible: false, reason: "already_member" };
  const { costPoints, redeemedThisMonth, nextEligibleAt } = state.redeem;
  if (redeemedThisMonth) return { eligible: false, reason: "already_redeemed_this_month", nextEligibleAt };
  if (pointsBalance < costPoints) {
    return { eligible: false, reason: "insufficient_points", missingPoints: costPoints - pointsBalance };
  }
  return { eligible: true, remainingPoints: pointsBalance - costPoints };
}
