import { useId, useState } from "react";
import { Button } from "../../components/Button";
import { GlassPopover } from "../../components/GlassPopover";
import { useVisualMode } from "../../components/VisualModeProvider";
import { copy, fillTemplate } from "../../copy";
import type { GrowthTrendPoint, GrowthTrendStats, StatsRange } from "../../lib/stats";
import { useAnimatedNumber } from "./useAnimatedNumber";
import styles from "./StatsCards.module.css";

const VIEW_W = 560;
const VIEW_H = 192;
const PAD_L = 42;
const PAD_R = 14;
const PAD_T = 14;
const PAD_B = 26;
const PLOT_W = VIEW_W - PAD_L - PAD_R;
const PLOT_H = VIEW_H - PAD_T - PAD_B;

interface PlotPoint {
  x: number;
  y: number;
}

function xForIndex(index: number, total: number): number {
  if (total <= 1) return PAD_L + PLOT_W / 2;
  return PAD_L + (index / (total - 1)) * PLOT_W;
}

function yForValue(value: number, maxVal: number): number {
  const safeMax = Math.max(1, maxVal);
  const clamped = Math.max(0, Math.min(safeMax, value));
  return PAD_T + ((safeMax - clamped) / safeMax) * PLOT_H;
}

function niceUpperBound(maxVal: number): number {
  if (maxVal <= 5) return 5;
  if (maxVal <= 10) return 10;
  if (maxVal <= 20) return 20;
  if (maxVal <= 30) return 30;
  if (maxVal <= 60) return 60;
  const magnitude = Math.pow(10, Math.floor(Math.log10(maxVal)));
  return Math.ceil(maxVal / (magnitude / 2)) * (magnitude / 2);
}

/** 单调平滑折线，控制点严格钳制在相邻两点 Y 值之间，保证曲线绝不出现视觉向下凹陷。 */
function buildMonotonicPath(coords: readonly PlotPoint[]): string {
  if (coords.length === 0) return "";
  if (coords.length === 1) return `M ${coords[0]!.x.toFixed(1)} ${coords[0]!.y.toFixed(1)}`;
  let d = `M ${coords[0]!.x.toFixed(1)} ${coords[0]!.y.toFixed(1)}`;
  for (let i = 0; i < coords.length - 1; i += 1) {
    const p1 = coords[i]!;
    const p2 = coords[i + 1]!;
    const midX = ((p1.x + p2.x) / 2).toFixed(1);
    d += ` C ${midX} ${p1.y.toFixed(1)}, ${midX} ${p2.y.toFixed(1)}, ${p2.x.toFixed(1)} ${p2.y.toFixed(1)}`;
  }
  return d;
}

