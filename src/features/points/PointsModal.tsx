import { useCallback, useEffect, useState } from "react";
import { useAuthSync } from "../../components/AuthSyncProvider";
import { Button } from "../../components/Button";
import { DialogFrame } from "../../components/Modal";
import { ScrollArea } from "../../components/ScrollArea";
import { UnderlineTabs } from "../../components/UnderlineTabs";
import { copy, fillTemplate } from "../../copy";
import { fetchPointsOverview } from "../../lib/auth/api";
import { ApiError, type PointsOverviewResponse, type UserProfile } from "../../lib/auth/types";
import { DEFAULT_POINT_POLICY } from "../../lib/points/rules";
import { PointsLedgerList } from "./PointsLedgerList";
import { PointsRulesList } from "./PointsRulesList";
import styles from "./PointsModal.module.css";

type TabId = "ledger" | "rules";

const TAB_OPTIONS: readonly { value: TabId; label: string }[] = [
  { value: "ledger", label: copy.pointsTabLedger },
  { value: "rules", label: copy.pointsTabRules },
];

export function PointsModal({ user }: { user: UserProfile }) {
  const { closeDialog, syncPointsBalance, reconcileWithServerSession } = useAuthSync();
  const [tab, setTab] = useState<TabId>("ledger");
  const [overview, setOverview] = useState<PointsOverviewResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [errorText, setErrorText] = useState<string | null>(null);

  const loadPage = useCallback(
    async (cursor?: number, signal?: AbortSignal) => {
      const append = cursor !== undefined;
      if (append) setLoadingMore(true);
      else {
        setLoading(true);
        setErrorText(null);
      }
      try {
        const res = await fetchPointsOverview({ cursor }, user.id, signal);
        if (signal?.aborted) return;
        syncPointsBalance(res.balance);
        setOverview((prev) =>
          append && prev ? { ...res, entries: [...prev.entries, ...res.entries] } : res,
        );
      } catch (err) {
        if (signal?.aborted) return;
        if (err instanceof ApiError && (err.status === 401 || err.code === "ACCOUNT_MISMATCH")) {
          void reconcileWithServerSession();
        }
        setErrorText(err instanceof ApiError && err.status > 0 ? err.message : copy.pointsLoadError);
      } finally {
        if (!signal?.aborted) {
          setLoading(false);
          setLoadingMore(false);
        }
      }
    },
    [reconcileWithServerSession, syncPointsBalance, user.id],
  );

  useEffect(() => {
    const controller = new AbortController();
    void loadPage(undefined, controller.signal);
    return () => controller.abort();
  }, [loadPage]);

  const balance = overview?.balance ?? user.pointsBalance;
  const currentStreak = overview?.currentStreak ?? 0;
  const longestStreak = overview?.longestStreak ?? 0;
  const next = overview?.nextMilestone ?? null;
  const policy = overview?.policy ?? DEFAULT_POINT_POLICY;

  return (
    <DialogFrame
      title={copy.pointsModalTitle}
      description={copy.pointsModalSubtitle}
      size="auth"
      layout="standalone"
      plain
      footer={
        <div className={styles.slot}>
          <Button variant="frost" size="large" plain onClick={closeDialog}>
            {copy.closeLabel}
          </Button>
        </div>
      }
    >
      <div className={styles.summaryGrid}>
        <div className={styles.metricCard}>
          <span className={styles.metricLabel}>{copy.pointsBalanceLabel}</span>
          <span className={styles.metricValue}>{balance}</span>
        </div>
        <div className={styles.metricCard}>
          <span className={styles.metricLabel}>{copy.pointsCurrentStreakLabel}</span>
          <span className={styles.metricValue}>
            {fillTemplate(copy.pointsDaysUnit, { days: currentStreak })}
          </span>
        </div>
        <div className={styles.metricCard}>
          <span className={styles.metricLabel}>{copy.pointsLongestStreakLabel}</span>
          <span className={styles.metricValue}>
            {fillTemplate(copy.pointsDaysUnit, { days: longestStreak })}
          </span>
        </div>
      </div>

      {next ? (
        <p className={styles.nextHint}>
          <strong>{next.labels.join(" + ")}</strong>：
          {fillTemplate(copy.pointsNextMilestoneHint, {
            days: next.daysRemaining,
            points: next.bonusPoints,
          })}
        </p>
      ) : null}

      <div className={styles.tabsWrap}>
        <UnderlineTabs
          label={copy.pointsTabLabel}
          value={tab}
          options={TAB_OPTIONS}
          onChange={setTab}
          spread
        />
      </div>

      <ScrollArea className={styles.scroll} resetKey={tab}>
        {tab === "rules" ? (
          <PointsRulesList policy={policy} />
        ) : loading && !overview ? (
          <p className={styles.stateText}>{copy.pointsLoading}</p>
        ) : errorText && !overview ? (
          <div className={styles.errorBox}>
            <p className={styles.errorText} role="alert">{errorText}</p>
            <Button variant="local" size="compact" plain onClick={() => void loadPage()}>
              {copy.retry}
            </Button>
          </div>
        ) : (
          <PointsLedgerList
            entries={overview?.entries ?? []}
            hasMore={Boolean(overview?.nextCursor)}
            loadingMore={loadingMore}
            onLoadMore={() => {
              if (overview?.nextCursor) void loadPage(overview.nextCursor);
            }}
          />
        )}
      </ScrollArea>
    </DialogFrame>
  );
}
