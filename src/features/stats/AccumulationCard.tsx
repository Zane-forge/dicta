import { GlassPopover } from "../../components/GlassPopover";
import { copy } from "../../copy";
import type { AccumulationStats } from "../../lib/stats";
import styles from "./StatsCards.module.css";

export function AccumulationCard({ accumulation }: { accumulation: AccumulationStats }) {
  const rows = [
    {
      key: "intensive",
      value: accumulation.intensiveSections,
      unit: copy.statsUnitSection,
      label: copy.statsAccumulationIntensive,
    },
    {
      key: "paper",
      value: accumulation.paperQuestions,
      unit: copy.statsUnitQuestion,
      label: copy.statsAccumulationPaper,
    },
    {
      key: "stamp",
      value: accumulation.stamps,
      unit: copy.statsUnitStamp,
      label: copy.statsAccumulationStamp,
    },
  ] as const;

  return (
    <GlassPopover padding="lg" fill>
      <section className={styles.card} aria-label={copy.statsAccumulationTitle}>
        <div className={styles.header}>
          <h2 className={styles.title}>{copy.statsAccumulationTitle}</h2>
        </div>

        <div className={styles.accumList}>
          {rows.map((row) => (
            <div key={row.key} className={styles.accumRow}>
              <span className={styles.accumValueWrap}>
                <span className={styles.accumValue}>{row.value}</span>
                <span className={styles.accumUnit}>{row.unit}</span>
              </span>
              <span className={styles.accumLabel}>{row.label}</span>
            </div>
          ))}
        </div>
      </section>
    </GlassPopover>
  );
}
