import { Button } from "../../components/Button";
import { GlassPopover } from "../../components/GlassPopover";
import { useVisualMode } from "../../components/VisualModeProvider";
import { copy, errorTypeLabel, fillTemplate } from "../../copy";
import type { ConquestStats } from "../../lib/stats";
import { useAnimatedNumber } from "./useAnimatedNumber";
import styles from "./StatsCards.module.css";

export function ConquestCard({
  conquest,
  onConsolidate,
}: {
  conquest: ConquestStats;
  onConsolidate: (wordId: string) => void;
}) {
  const { mode } = useVisualMode();
  const isRich = mode === "rich";
  const hasAny = conquest.conqueredCount > 0 || conquest.pendingCount > 0 || conquest.retryComebackCount > 0;
  const animatedConquered = useAnimatedNumber(conquest.conqueredCount);
  const animatedComeback = useAnimatedNumber(conquest.retryComebackCount);

  return (
    <GlassPopover padding="lg" fill>
      <section className={styles.card} aria-label={copy.statsConquestTitle}>
        <div className={styles.header}>
          <h2 className={styles.title}>{copy.statsConquestTitle}</h2>
          <span className={styles.darkPill}>
            {fillTemplate(copy.statsConquestBadge, { count: Math.round(animatedConquered) })}
          </span>
        </div>

        <div className={styles.conquestSummaryRow}>
          <span className={styles.mutedPill}>
            {fillTemplate(copy.statsConquestComeback, { count: Math.round(animatedComeback) })}
          </span>
          {conquest.nextTargets.length > 0 ? (
            <span className={styles.conquestSubHint}>{copy.statsConquestNextLabel}</span>
          ) : null}
        </div>

        {!hasAny ? (
          <p className={styles.empty}>{copy.statsConquestEmpty}</p>
        ) : conquest.nextTargets.length === 0 ? (
          <p className={styles.empty}>{copy.statsConquestAllClear}</p>
        ) : (
          <div className={styles.stubbornList}>
            {conquest.nextTargets.map((item) => {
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
                    aria-label={`${copy.statsConquestAction} ${item.answer}`}
                    onClick={() => onConsolidate(item.wordId)}
                  >
                    {copy.statsConquestAction}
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
