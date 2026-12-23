import { useState } from "react";
import { Button } from "../../components/Button";
import { membershipCopy } from "../../copy";
import {
  computePlanPricing,
  computeWeekUpgradeQuote,
  getPlanUsageNotes,
  MEMBERSHIP_PLAN_IDS,
  MEMBERSHIP_PLANS,
  type MembershipPlanId,
  type MembershipState,
} from "../../lib/membership";
import {
  BenefitIcon,
  CheckIcon,
  ChevronDownIcon,
  CloseIcon,
  CrownIcon,
  HeadphonesIcon,
} from "./icons";
import styles from "./PlanCompareView.module.css";

function formatShortDate(iso: string | null): string {
  if (!iso) return "";
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return "";
  const d = new Date(ms);
  return `${d.getFullYear()}/${d.getMonth() + 1}/${d.getDate()}`;
}

export function PlanCompareView({
  planId,
  state,
  loadError,
  onSelectPlan,
  onStartCheckout,
  onStartWeekUpgrade,
  onRetryLoad,
  onClose,
}: {
  planId: MembershipPlanId;
  state: MembershipState;
  loadError: string | null;
  onSelectPlan: (next: MembershipPlanId) => void;
  onStartCheckout: (planId: MembershipPlanId) => void;
  onStartWeekUpgrade: () => void;
  onRetryLoad: () => void;
  onClose: () => void;
}) {
  const [notesOpen, setNotesOpen] = useState(false);

  const selectedPlan = MEMBERSHIP_PLANS[planId];
  const pricing = computePlanPricing(planId);
  const upgradeQuote = computeWeekUpgradeQuote(state);
  const usageNotes = getPlanUsageNotes();

  const activePlanName = state.planId ? MEMBERSHIP_PLANS[state.planId].name : membershipCopy.brandTitle;
  const activeExpiryText = formatShortDate(state.expiresAt);

  return (
    <div className={styles.page}>
      <button
        type="button"
        className={styles.closeBtn}
        aria-label={membershipCopy.closeLabel}
        onClick={onClose}
      >
        <CloseIcon size={16} />
      </button>

      <header className={styles.header}>
        <h1 className={styles.title}>{membershipCopy.pageTitle}</h1>
        <p className={styles.subtitle}>{membershipCopy.pageSubtitle}</p>

        {state.status === "active" ? (
          <div className={styles.activeBanner} role="status">
            <span className={styles.activeText}>
              <CrownIcon size={15} />
              <strong>
                {activeExpiryText
                  ? membershipCopy.formatActiveExpiry(activePlanName, activeExpiryText)
                  : activePlanName}
              </strong>
              <span className={styles.activeQuota}>
                {membershipCopy.formatActiveQuotaSummary(
                  state.quotas.shadowingUsed,
                  state.quotas.shadowingLimit,
                )}
              </span>
            </span>
            {upgradeQuote.eligible ? (
              <Button variant="accent" size="compact" onClick={onStartWeekUpgrade}>
                {membershipCopy.weekUpgradeCta}
              </Button>
            ) : null}
          </div>
        ) : null}

        {loadError ? (
          <div className={styles.errorBanner} role="status">
            <span>{loadError}</span>
            <button type="button" className={styles.retryLink} onClick={onRetryLoad}>
              {membershipCopy.loadErrorRetry}
            </button>
          </div>
        ) : null}

        <div className={styles.planSwitch} role="tablist" aria-label={membershipCopy.paywallPlanSelectTitle}>
          {MEMBERSHIP_PLAN_IDS.map((id) => {
            const spec = MEMBERSHIP_PLANS[id];
            const active = id === planId;
            return (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={active}
                className={styles.planTab}
                data-active={active || undefined}
                onClick={() => onSelectPlan(id)}
              >
                <span>{spec.name}</span>
                {spec.recommended ? (
                  <span className={styles.recTag}>{membershipCopy.recommendedTag}</span>
                ) : null}
              </button>
            );
          })}
        </div>
      </header>

      <div className={styles.cards}>
        <section className={styles.cardFree} aria-label={membershipCopy.freePlanTitle}>
          <div className={styles.cardTop}>
            <h2 className={styles.cardTitle}>{membershipCopy.freePlanTitle}</h2>
            <span className={styles.cardIcon}>
              <HeadphonesIcon size={20} />
            </span>
          </div>

          <div className={styles.priceLine}>
            <strong className={styles.price}>
              <span className={styles.currency}>¥</span>0
            </strong>
            <span className={styles.term}>{membershipCopy.freePlanTerm}</span>
          </div>

          <p className={styles.priceNote}>{membershipCopy.freePlanNote}</p>

          <Button variant="frost" size="large" className={styles.cardBtn} onClick={onClose}>
            {membershipCopy.continueFree}
          </Button>

          <ul className={styles.benefitList}>
            {selectedPlan.benefits.map((item) => (
              <li key={item.key} className={styles.benefitItem}>
                <span className={styles.benefitIcon}>
                  <BenefitIcon benefitKey={item.key} size={16} />
                </span>
                <span className={styles.benefitName}>{item.label}</span>
                <span className={styles.benefitValFree}>{item.freeValue}</span>
              </li>
            ))}
          </ul>
        </section>

        <section className={styles.cardPaid} aria-label={membershipCopy.paidPlanTitle}>
          <div className={styles.cardTop}>
            <h2 className={styles.cardTitle}>{membershipCopy.paidPlanTitle}</h2>
            <span className={styles.cardIconGold}>
              <CrownIcon size={20} />
            </span>
          </div>

          <div className={styles.priceLine}>
            <strong className={styles.price}>
              <span className={styles.currency}>¥</span>
              {pricing.priceYuanText}
            </strong>
            <span className={styles.term}>/ {pricing.durationDays} 天</span>
          </div>

          <p className={styles.priceNote}>
            <span>{membershipCopy.formatDailyAvg(pricing.dailyEquivalentText)}</span>
            {pricing.savingsPercentVsWeek !== null ? (
              <span className={styles.dailySaveBadge}>
                {membershipCopy.formatDailySavingsPercent(pricing.savingsPercentVsWeek)}
              </span>
            ) : (
              <span>，一次付清</span>
            )}
          </p>

          <Button
            variant="accent"
            size="large"
            className={styles.cardBtn}
            onClick={() => onStartCheckout(planId)}
          >
            {membershipCopy.formatPlanCta(selectedPlan.name, pricing.priceYuanText)}
          </Button>

          <ul className={styles.benefitList}>
            {selectedPlan.benefits.map((item) => (
              <li key={item.key} className={styles.benefitItem}>
                <span className={styles.checkIcon}>
                  <CheckIcon size={16} />
                </span>
                <span className={styles.benefitName}>{item.label}</span>
                <span className={styles.benefitValPaid}>{item.paidValue}</span>
              </li>
            ))}
          </ul>
        </section>
      </div>

      <footer className={styles.footer}>
        <p className={styles.savingsFooter}>
          {pricing.savingsVsMonthlyText && pricing.monthsCount
            ? membershipCopy.formatSavingsWithPolicy(pricing.monthsCount, pricing.savingsVsMonthlyText)
            : membershipCopy.onceNoAutoRenew}
        </p>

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
          <div className={styles.notesCard}>
            <ul className={styles.notesList}>
              {usageNotes.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
          </div>
        ) : null}
      </footer>
    </div>
  );
}
