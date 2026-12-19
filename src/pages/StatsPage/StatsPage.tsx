import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { AppColumns } from "../../components/AppColumns";
import { useExam } from "../../components/ExamProvider";
import { FullScreenLayout } from "../../components/FullScreenLayout";
import { GlassTabs, type GlassTabOption } from "../../components/GlassTabs";
import { copy } from "../../copy";
import { HeaderAppearanceActions } from "../../features/home/AppearanceToggle";
import { Sidebar } from "../../features/home/Sidebar";
import {
  AccuracyTrendCard,
  AccumulationCard,
  ActivityHeatmapCard,
  DigestionCard,
  ErrorDiagnosisCard,
  StrengthCard,
  useStatsData,
} from "../../features/stats";
import type { StatsRange } from "../../lib/stats";
import styles from "./StatsPage.module.css";

const RANGE_OPTIONS: readonly GlassTabOption<StatsRange>[] = [
  { value: "7d", label: copy.statsRange7d },
  { value: "30d", label: copy.statsRange30d },
  { value: "all", label: copy.statsRangeAll },
];

export function StatsPage() {
  const navigate = useNavigate();
  const { exam } = useExam();
  const [range, setRange] = useState<StatsRange>("7d");
  const { snapshot, catalogError } = useStatsData(exam, range);

  function handleConsolidate(wordId: string) {
    navigate(`/notebook?word=${encodeURIComponent(wordId)}`);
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
                <AccuracyTrendCard trend={snapshot.trend} />
              </div>
              <div className={styles.lowerRow}>
                <StrengthCard rows={snapshot.strengths} />
                <ErrorDiagnosisCard errors={snapshot.errors} />
              </div>
            </div>
          </>
        }
        aside={
          <>
            <ActivityHeatmapCard heatmap={snapshot.heatmap} />
            <AccumulationCard accumulation={snapshot.accumulation} />
            <DigestionCard digestion={snapshot.digestion} onConsolidate={handleConsolidate} />
          </>
        }
      />
    </FullScreenLayout>
  );
}