export function GrowthTrendCard({
  growth,
  range,
  onStartPractice,
}: {
  growth: GrowthTrendStats;
  range: StatsRange;
  onStartPractice: () => void;
}) {
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);
  const gradientId = useId();
  const { mode } = useVisualMode();
  const isRich = mode === "rich";

  const useHours = growth.totalMinutes >= 120;
  const targetHeroNum = useHours
    ? Math.round((growth.totalMinutes / 60) * 10) / 10
    : growth.totalMinutes;
  const animatedHeroNum = useAnimatedNumber(targetHeroNum, {
    durationMs: 1700,
    decimals: useHours ? 1 : 0,
  });
  const animatedActivities = useAnimatedNumber(growth.totalActivities, { durationMs: 1700 });

  const hero = {
    value: useHours
      ? animatedHeroNum.toFixed(targetHeroNum % 1 === 0 ? 0 : 1)
      : String(Math.round(animatedHeroNum)),
    unit: useHours ? copy.statsGrowthUnitHour : copy.statsGrowthUnitMin,
  };
  const subtitle = range === "all" ? copy.statsGrowthSubtitleAll : copy.statsGrowthSubtitleRange;
  const activityMeta = fillTemplate(
    range === "all" ? copy.statsGrowthActivitiesAll : copy.statsGrowthActivitiesRange,
    { count: Math.round(animatedActivities) },
  );

  const points = growth.points;
  const maxYValue = niceUpperBound(
    points.reduce((max, pt) => Math.max(max, pt.cumulativeMinutes), 0),
  );
  const yTicks = [maxYValue, Math.round(maxYValue * 0.5), 0];

  const coords: PlotPoint[] = points.map((pt, idx) => ({
    x: xForIndex(idx, points.length),
    y: yForValue(pt.cumulativeMinutes, maxYValue),
  }));
  const linePath = buildMonotonicPath(coords);
  const baseY = PAD_T + PLOT_H;
  const areaPath =
    coords.length >= 2
      ? `${linePath} L ${coords.at(-1)!.x.toFixed(1)} ${baseY.toFixed(1)} L ${coords[0]!.x.toFixed(1)} ${baseY.toFixed(1)} Z`
      : "";

  const activePoint: GrowthTrendPoint | null =
    hoveredIdx !== null && hoveredIdx >= 0 && hoveredIdx < points.length ? (points[hoveredIdx] ?? null) : null;
  const labelStride = points.length > 9 ? 2 : 1;

  // 新用户起步示意虚线（明确标记预览态，不伪造数据）
  const previewCoords: PlotPoint[] = [
    { x: PAD_L, y: PAD_T + PLOT_H * 0.88 },
    { x: PAD_L + PLOT_W * 0.25, y: PAD_T + PLOT_H * 0.72 },
    { x: PAD_L + PLOT_W * 0.5, y: PAD_T + PLOT_H * 0.54 },
    { x: PAD_L + PLOT_W * 0.75, y: PAD_T + PLOT_H * 0.34 },
    { x: PAD_L + PLOT_W, y: PAD_T + PLOT_H * 0.14 },
  ];
  const previewPath = buildMonotonicPath(previewCoords);

  return (
    <GlassPopover padding="lg" fill>
      <section className={styles.card} aria-label={copy.statsGrowthTitle}>
        <div className={styles.header}>
          <div className={styles.titleGroup}>
            <h2 className={styles.title}>{copy.statsGrowthTitle}</h2>
            <span className={styles.mutedPill}>{subtitle}</span>
          </div>
          {growth.hasData ? (
            <div className={styles.legend} aria-hidden>
              <span className={styles.legendItem}>
                <span className={styles.legendDot} />
                <span>{copy.statsGrowthLegend}</span>
              </span>
            </div>
          ) : null}
        </div>

        <div className={styles.kpiRow}>
          <div className={styles.kpiMain}>
            <span className={styles.kpiValue}>{hero.value}</span>
            <span className={styles.kpiUnit}>{hero.unit}</span>
            {growth.hasData ? (
              <span className={`${styles.kpiDelta} ${styles.kpiDeltaPositive}`}>{activityMeta}</span>
            ) : null}
          </div>
        </div>

        <div className={styles.chartWrap} onMouseLeave={() => setHoveredIdx(null)}>
          {activePoint ? (
            <div className={styles.tooltip} role="status">
              <span>{activePoint.label}</span>
              <span>累计 {activePoint.cumulativeMinutes} 分钟</span>
              {activePoint.dailyMinutes > 0 ? <span>当日 +{activePoint.dailyMinutes} 分钟</span> : null}
            </div>
          ) : null}

          {!growth.hasData ? (
            <div className={styles.previewWrap}>
              <svg
                className={styles.previewSvg}
                viewBox={`0 0 ${VIEW_W} ${VIEW_H}`}
                preserveAspectRatio="none"
                aria-hidden
              >
                <line x1={PAD_L} y1={PAD_T + PLOT_H} x2={VIEW_W - PAD_R} y2={PAD_T + PLOT_H} className={styles.gridLine} />
                <line x1={PAD_L} y1={PAD_T + PLOT_H * 0.5} x2={VIEW_W - PAD_R} y2={PAD_T + PLOT_H * 0.5} className={styles.gridLine} />
                <path d={previewPath} className={styles.previewLine} />
                <circle
                  cx={previewCoords[0]!.x}
                  cy={previewCoords[0]!.y}
                  r={4}
                  className={styles.firstPoint}
                />
              </svg>
              <div className={styles.previewOverlay}>
                <p className={styles.previewHint}>{copy.statsGrowthPreviewHint}</p>
                <Button
                  variant={isRich ? "local" : "accent"}
                  size="compact"
                  onClick={onStartPractice}
                >
                  {copy.statsGrowthStartAction}
                </Button>
              </div>
            </div>
          ) : (
            <svg
              className={styles.chartSvg}
              viewBox={`0 0 ${VIEW_W} ${VIEW_H}`}
              preserveAspectRatio="none"
              role="img"
              aria-label={copy.statsGrowthTitle}
            >
              <defs>
                <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="var(--stats-chart-first)" stopOpacity="0.22" />
                  <stop offset="100%" stopColor="var(--stats-chart-first)" stopOpacity="0.01" />
                </linearGradient>
              </defs>

              {yTicks.map((tick) => {
                const y = yForValue(tick, maxYValue);
                return (
                  <g key={tick}>
                    <line x1={PAD_L} y1={y} x2={VIEW_W - PAD_R} y2={y} className={styles.gridLine} />
                    <text x={PAD_L - 8} y={y + 3.5} textAnchor="end" className={styles.axisLabel}>
                      {tick}m
                    </text>
                  </g>
                );
              })}

              {hoveredIdx !== null && hoveredIdx < points.length ? (
                <line
                  x1={xForIndex(hoveredIdx, points.length)}
                  y1={PAD_T}
                  x2={xForIndex(hoveredIdx, points.length)}
                  y2={PAD_T + PLOT_H}
                  className={styles.hoverGuide}
                />
              ) : null}

              {areaPath ? (
                <path
                  key={`area-${range}-${points.length}`}
                  d={areaPath}
                  fill={`url(#${gradientId})`}
                  className={styles.growthAreaAnimated}
                />
              ) : null}
              {linePath ? (
                <path
                  key={`line-${range}-${points.length}`}
                  d={linePath}
                  pathLength={1}
                  className={`${styles.firstLine} ${styles.growthLineAnimated}`}
                />
              ) : null}

              {coords.map((pt, i) => (
                <circle
                  key={`g-${range}-${i}`}
                  cx={pt.x}
                  cy={pt.y}
                  r={hoveredIdx === i ? 4.2 : coords.length <= 2 ? 3.5 : 2.6}
                  className={`${styles.firstPoint} ${styles.growthPointAnimated}`}
                />
              ))}

              {points.map((pt, idx) => {
                const x = xForIndex(idx, points.length);
                const showLabel = idx % labelStride === 0 || idx === points.length - 1;
                const slotW = points.length > 1 ? PLOT_W / (points.length - 1) : PLOT_W;
                return (
                  <g key={`${pt.dayKey}-${idx}`}>
                    {showLabel ? (
                      <text x={x} y={VIEW_H - 6} textAnchor="middle" className={styles.axisLabel}>
                        {pt.label}
                      </text>
                    ) : null}
                    <rect
                      x={Math.max(PAD_L, x - slotW / 2)}
                      y={PAD_T}
                      width={slotW}
                      height={PLOT_H}
                      className={styles.hitArea}
                      onMouseEnter={() => setHoveredIdx(idx)}
                      onFocus={() => setHoveredIdx(idx)}
                    />
                  </g>
                );
              })}
            </svg>
          )}
        </div>
      </section>
    </GlassPopover>
  );
}
