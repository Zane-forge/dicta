import { GlassPopover } from "../../components/GlassPopover";
import { copy, errorTypeLabel } from "../../copy";
import type { ErrorDiagnosisRow, ErrorDiagnosisStats } from "../../lib/stats";
import { useAnimatedNumber, useMountReveal } from "./useAnimatedNumber";
import styles from "./StatsCards.module.css";

const TIER_CLASSES = [
  styles.barLabelTier1,
  styles.barLabelTier2,
  styles.barLabelTier3,
  styles.barLabelTier4,
  styles.barLabelTier5,
] as const;

function ErrorRowView({
  row,
  idx,
  revealed,
}: {
  row: ErrorDiagnosisRow;
  idx: number;
  revealed: boolean;
}) {
  const animatedPercent = useAnimatedNumber(row.percent);
  const label = errorTypeLabel[row.type];
  const fillClass = [
    styles.barFill,
    idx >= 3 ? styles.barFillSoft : idx >= 1 ? styles.barFillMid : "",
  ]
    .filter(Boolean)
    .join(" ");
  const labelClass = [
    styles.barLabelPill,
    styles.barLabelWide,
    TIER_CLASSES[Math.min(idx, TIER_CLASSES.length - 1)] ?? "",
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <div className={styles.barRow}>
      <span className={labelClass}>{label}</span>
      <div
        className={styles.barTrack}
        role="progressbar"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={row.percent}
      >
        <span className={fillClass} style={{ width: `${revealed ? row.percent : 0}%` }} />
      </div>
      <span className={row.count === 0 ? `${styles.barPercent} ${styles.barPercentMuted}` : styles.barPercent}>
        {Math.round(animatedPercent)}%
      </span>
    </div>
  );
}

export function ErrorDiagnosisCard({ errors }: { errors: ErrorDiagnosisStats }) {
  const revealed = useMountReveal();

  return (
    <GlassPopover padding="lg" fill>
      <section className={styles.card} aria-label={copy.statsErrorTitle}>
        <div className={styles.header}>
          <h2 className={styles.title}>{copy.statsErrorTitle}</h2>
          <span className={styles.mutedPill}>{copy.statsErrorSubtitle}</span>
        </div>

        {errors.totalErrors === 0 ? (
          <p className={styles.empty}>{copy.statsErrorEmpty}</p>
        ) : (
          <div className={styles.barList}>
            {errors.rows.map((row, idx) => (
              <ErrorRowView key={row.type} row={row} idx={idx} revealed={revealed} />
            ))}
          </div>
        )}
      </section>
    </GlassPopover>
  );
}
