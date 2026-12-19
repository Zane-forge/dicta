import { Button } from "../../components/Button";
import { copy, fillTemplate } from "../../copy";
import type { PointLedgerItem } from "../../lib/auth/types";
import styles from "./PointsModal.module.css";

function formatEntryDate(entry: PointLedgerItem): string {
  if (entry.dayKey) return entry.dayKey;
  return entry.createdAt.slice(0, 10);
}

export function PointsLedgerList({
  entries,
  hasMore,
  loadingMore,
  onLoadMore,
}: {
  entries: readonly PointLedgerItem[];
  hasMore: boolean;
  loadingMore: boolean;
  onLoadMore: () => void;
}) {
  if (!entries.length) {
    return <p className={styles.empty}>{copy.pointsLedgerEmpty}</p>;
  }

  return (
    <div className={styles.list}>
      {entries.map((entry) => (
        <div key={entry.id} className={styles.row}>
          <div className={styles.rowMain}>
            <div className={styles.rowTitleLine}>
              <span className={styles.rowTitle}>{entry.label}</span>
              {entry.isBackfill ? <span className={styles.backfillTag}>{copy.pointsBackfillTag}</span> : null}
            </div>
            <span className={styles.rowMeta}>
              {formatEntryDate(entry)}
              {entry.streakDay ? ` · ${fillTemplate(copy.pointsStreakSummary, { streak: entry.streakDay })}` : ""}
            </span>
          </div>
          <div className={styles.rowRight}>
            <span className={entry.delta >= 0 ? styles.deltaPositive : styles.deltaNegative}>
              {entry.delta >= 0 ? `+${entry.delta}` : entry.delta}
            </span>
            <span className={styles.rowMeta}>
              {fillTemplate(copy.pointsBalanceAfter, { balance: entry.balanceAfter })}
            </span>
          </div>
        </div>
      ))}
      {hasMore ? (
        <div className={styles.loadMore}>
          <Button variant="local" size="compact" plain disabled={loadingMore} onClick={onLoadMore}>
            {loadingMore ? copy.pointsLoadingMore : copy.pointsLoadMore}
          </Button>
        </div>
      ) : null}
    </div>
  );
}
