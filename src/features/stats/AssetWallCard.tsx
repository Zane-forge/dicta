import { GlassPopover } from "../../components/GlassPopover";
import { copy, fillTemplate } from "../../copy";
import type { AssetWallStats } from "../../lib/stats";
import { useAnimatedNumber } from "./useAnimatedNumber";
import styles from "./StatsCards.module.css";

interface AssetRowItem {
  key: string;
  value: number;
  unit: string;
  label: string;
  sub?: string;
}

function AssetRowView({ row }: { row: AssetRowItem }) {
  const animatedValue = useAnimatedNumber(row.value);

  return (
    <div className={styles.accumRow}>
      <span className={styles.accumValueWrap}>
        <span className={styles.accumValue}>{Math.round(animatedValue)}</span>
        <span className={styles.accumUnit}>{row.unit}</span>
      </span>
      <span className={styles.accumMetaCol}>
        <span className={styles.accumLabel}>{row.label}</span>
        {row.sub ? <span className={styles.accumSub}>{row.sub}</span> : null}
      </span>
    </div>
  );
}

export function AssetWallCard({ assets }: { assets: AssetWallStats }) {
  const rows: AssetRowItem[] = [
    {
      key: "conquered",
      value: assets.conqueredItems,
      unit: copy.statsUnitItem,
      label: copy.statsAssetConquered,
    },
    {
      key: "shadowing",
      value: assets.shadowingSentences,
      unit: copy.statsUnitSentence,
      label: copy.statsAssetShadowing,
      ...(assets.shadowingAttempts > 0
        ? { sub: fillTemplate(copy.statsAssetShadowingSub, { attempts: assets.shadowingAttempts }) }
        : {}),
    },
    {
      key: "review",
      value: assets.intensiveSections + assets.stamps,
      unit: copy.statsUnitItem,
      label: copy.statsAssetReview,
      ...(assets.intensiveSections > 0 || assets.stamps > 0
        ? {
            sub: fillTemplate(copy.statsAssetReviewSub, {
              sections: assets.intensiveSections,
              stamps: assets.stamps,
            }),
          }
        : {}),
    },
  ];

  if (assets.totalPoints !== null) {
    rows.push({
      key: "points",
      value: assets.totalPoints,
      unit: copy.statsUnitPoint,
      label: copy.statsAssetPoints,
    });
  }

  return (
    <GlassPopover padding="lg" fill>
      <section className={styles.card} aria-label={copy.statsAssetWallTitle}>
        <div className={styles.header}>
          <h2 className={styles.title}>{copy.statsAssetWallTitle}</h2>
        </div>

        <div className={styles.accumList}>
          {rows.map((row) => (
            <AssetRowView key={row.key} row={row} />
          ))}
        </div>
      </section>
    </GlassPopover>
  );
}
