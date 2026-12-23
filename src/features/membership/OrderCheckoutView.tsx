import { useState } from "react";
import { Button } from "../../components/Button";
import { membershipCopy } from "../../copy";
import {
  computePlanPricing,
  computeWeekUpgradeQuote,
  formatCentsYuan,
  MEMBERSHIP_PLANS,
  type MembershipPlanId,
  type MembershipState,
  type PaymentChannel,
} from "../../lib/membership";
import { CheckIcon, CloseIcon } from "./icons";
import { PaymentChannelPicker } from "./PaymentChannelPicker";
import { useOrderPayment } from "./useOrderPayment";
import styles from "./OrderCheckoutView.module.css";

export function OrderCheckoutView({
  planId,
  orderKind = "standard",
  state,
  expectedUserId,
  isLoggedIn,
  onRequireLogin,
  onBack,
  onCompleted,
  onPaidRefresh,
}: {
  planId: MembershipPlanId;
  orderKind?: "standard" | "week_upgrade";
  state: MembershipState;
  expectedUserId?: string;
  isLoggedIn: boolean;
  onRequireLogin: () => void;
  onBack: () => void;
  onCompleted: () => void;
  onPaidRefresh: () => Promise<void>;
}) {
  const defaultChannel: PaymentChannel = state.availableChannels[0] ?? "wechat";
  const [channel, setChannel] = useState<PaymentChannel>(defaultChannel);

  const plan = MEMBERSHIP_PLANS[planId];
  const pricing = computePlanPricing(planId);
  const upgradeQuote = computeWeekUpgradeQuote(state);
  const isUpgrade = orderKind === "week_upgrade" && upgradeQuote.eligible;

  const displayPriceText = isUpgrade ? upgradeQuote.diffPriceYuanText : pricing.priceYuanText;
  const displayDurationText = isUpgrade
    ? `补差升级月卡 · 共 ${upgradeQuote.targetDurationDays} 天`
    : `${plan.name} · ${plan.durationDays} 天`;

  const canPay = state.availableChannels.length > 0 && (state.serviceConfigured || state.isSimulated);

  const payment = useOrderPayment({
    planId: isUpgrade ? "month" : planId,
    orderKind: isUpgrade ? "week_upgrade" : "standard",
    channel,
    expectedUserId,
    onPaid: async () => {
      await onPaidRefresh();
    },
  });

  if (payment.phase === "paid" && payment.order) {
    const paidOrder = payment.order;
    const paidPlan = MEMBERSHIP_PLANS[paidOrder.planId];
    const paidPriceText = formatCentsYuan(paidOrder.amountCents);
    const paidDurationText =
      paidOrder.orderKind === "week_upgrade"
        ? `补差升级月卡 · 共 ${paidOrder.durationDays} 天`
        : `${paidPlan.name} · ${paidOrder.durationDays} 天`;
    return (
      <div className={styles.wrap}>
        <section className={styles.card} aria-label={membershipCopy.paySuccessTitle}>
          <div className={styles.successIcon} aria-hidden="true">
            <CheckIcon size={24} />
          </div>
          <h2 className={styles.title}>{membershipCopy.paySuccessTitle}</h2>
          <p className={styles.subNote}>{membershipCopy.paySuccessDesc}</p>
          <div className={styles.summaryBox}>
            <div className={styles.row}>
              <span className={styles.muted}>{membershipCopy.checkoutProductLabel}</span>
              <strong>{paidDurationText}</strong>
            </div>
            <div className={styles.divider} />
            <div className={styles.row}>
              <span className={styles.muted}>{membershipCopy.checkoutAmountLabel}</span>
              <strong className={styles.amount}>¥{paidPriceText}</strong>
            </div>
          </div>
          <Button variant="accent" size="large" className={styles.fullBtn} onClick={onCompleted}>
            {membershipCopy.paySuccessContinue}
          </Button>
        </section>
      </div>
    );
  }

  const buttonLabel =
    payment.phase === "submitting"
      ? membershipCopy.payingText
      : payment.phase === "checking"
        ? membershipCopy.checkingOrderText
        : payment.phase === "unknown"
          ? membershipCopy.queryOrderAction
          : payment.phase === "failed" || payment.phase === "cancelled" || payment.phase === "expired"
            ? `${membershipCopy.retryPayAction}  ¥${displayPriceText}`
            : `${membershipCopy.confirmPayPrefix}  ¥${displayPriceText}`;

  const footerNote = state.isSimulated
    ? membershipCopy.onceNoAutoRenewDemo
    : state.serviceConfigured
      ? membershipCopy.onceNoAutoRenew
      : membershipCopy.onceNoAutoRenewUnconfigured;

  function handlePayClick() {
    if (!isLoggedIn) {
      onRequireLogin();
      return;
    }
    void payment.submit();
  }

  return (
    <div className={styles.wrap}>
      <section className={styles.card} aria-label={membershipCopy.checkoutTitle}>
        <header className={styles.head}>
          <h1 className={styles.title}>
            {isUpgrade ? membershipCopy.checkoutUpgradeTitle : membershipCopy.checkoutTitle}
          </h1>
          <button
            type="button"
            className={styles.closeBtn}
            aria-label={membershipCopy.backToCompare}
            disabled={payment.busy}
            onClick={onBack}
          >
            <CloseIcon size={16} />
          </button>
        </header>

        <div className={styles.summaryBox}>
          <div className={styles.row}>
            <span className={styles.muted}>{membershipCopy.checkoutProductLabel}</span>
            <strong className={styles.strongText}>{displayDurationText}</strong>
          </div>
          <div className={styles.divider} />
          <div className={styles.row}>
            <span className={styles.muted}>{membershipCopy.checkoutAmountLabel}</span>
            <strong className={styles.amount}>
              <span className={styles.currency}>¥</span>
              {displayPriceText}
            </strong>
          </div>
        </div>

        {isUpgrade ? (
          <p className={styles.savingLine}>{membershipCopy.weekUpgradeHint}</p>
        ) : pricing.savingsVsMonthlyText && pricing.monthsCount ? (
          <p className={styles.savingLine}>
            {membershipCopy.formatSavingsLine(pricing.monthsCount, pricing.savingsVsMonthlyText)}
          </p>
        ) : null}

        <PaymentChannelPicker
          value={channel}
          availableChannels={state.availableChannels}
          disabled={payment.busy || payment.phase === "unknown"}
          onChange={setChannel}
        />

        {payment.feedback ? (
          <p
            className={payment.phase === "unknown" ? styles.warnNotice : styles.errorNotice}
            role="status"
          >
            {payment.feedback}
          </p>
        ) : null}

        <Button
          variant="accent"
          size="large"
          className={styles.fullBtn}
          disabled={!canPay || payment.busy}
          onClick={handlePayClick}
        >
          {buttonLabel}
        </Button>

        <p className={styles.footerNote}>{footerNote}</p>

        <button
          type="button"
          className={styles.backLink}
          disabled={payment.busy}
          onClick={onBack}
        >
          {membershipCopy.backToCompare}
        </button>
      </section>
    </div>
  );
}
