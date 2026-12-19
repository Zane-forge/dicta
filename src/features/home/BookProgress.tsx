import { motionMs } from "../../lib/motion";
import { useEffect, useRef, useState } from "react";
import { GlassPopover } from "../../components/GlassPopover";
import { useVisualMode } from "../../components/VisualModeProvider";
import { ProgressMatrix, type ProgressMatrixStatus } from "../../components/ProgressMatrix";
import { copy } from "../../copy";
import type { BookProgressSummary } from "./sectionState";
import styles from "./BookProgress.module.css";

function useSmoothPercent(target: number, animate: boolean): number {
  const [shown, setShown] = useState(target);
  const shownRef = useRef(target);

  useEffect(() => {
    const from = shownRef.current;
    if (from === target) return;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (!animate || reduced) {
      shownRef.current = target;
      setShown(target);
      return;
    }
    const start = performance.now();
    const duration = motionMs("--motion-normal");
    let frame = 0;
    const step = (now: number) => {
      const t = duration > 0 ? Math.min(1, (now - start) / duration) : 1;
      const eased = 1 - (1 - t) ** 3;
      const next = Math.round(from + (target - from) * eased);
      shownRef.current = next;
      setShown(next);
      if (t < 1) frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [target, animate]);

  return shown;
}

export function BookProgress({
  summary,
  cells,
  title = copy.bookProgress,
  emptyLabel,
}: {
  summary: Pick<BookProgressSummary, "done" | "active" | "fresh" | "percent">;
  cells: readonly ProgressMatrixStatus[];
  title?: string;
  emptyLabel?: string;
}) {
  const { mode } = useVisualMode();
  const percent = useSmoothPercent(summary.percent, mode !== "minimal");

  return (
    <GlassPopover padding="lg" fill>
      <div className={styles.card}>
        <div className={styles.header}>
          <h2 className={styles.title}>{title}</h2>
          <span className={styles.percent}>{percent}%</span>
        </div>
        {cells.length > 0 ? (
          <ProgressMatrix cells={cells} />
        ) : emptyLabel ? (
          <p className={styles.empty}>{emptyLabel}</p>
        ) : null}
        <div className={styles.divider} aria-hidden />
        <div className={styles.stats}>
          <div className={styles.stat}>
            <span className={styles.value}>{summary.done}</span>
            <span className={styles.label}>{copy.progressDone}</span>
          </div>
          <div className={styles.stat}>
            <span className={styles.value}>{summary.active}</span>
            <span className={styles.label}>{copy.progressActive}</span>
          </div>
          <div className={styles.stat}>
            <span className={styles.value}>{summary.fresh}</span>
            <span className={styles.label}>{copy.progressNew}</span>
          </div>
        </div>
      </div>
    </GlassPopover>
  );
}
