import { Button } from "../../components/Button";
import { GlassPopover } from "../../components/GlassPopover";
import { ProgressBar } from "../../components/ProgressBar";
import { useVisualMode } from "../../components/VisualModeProvider";
import { copy, errorTypeLabel, fillTemplate } from "../../copy";
import type { DigestionStats } from "../../lib/stats";
import styles from "./StatsCards.module.css";

export function DigestionCard({
  digestion,
  onConsolidate,
}: {
  digestion: DigestionStats;
  onConsolidate: (wordId: string) => void;
}) {
  const { mode } = useVisualMode();
  const isRich = mode === "rich";

  return (
    <GlassPopover padding="lg" fill>
      <section className={styles.card} aria-label={copy.statsDigestionTitle}>
        <div className={styles.header}>
          <h2 className={styles.title}>{copy.statsDigestionTitle}</h2>
          <span className={styles.darkPill}>
            {fillTemplate(copy.statsDigestionBadge, { percent: digestion.percent })}
          </span>
        </div>

        <ProgressBar value={digestion.percent} max={100} label={copy.statsDigestionTitle} />

        {digestion.totalCount === 0 ? (
          <p className={styles.empty}>{copy.statsDigestionEmpty}</p>
        ) : digestion.topStubborn.length === 0 ? (
          <p className={styles.empty}>{copy.statsDigestionAllMastered}</p>
        ) : (
          <div className={styles.stubbornList}>
            {digestion.topStubborn.map((item) => {
              const reasonText = item.errorTypes.map((t) => errorTypeLabel[t]).join(" / ");
              return (
                <div key={item.wordId} className={styles.stubbornRow}>
                  <div className={styles.stubbornInfo}>
                    <span className={styles.stubbornWord} title={item.answer}>
                      {item.answer}
                    </span>
                    {reasonText ? (
                      <span className={styles.stubbornMeta} title={reasonText}>
                        · {reasonText}
                      </span>
                    ) : null}
                  </div>
                  <Button
                    variant={isRich ? "local" : "accent"}
                    size="compact"
                    className={isRich ? styles.stubbornActionGlass : styles.stubbornAction}
                    aria-label={`${copy.statsDigestionAction} ${item.answer}`}
                    onClick={() => onConsolidate(item.wordId)}
                  >
                    {copy.statsDigestionAction}
                  </Button>
                </div>
              );
            })}
          </div>
        )}
      </section>
    </GlassPopover>
  );
}
