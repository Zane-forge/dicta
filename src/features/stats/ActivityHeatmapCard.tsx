import { GlassPopover } from "../../components/GlassPopover";
import { copy, fillTemplate } from "../../copy";
import type { ActivityHeatmapStats, HeatmapCell } from "../../lib/stats";
import { useAnimatedNumber } from "./useAnimatedNumber";
import styles from "./StatsCards.module.css";

const LEVEL_CLASSES: Record<HeatmapCell["level"], string> = {
  0: styles.heatLevel0 ?? "",
  1: styles.heatLevel1 ?? "",
  2: styles.heatLevel2 ?? "",
  3: styles.heatLevel3 ?? "",
  4: styles.heatLevel4 ?? "",
};

export function ActivityHeatmapCard({ heatmap }: { heatmap: ActivityHeatmapStats }) {
  const isFirstDay = heatmap.totalActiveDays === 0;
  const animatedTotalDays = useAnimatedNumber(heatmap.totalActiveDays);

  return (
    <GlassPopover padding="lg" fill>
      <section className={styles.card} aria-label={copy.statsHeatmapTitle}>
        <div className={styles.header}>
          <h2 className={styles.title}>{copy.statsHeatmapTitle}</h2>
          <span className={styles.darkPill}>
            {fillTemplate(copy.statsHeatmapTotalDays, { days: Math.round(animatedTotalDays) })}
          </span>
        </div>

        <div className={styles.heatmapGrid} role="list" aria-label={copy.statsHeatmapTitle}>
          {heatmap.cells.map((cell) => {
            const highlightToday = isFirstDay && cell.isToday && cell.count === 0;
            const aria = highlightToday
              ? fillTemplate(copy.statsHeatmapTodayAria, { day: cell.dayKey })
              : fillTemplate(copy.statsHeatmapCellAria, {
                  day: cell.dayKey,
                  count: cell.count,
                });
            const cellClass = [
              styles.heatCell,
              LEVEL_CLASSES[cell.level],
              highlightToday ? styles.heatCellToday : "",
            ]
              .filter(Boolean)
              .join(" ");
            return (
              <span
                key={cell.dayKey}
                role="listitem"
                className={cellClass}
                title={aria}
                aria-label={aria}
              />
            );
          })}
        </div>

        <p className={styles.heatmapFooter}>
          {isFirstDay
            ? copy.statsHeatmapFirstDayHint
            : fillTemplate(copy.statsHeatmapSummary, {
                longest: heatmap.longestStreak,
                streak: heatmap.streakDays,
              })}
        </p>
      </section>
    </GlassPopover>
  );
}
