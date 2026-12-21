import type { CSSProperties } from "react";
import { copy } from "../../copy";
import { formatTestLabel, isCetExam, type ExamId } from "../../lib/exam";
import type { PaperSetBookRow, QuickReserveRange } from "../../lib/preferences";
import { BookmarkIcon, CheckSmallIcon, HeadphonesSmallIcon } from "./icons";
import styles from "./ReserveTab.module.css";

function cetOrdinalLabel(test: number): string {
  const ordinals = ["", "第一套", "第二套", "第三套", "第四套"];
  return ordinals[test] ?? `第 ${test} 套`;
}

export function ReserveTab({
  exam,
  status,
  rows,
  heardSetIds,
  unheardCount,
  selectedIds,
  activeQuickRange,
  onToggleSet,
  onQuickSelect,
}: {
  exam: ExamId;
  status: "loading" | "ready" | "error";
  rows: readonly PaperSetBookRow[];
  heardSetIds: ReadonlySet<string>;
  unheardCount: number;
  selectedIds: ReadonlySet<string>;
  activeQuickRange: QuickReserveRange | null;
  onToggleSet: (paperSetId: string) => void;
  onQuickSelect: (range: QuickReserveRange) => void;
}) {
  const cet = isCetExam(exam);
  const maxCols = rows.reduce((max, row) => Math.max(max, row.sets.length), cet ? 2 : 4);
  const gridStyle = { "--reserve-cols": String(maxCols) } as CSSProperties;

  return (
    <div className={styles.wrap}>
      <div className={styles.summaryRow}>
        <p className={styles.summaryText}>
          <strong className={styles.summaryNum}>{unheardCount}</strong>{" "}
          {copy.settingsReserveUnheardUnit}{" "}
          <strong className={styles.summaryNum}>{selectedIds.size}</strong>{" "}
          {copy.settingsReserveReservedUnit}
        </p>

        <div className={styles.quickGroup} role="group" aria-label={copy.settingsTabReserve}>
          <button
            type="button"
            className={
              activeQuickRange === "1y"
                ? `${styles.quickBtn} ${styles.quickBtnOn}`
                : styles.quickBtn
            }
            aria-pressed={activeQuickRange === "1y"}
            disabled={status !== "ready" || rows.length === 0}
            onClick={() => onQuickSelect("1y")}
          >
            {copy.settingsReserveQuick1y}
          </button>
          <button
            type="button"
            className={
              activeQuickRange === "2y"
                ? `${styles.quickBtn} ${styles.quickBtnOn}`
                : styles.quickBtn
            }
            aria-pressed={activeQuickRange === "2y"}
            disabled={status !== "ready" || rows.length === 0}
            onClick={() => onQuickSelect("2y")}
          >
            {copy.settingsReserveQuick2y}
          </button>
        </div>
      </div>

      {status === "loading" ? (
        <p className={styles.empty}>{copy.settingsReserveLoading}</p>
      ) : rows.length === 0 ? (
        <p className={styles.empty}>{copy.settingsReserveEmpty}</p>
      ) : (
        <div className={styles.matrix} role="list">
          {rows.map((row) => (
            <div key={row.bookId} className={styles.bookRow} role="listitem">
              <span className={styles.bookTitle}>{row.title}</span>
              <div className={styles.cells} style={gridStyle}>
                {row.sets.map((set) => {
                  const selected = selectedIds.has(set.id);
                  const heard = heardSetIds.has(set.id);
                  const label = cet
                    ? cetOrdinalLabel(set.test)
                    : formatTestLabel({ bookId: set.bookId, exam }, set.test);
                  const cellClass = [
                    styles.cell,
                    heard ? styles.cellHeard : "",
                    selected ? styles.cellSelected : "",
                  ]
                    .filter(Boolean)
                    .join(" ");

                  return (
                    <button
                      key={set.id}
                      type="button"
                      className={cellClass}
                      aria-pressed={selected}
                      aria-label={`${row.title} ${label}${heard ? copy.settingsReserveHeardSuffix : ""}`}
                      onClick={() => onToggleSet(set.id)}
                    >
                      {selected ? (
                        <span className={styles.cellIcon} aria-hidden>
                          <CheckSmallIcon />
                        </span>
                      ) : heard ? (
                        <span className={styles.cellIcon} aria-hidden>
                          <HeadphonesSmallIcon />
                        </span>
                      ) : null}
                      <span className={styles.cellLabel}>{label}</span>
                      {selected && heard ? (
                        <span className={styles.cellSubIcon} aria-hidden>
                          <HeadphonesSmallIcon />
                        </span>
                      ) : null}
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      )}

      <p className={styles.tip}>
        <span className={styles.tipIcon} aria-hidden>
          <BookmarkIcon />
        </span>
        <span>{copy.settingsReserveFooterHint}</span>
      </p>
    </div>
  );
}
