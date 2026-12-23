import { useEffect, useRef, useState } from "react";
import { Button } from "../../components/Button";
import { ScrollArea } from "../../components/ScrollArea";
import { membershipCopy } from "../../copy";
import {
  computePlanPricing,
  DEFAULT_RECOMMENDED_PLAN_ID,
  getPlanUsageNotes,
  MEMBERSHIP_PLAN_IDS,
  MEMBERSHIP_PLANS,
  type MembershipPlanId,
  type MembershipState,
  type PaymentChannel,
  type PaywallReason,
} from "../../lib/membership";
import {
  BenefitIcon,
  CheckIcon,
  ChevronDownIcon,
  ChevronLeftIcon,
  CloseIcon,
  CrownIcon,
} from "./icons";
import { PaymentChannelPicker } from "./PaymentChannelPicker";
import { useOrderPayment } from "./useOrderPayment";
import styles from "./PracticePaywallModal.module.css";

export function PracticePaywallModal({
  reason,
  used,
  initialPlanId = DEFAULT_RECOMMENDED_PLAN_ID,
  state,
  expectedUserId,
  isLoggedIn,
  onRequireLogin,
  onPaidRefresh,
  onUnlocked,
  onClose,
}: {
  reason: PaywallReason;
  used: number;
  initialPlanId?: MembershipPlanId;
  state: MembershipState;
  expectedUserId?: string;
  isLoggedIn: boolean;
  onRequireLogin: (planId: MembershipPlanId) => void;
  onPaidRefresh: () => Promise<void>;
  onUnlocked?: () => void;
  onClose: () => void;
}) {
  const [planId, setPlanId] = useState<MembershipPlanId>(initialPlanId);
  const [channel, setChannel] = useState<PaymentChannel>(state.availableChannels[0] ?? "wechat");
  const [notesOpen, setNotesOpen] = useState(false);
  const closeBtnRef = useRef<HTMLButtonElement | null>(null);

  const selectedPlan = MEMBERSHIP_PLANS[planId];
  const pricing = computePlanPricing(planId);
  const usageNotes = getPlanUsageNotes();
  const canPay = state.availableChannels.length > 0 && (state.serviceConfigured || state.isSimulated);

  const payment = useOrderPayment({
    planId,
    orderKind: "standard",
    channel,
    expectedUserId,
    onPaid: async () => {
      await onPaidRefresh();
    },
  });

  useEffect(() => {
    closeBtnRef.current?.focus({ preventScroll: true });
  }, []);

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape" && !payment.busy) {
        e.preventDefault();
        onClose();
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose, payment.busy]);

  const title =
    reason === "shadowing_limit"
      ? membershipCopy.paywallScoreTitle
      : membershipCopy.paywallReviewTitle;

  const description =
    reason === "shadowing_limit"
      ? membershipCopy.formatScorePaywallDesc(
          used,
          selectedPlan.name,
          selectedPlan.id === "week",
          selectedPlan.quotas.shadowingScore,
        )
      : membershipCopy.paywallReviewDesc;

  const payButtonLabel =
    payment.phase === "submitting"
      ? membershipCopy.payingText
      : payment.phase === "checking"
        ? membershipCopy.checkingOrderText
        : payment.phase === "unknown"
          ? membershipCopy.queryOrderAction
          : payment.phase === "failed" || payment.phase === "cancelled" || payment.phase === "expired"
            ? `${membershipCopy.retryPayAction}  ¥${pricing.priceYuanText}`
            : `${membershipCopy.confirmPayPrefix}  ¥${pricing.priceYuanText}`;

  const footerNote = state.isSimulated
    ? membershipCopy.onceNoAutoRenewDemo
    : state.serviceConfigured
      ? membershipCopy.onceNoAutoRenew
      : membershipCopy.onceNoAutoRenewUnconfigured;

  function handlePay() {
    if (!isLoggedIn) {
      onRequireLogin(planId);
      return;
    }
    void payment.submit();
  }

  function handleFinishAfterPaid() {
    onClose();
    onUnlocked?.();
  }

  return (
    <div
      className={styles.backdrop}
      data-glass-skip=""
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !payment.busy) onClose();
      }}
    >
      <div
        className={styles.dialog}
        role="dialog"
        aria-modal="true"
        aria-labelledby="dicta-paywall-title"
      >
        <button
          ref={closeBtnRef}
          type="button"
          className={styles.closeBtn}
          aria-label={membershipCopy.closeLabel}
          disabled={payment.busy}
          onClick={onClose}
        >
          <CloseIcon size={16} />
        </button>

        {payment.phase === "paid" ? (
          <div className={styles.successPanel}>
            <div className={styles.successBadge} aria-hidden="true">
              <CheckIcon size={24} />
            </div>
            <h2 id="dicta-paywall-title" className={styles.title}>
              {membershipCopy.paySuccessTitle}
            </h2>
            <p className={styles.desc}>{membershipCopy.paySuccessDesc}</p>
            <Button variant="accent" size="large" onClick={handleFinishAfterPaid}>
              {membershipCopy.paySuccessReturnPractice}
            </Button>
          </div>
        ) : (
          <ScrollArea className={styles.scrollWrap}>
            <div className={styles.split}>
              <div className={styles.left}>
                <div className={styles.brand}>
                  <span className={styles.brandMark} aria-hidden="true">
                    <CrownIcon size={16} />
                  </span>
                  <span>{membershipCopy.brandTitle}</span>
                </div>

                <h2 id="dicta-paywall-title" className={styles.title}>
                  {title}
                </h2>
                <p className={styles.desc}>{description}</p>

                <ul className={styles.benefits}>
                  {selectedPlan.benefits.map((item) => (
                    <li key={item.key} className={styles.benefitRow}>
                      <span className={styles.benefitLabel}>
                        <BenefitIcon benefitKey={item.key} size={15} />
                        <span>{item.label}</span>
                      </span>
                      <strong className={styles.benefitValue}>{item.paidValue}</strong>
                    </li>
                  ))}
                </ul>

                <p className={styles.staticNote}>{membershipCopy.paywallFooterNote}</p>

                <div className={styles.notesBlock}>
                  <button
                    type="button"
                    className={styles.notesToggle}
                    aria-expanded={notesOpen}
                    onClick={() => setNotesOpen((v) => !v)}
                  >
                    <span>{membershipCopy.usageNotesToggle}</span>
                    <ChevronDownIcon size={14} className={notesOpen ? styles.chevronOpen : undefined} />
                  </button>
                  {notesOpen ? (
                    <ul className={styles.notesList}>
                      {usageNotes.map((line) => (
                        <li key={line}>{line}</li>
                      ))}
                    </ul>
                  ) : null}
                </div>

                <button
                  type="button"
                  className={styles.backPractice}
                  disabled={payment.busy}
                  onClick={onClose}
                >
                  <ChevronLeftIcon size={14} />
                  <span>{membershipCopy.backToPractice}</span>
                </button>
              </div>

              <div className={styles.right}>
                <h3 className={styles.sectionTitle}>{membershipCopy.paywallPlanSelectTitle}</h3>

                <div className={styles.planList} role="radiogroup" aria-label={membershipCopy.paywallPlanSelectTitle}>
                  {MEMBERSHIP_PLAN_IDS.map((id) => {
                    const spec = MEMBERSHIP_PLANS[id];
                    const itemPricing = computePlanPricing(id);
                    const selected = id === planId;
                    return (
                      <button
                        key={id}
                        type="button"
                        role="radio"
                        aria-checked={selected}
                        disabled={payment.busy || payment.phase === "unknown"}
                        className={styles.planOption}
                        data-selected={selected || undefined}
                        onClick={() => setPlanId(id)}
                      >
                        <span className={styles.planLeft}>
                          <span className={styles.radioDot} aria-hidden="true" />
                          <span className={styles.planName}>{spec.name}</span>
                          <span className={styles.planDays}>{spec.durationDays} 天</span>
                          {spec.recommended ? (
                            <span className={styles.recBadge}>{membershipCopy.recommendedTag}</span>
                          ) : null}
                        </span>
                        <strong className={styles.planPrice}>¥{itemPricing.priceYuanText}</strong>
                      </button>
                    );
                  })}
                </div>

                {pricing.savingsVsMonthlyText && pricing.monthsCount ? (
                  <p className={styles.savingHint}>
                    {membershipCopy.formatSavingsLine(pricing.monthsCount, pricing.savingsVsMonthlyText)}
                  </p>
                ) : (
                  <p className={styles.savingHint}>{membershipCopy.onceNoAutoRenew}</p>
                )}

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
                  className={styles.payBtn}
                  disabled={!canPay || payment.busy}
                  onClick={handlePay}
                >
                  {payButtonLabel}
                </Button>

                <p className={styles.footerNote}>{footerNote}</p>
              </div>
            </div>
          </ScrollArea>
        )}
      </div>
    </div>
  );
}
