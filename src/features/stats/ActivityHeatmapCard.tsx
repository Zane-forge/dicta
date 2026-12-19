import { GlassPopover } from "../../components/GlassPopover";
import { copy, fillTemplate } from "../../copy";
import type { ActivityHeatmapStats, HeatmapCell } from "../../lib/stats";
import styles from "./StatsCards.module.css";

const LEVEL_CLASSES: Record<HeatmapCell["level"], string> = {
  0: styles.heatLevel0 ?? "",
  1: styles.heatLevel1 ?? "",
  2: styles.heatLevel2 ?? "",
  3: styles.heatLevel3 ?? "",
  4: styles.heatLevel4 ?? "",
};

export function ActivityHeatmapCard({ heatmap }: { heatmap: ActivityHeatmapStats }) {
  return (
    <GlassPopover padding="lg" fill>
      <section className={styles.card} aria-label={copy.statsHeatmapTitle}>
        <div className={styles.header}>
          <h2 className={styles.title}>{copy.statsHeatmapTitle}</h2>
          <span className={styles.darkPill}>
            {fillTemplate(copy.statsHeatmapStreak, { days: heatmap.streakDays })}
          </span>
        </div>

        <div className={styles.heatmapGrid} role="list" aria-label={copy.statsHeatmapTitle}>
          {heatmap.cells.map((cell) => {
            const aria = fillTemplate(copy.statsHeatmapCellAria, {
              day: cell.dayKey,
              count: cell.count,
            });
            return (
              <span
                key={cell.dayKey}
                role="listitem"
                className={`${styles.heatCell} ${LEVEL_CLASSES[cell.level]}`}
                title={aria}
                aria-label={aria}
              />
            );
          })}
        </div>

        <p className={styles.heatmapFooter}>
          {fillTemplate(copy.statsHeatmapSummary, {
            month: heatmap.monthActiveDays,
            total: heatmap.totalActiveDays,
          })}
        </p>
      </section>
    </GlassPopover>
  );
}
