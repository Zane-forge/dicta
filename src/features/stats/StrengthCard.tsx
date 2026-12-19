import { GlassPopover } from "../../components/GlassPopover";
import { copy } from "../../copy";
import type { StrengthRow } from "../../lib/stats";
import styles from "./StatsCards.module.css";

const TIER_CLASSES = [
  styles.barLabelTier1,
  styles.barLabelTier2,
  styles.barLabelTier3,
  styles.barLabelTier4,
] as const;

export function StrengthCard({ rows }: { rows: readonly StrengthRow[] }) {
  const hasAny = rows.some((row) => row.total > 0);
  const wideLabel = rows.some((row) => row.label.length >= 3);

  return (
    <GlassPopover padding="lg" fill>
      <section className={styles.card} aria-label={copy.statsStrengthTitle}>
        <div className={styles.header}>
          <h2 className={styles.title}>{copy.statsStrengthTitle}</h2>
        </div>

        {!hasAny ? (
          <p className={styles.empty}>{copy.statsStrengthEmpty}</p>
        ) : (
          <div className={styles.barList}>
            {rows.map((row, idx) => {
              const pct = row.accuracy ?? 0;
              const fillClass = [
                styles.barFill,
                pct < 55 ? styles.barFillSoft : pct < 75 ? styles.barFillMid : "",
              ]
                .filter(Boolean)
                .join(" ");
              const labelClass = [
                styles.barLabelPill,
                wideLabel ? styles.barLabelWide : "",
                TIER_CLASSES[Math.min(idx, TIER_CLASSES.length - 1)] ?? "",
              ]
                .filter(Boolean)
                .join(" ");
              return (
                <div key={row.key} className={styles.barRow}>
                  <span className={labelClass}>{row.label}</span>
                  <div
                    className={styles.barTrack}
                    role="progressbar"
                    aria-label={row.label}
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-valuenow={pct}
                  >
                    <span className={fillClass} style={{ width: `${pct}%` }} />
                  </div>
                  <span className={row.accuracy === null ? `${styles.barPercent} ${styles.barPercentMuted}` : styles.barPercent}>
                    {row.accuracy !== null ? `${row.accuracy}%` : copy.statsNoValue}
                  </span>
                </div>
              );
            })}
          </div>
        )}
      </section>
    </GlassPopover>
  );
}
