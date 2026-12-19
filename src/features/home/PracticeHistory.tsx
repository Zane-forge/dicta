import { Button } from "../../components/Button";
import { GlassPopover } from "../../components/GlassPopover";
import { copy } from "../../copy";
import styles from "./PracticeHistory.module.css";

export interface PracticeHistoryItem {
  id: string;
  book: string;
  name: string;
  detail: string;
  tone: "active" | "done";
  actionLabel: string;
  actionAria: string;
}

export function PracticeHistoryList({
  records,
  onOpen,
  emptyLabel = copy.historyEmpty,
}: {
  records: readonly PracticeHistoryItem[];
  onOpen: (id: string) => void;
  emptyLabel?: string;
}) {
  if (records.length === 0) return <p className={styles.empty}>{emptyLabel}</p>;
  return (
    <ul className={styles.list}>
      {records.map((record) => (
        <li key={record.id} className={styles.item}>
          <span className={`${styles.icon} ${record.tone === "active" ? styles.iconActive : styles.iconDone}`} aria-hidden>
            {record.tone === "active" ? "●" : "✓"}
          </span>
          <div className={styles.meta}>
            <p className={styles.book}>{record.book}</p>
            <p className={styles.name}>{record.name}</p>
            <p className={styles.detail}>{record.detail}</p>
          </div>
          <Button variant="nav" size="compact" aria-label={record.actionAria} onClick={() => onOpen(record.id)}>
            {record.actionLabel}
          </Button>
        </li>
      ))}
    </ul>
  );
}

export function PracticeHistory({
  records,
  onOpen,
  title = copy.practiceHistory,
  emptyLabel = copy.historyEmpty,
  headerAction,
}: {
  records: readonly PracticeHistoryItem[];
  onOpen: (id: string) => void;
  title?: string;
  emptyLabel?: string;
  headerAction?: { label: string; ariaLabel: string; onClick: () => void };
}) {
  return (
    <GlassPopover padding="md">
      <div className={styles.card}>
        <div className={styles.header}>
          <h2 className={styles.title}>{title}</h2>
          {headerAction ? (
            <Button variant="nav" size="compact" aria-label={headerAction.ariaLabel} onClick={headerAction.onClick}>
              {headerAction.label}
            </Button>
          ) : null}
        </div>
        <PracticeHistoryList records={records} onOpen={onOpen} emptyLabel={emptyLabel} />
      </div>
    </GlassPopover>
  );
}
