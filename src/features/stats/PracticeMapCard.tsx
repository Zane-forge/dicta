import { GlassPopover } from "../../components/GlassPopover";
import { copy } from "../../copy";
import type { PracticeMapRow } from "../../lib/stats";
import { useAnimatedNumber, useMountReveal } from "./useAnimatedNumber";
import styles from "./StatsCards.module.css";

const TIER_CLASSES = [
  styles.barLabelTier1,
  styles.barLabelTier2,
  styles.barLabelTier3,
  styles.barLabelTier4,
  styles.barLabelTier5,
] as const;

function PracticeMapRowView({
  row,
  idx,
  revealed,
}: {
  row: PracticeMapRow;
  idx: number;
  revealed: boolean;
}) {
  const animatedCount = useAnimatedNumber(row.count);
  const unlocked = row.count > 0;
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
    <div className={`${styles.barRow} ${styles.barRowWideValue}`}>
      <span className={labelClass}>{row.label}</span>
      <div
        className={styles.barTrack}
        role="progressbar"
        aria-label={row.label}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={row.percent}
      >
        <span className={fillClass} style={{ width: `${revealed ? row.percent : 0}%` }} />
      </div>
      <span className={unlocked ? styles.barPercent : `${styles.barPercent} ${styles.barPercentMuted}`}>
        {unlocked ? `${Math.round(animatedCount)}${row.unit}` : copy.statsPracticeMapUnlock}
      </span>
    </div>
  );
}

export function PracticeMapCard({ rows }: { rows: readonly PracticeMapRow[] }) {
  const revealed = useMountReveal();

  return (
    <GlassPopover padding="lg" fill>
      <section className={styles.card} aria-label={copy.statsPracticeMapTitle}>
        <div className={styles.header}>
          <h2 className={styles.title}>{copy.statsPracticeMapTitle}</h2>
          <span className={styles.mutedPill}>{copy.statsPracticeMapSubtitle}</span>
        </div>

        <div className={styles.barList}>
          {rows.map((row, idx) => (
            <PracticeMapRowView key={row.key} row={row} idx={idx} revealed={revealed} />
          ))}
        </div>
      </section>
    </GlassPopover>
  );
}
