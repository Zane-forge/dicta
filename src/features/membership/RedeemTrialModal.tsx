import { useState } from "react";
import { Button } from "../../components/Button";
import { DialogFrame } from "../../components/Modal";
import { fillTemplate, membershipCopy } from "../../copy";
import { ApiError } from "../../lib/auth/types";
import {
  evaluateRedeemEligibility,
  redeemTrial,
  TRIAL_REDEEM_POINTS,
  type MembershipState,
  type RedeemTrialResult,
} from "../../lib/membership";
import styles from "./RedeemTrialModal.module.css";

function newIdempotencyKey() {
  return `redeem_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

export function RedeemTrialModal({
  state,
  pointsBalance,
  expectedUserId,
  onSuccess,
  onClose,
}: {
  state: MembershipState;
  pointsBalance: number;
  expectedUserId?: string;
  onSuccess: (result: RedeemTrialResult) => void;
  onClose: () => void;
}) {
  const [submitting, setSubmitting] = useState(false);
  const [errorText, setErrorText] = useState<string | null>(null);
  const [idempotencyKey] = useState<string>(() => newIdempotencyKey());

  const eligibility = evaluateRedeemEligibility(state, pointsBalance);
  const cost = state.redeem.costPoints || TRIAL_REDEEM_POINTS;
  const afterPoints = Math.max(0, pointsBalance - cost);

  let blockedHint: string | null = null;
  if (!eligibility.eligible) {
    switch (eligibility.reason) {
      case "insufficient_points":
        blockedHint = fillTemplate(membershipCopy.redeemInsufficient, {
          missing: eligibility.missingPoints ?? Math.max(0, cost - pointsBalance),
        });
        break;
      case "already_redeemed_this_month":
        blockedHint = membershipCopy.redeemAlreadyThisMonth;
        break;
      case "already_member":
        blockedHint = membershipCopy.redeemAlreadyMember;
        break;
      case "unknown_state":
        blockedHint = membershipCopy.loadErrorNotice;
        break;
      case "service_unavailable":
        blockedHint = membershipCopy.redeemUnavailable;
        break;
    }
  }

  async function handleConfirm() {
    if (!eligibility.eligible || submitting) return;
    setSubmitting(true);
    setErrorText(null);
    try {
      const result = await redeemTrial({
        idempotencyKey,
        expectedUserId,
      });
      onSuccess(result);
    } catch (err) {
      if (err instanceof ApiError) {
        setErrorText(err.message);
      } else {
        setErrorText("兑换请求失败，请稍后重试。");
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <DialogFrame
      title={membershipCopy.redeemModalTitle}
      size="alert"
      footer={
        <>
          <div className={styles.slot}>
            <Button variant="frost" size="large" disabled={submitting} onClick={onClose}>
              {membershipCopy.redeemCancelBtn}
            </Button>
          </div>
          <div className={styles.slot}>
            <Button
              variant="accent"
              size="large"
              disabled={!eligibility.eligible || submitting}
              onClick={() => void handleConfirm()}
            >
              {submitting ? membershipCopy.redeemSubmittingBtn : membershipCopy.redeemConfirmBtn}
            </Button>
          </div>
        </>
      }
    >
      <div className={styles.body}>
        <div className={styles.summaryBox}>
          <div className={styles.row}>
            <span className={styles.key}>{membershipCopy.redeemCurrentPoints}</span>
            <strong className={styles.val}>{pointsBalance} 积分</strong>
          </div>
          <div className={styles.row}>
            <span className={styles.key}>{membershipCopy.redeemCostPoints}</span>
            <strong className={styles.valCost}>-{cost} 积分</strong>
          </div>
          <div className={styles.divider} />
          <div className={styles.row}>
            <span className={styles.key}>{membershipCopy.redeemAfterPoints}</span>
            <strong className={styles.val}>
              {pointsBalance >= cost ? `${afterPoints} 积分` : "余额不足"}
            </strong>
          </div>
        </div>

        <p className={styles.note}>{membershipCopy.redeemRuleNote}</p>
        {state.isSimulated ? (
          <p className={styles.simTag}>{membershipCopy.simBannerPrefix}：本地模拟兑换，不扣减真实积分账本。</p>
        ) : null}
        {blockedHint ? <p className={styles.warn} role="status">{blockedHint}</p> : null}
        {errorText ? <p className={styles.error} role="alert">{errorText}</p> : null}
      </div>
    </DialogFrame>
  );
}
