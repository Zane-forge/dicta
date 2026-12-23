import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { AppColumns } from "../../components/AppColumns";
import { FullScreenLayout } from "../../components/FullScreenLayout";
import { GlassTabs, type GlassTabOption } from "../../components/GlassTabs";
import { copy } from "../../copy";
import { HeaderAppearanceActions } from "../../features/home/AppearanceToggle";
import { Sidebar } from "../../features/home/Sidebar";
import {
  ActivityHeatmapCard,
  AssetWallCard,
  ConquestCard,
  ErrorDiagnosisCard,
  GrowthTrendCard,
  PracticeMapCard,
  useStatsData,
} from "../../features/stats";
import type { StatsRange } from "../../lib/stats";
import styles from "./StatsPage.module.css";

const RANGE_OPTIONS: readonly GlassTabOption<StatsRange>[] = [
  { value: "all", label: copy.statsRangeAll },
  { value: "30d", label: copy.statsRange30d },
  { value: "7d", label: copy.statsRange7d },
];

export function StatsPage() {
  const navigate = useNavigate();
  const [range, setRange] = useState<StatsRange>("all");
  const { snapshot, catalogError } = useStatsData(range);

  function handleConsolidate(wordId: string) {
    navigate(`/notebook?word=${encodeURIComponent(wordId)}`);
  }

  function handleStartPractice() {
    navigate("/");
  }

  return (
    <FullScreenLayout fill>
      <AppColumns
        layout="home"
        sidebar={<Sidebar current="stats" />}
        main={
          <>
            <header className={styles.header}>
              <div className={styles.titleRow}>
                <div className={styles.titleGroup}>
                  <h1 className={styles.title}>{copy.statsTitle}</h1>
                  <div className={styles.rangeSwitch}>
                    <GlassTabs
                      label={copy.statsRangeLabel}
                      options={RANGE_OPTIONS}
                      value={range}
                      onChange={setRange}
                      size="sm"
                    />
                  </div>
                </div>
                <HeaderAppearanceActions />
              </div>
              {catalogError ? <p className={styles.notice}>{copy.contentLoadFailed}</p> : null}
            </header>

            <div className={styles.mainGrid}>
              <div className={styles.trendSlot}>
                <GrowthTrendCard
                  growth={snapshot.growth}
                  range={range}
                  onStartPractice={handleStartPractice}
                />
              </div>
              <div className={styles.lowerRow}>
                <PracticeMapCard rows={snapshot.practiceMap} />
                <ErrorDiagnosisCard errors={snapshot.errors} />
              </div>
            </div>
          </>
        }
        aside={
          <>
            <ActivityHeatmapCard heatmap={snapshot.heatmap} />
            <AssetWallCard assets={snapshot.assets} />
            <ConquestCard conquest={snapshot.conquest} onConsolidate={handleConsolidate} />
          </>
        }
      />
    </FullScreenLayout>
  );
}
