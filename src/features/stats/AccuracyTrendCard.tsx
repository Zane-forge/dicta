import { useState } from "react";
import { GlassPopover } from "../../components/GlassPopover";
import { copy } from "../../copy";
import type { AccuracyTrendPoint, AccuracyTrendStats } from "../../lib/stats";
import styles from "./StatsCards.module.css";

const VIEW_W = 560;
const VIEW_H = 192;
const PAD_L = 38;
const PAD_R = 14;
const PAD_T = 12;
const PAD_B = 26;
const PLOT_W = VIEW_W - PAD_L - PAD_R;
const PLOT_H = VIEW_H - PAD_T - PAD_B;
const Y_TICKS = [100, 80, 60, 40, 20, 0] as const;

interface PlotPoint {
  x: number;
  y: number;
}

function xForIndex(index: number, total: number): number {
  if (total <= 1) return PAD_L + PLOT_W / 2;
  return PAD_L + (index / (total - 1)) * PLOT_W;
}

function yForPercent(value: number): number {
  const clamped = Math.max(0, Math.min(100, value));
  return PAD_T + ((100 - clamped) / 100) * PLOT_H;
}

/** Catmull-Rom to cubic Bézier path through valid points, clamped to [PAD_T, PAD_T + PLOT_H]. */
function buildSmoothPath(coords: readonly PlotPoint[]): string {
  if (coords.length === 0) return "";
  if (coords.length === 1) return `M ${coords[0]!.x.toFixed(1)} ${coords[0]!.y.toFixed(1)}`;

  const minY = PAD_T;
  const maxY = PAD_T + PLOT_H;
  const clampY = (y: number) => Math.max(minY, Math.min(maxY, y));

  let d = `M ${coords[0]!.x.toFixed(1)} ${coords[0]!.y.toFixed(1)}`;
  for (let i = 0; i < coords.length - 1; i += 1) {
    const p0 = coords[Math.max(0, i - 1)]!;
    const p1 = coords[i]!;
    const p2 = coords[i + 1]!;
    const p3 = coords[Math.min(coords.length - 1, i + 2)]!;

    const cp1x = p1.x + (p2.x - p0.x) / 6;
    const cp1y = clampY(p1.y + (p2.y - p0.y) / 6);
    const cp2x = p2.x - (p3.x - p1.x) / 6;
    const cp2y = clampY(p2.y - (p3.y - p1.y) / 6);
    d += ` C ${cp1x.toFixed(1)} ${cp1y.toFixed(1)}, ${cp2x.toFixed(1)} ${cp2y.toFixed(1)}, ${p2.x.toFixed(1)} ${p2.y.toFixed(1)}`;
  }
  return d;
}

function formatDelta(delta: number | null): string | null {
  if (delta === null || !Number.isFinite(delta)) return null;
  const sign = delta > 0 ? "+" : "";
  return `${sign}${delta.toFixed(1)}% ${copy.statsTrendVsPrev}`;
}

export function AccuracyTrendCard({ trend }: { trend: AccuracyTrendStats }) {
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);

  const hasData = trend.hasFirstData || trend.hasRetryData;
  const points = trend.points;

  const firstCoords: PlotPoint[] = [];
  const retryCoords: PlotPoint[] = [];
  points.forEach((pt, idx) => {
    const x = xForIndex(idx, points.length);
    if (pt.firstAccuracy !== null) firstCoords.push({ x, y: yForPercent(pt.firstAccuracy) });
    if (pt.retryAccuracy !== null) retryCoords.push({ x, y: yForPercent(pt.retryAccuracy) });
  });

  const firstPath = buildSmoothPath(firstCoords);
  const retryPath = buildSmoothPath(retryCoords);
  const deltaText = formatDelta(trend.deltaPercent);
  const deltaClass = [
    styles.kpiDelta,
    trend.deltaPercent !== null && trend.deltaPercent > 0 ? styles.kpiDeltaPositive : "",
    trend.deltaPercent !== null && trend.deltaPercent < 0 ? styles.kpiDeltaNegative : "",
  ]
    .filter(Boolean)
    .join(" ");

  const activePoint: AccuracyTrendPoint | null =
    hoveredIdx !== null && hoveredIdx >= 0 && hoveredIdx < points.length ? (points[hoveredIdx] ?? null) : null;

  // Limit visible X labels so dense 30d/all ranges never collide
  const labelStride = points.length > 9 ? 2 : 1;

  return (
    <GlassPopover padding="lg" fill>
      <section className={styles.card} aria-label={copy.statsTrendTitle}>
        <div className={styles.header}>
          <div className={styles.titleGroup}>
            <h2 className={styles.title}>{copy.statsTrendTitle}</h2>
            <span className={styles.mutedPill}>{copy.statsTrendSubtitle}</span>
          </div>
        </div>

        <div className={styles.kpiRow}>
          <div className={styles.kpiMain}>
            <span className={styles.kpiValue}>
              {trend.overallAccuracy !== null ? `${trend.overallAccuracy}%` : copy.statsNoValue}
            </span>
            {deltaText ? <span className={deltaClass}>{deltaText}</span> : null}
          </div>
          <div className={styles.legend} aria-hidden>
            <span className={styles.legendItem}>
              <span className={styles.legendDot} />
              <span>{copy.statsTrendFirstLegend}</span>
            </span>
            <span className={styles.legendItem}>
              <span className={styles.legendDash} />
              <span>{copy.statsTrendRetryLegend}</span>
            </span>
          </div>
        </div>

        <div className={styles.chartWrap} onMouseLeave={() => setHoveredIdx(null)}>
          {activePoint && (activePoint.firstAccuracy !== null || activePoint.retryAccuracy !== null) ? (
            <div className={styles.tooltip} role="status">
              <span>{activePoint.label}</span>
              {activePoint.firstAccuracy !== null ? <span>首刷 {activePoint.firstAccuracy}%</span> : null}
              {activePoint.retryAccuracy !== null ? <span>重练 {activePoint.retryAccuracy}%</span> : null}
            </div>
          ) : null}

          {!hasData ? (
            <p className={styles.empty}>{copy.statsTrendEmpty}</p>
          ) : (
            <svg
              className={styles.chartSvg}
              viewBox={`0 0 ${VIEW_W} ${VIEW_H}`}
              preserveAspectRatio="none"
              role="img"
              aria-label={copy.statsTrendTitle}
            >
              {Y_TICKS.map((tick) => {
                const y = yForPercent(tick);
                return (
                  <g key={tick}>
                    <line x1={PAD_L} y1={y} x2={VIEW_W - PAD_R} y2={y} className={styles.gridLine} />
                    <text x={PAD_L - 8} y={y + 3.5} textAnchor="end" className={styles.axisLabel}>
                      {tick}%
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

              {retryPath ? <path d={retryPath} className={styles.retryLine} /> : null}
              {firstPath ? <path d={firstPath} className={styles.firstLine} /> : null}

              {retryCoords.map((pt, i) => (
                <circle key={`r-${i}`} cx={pt.x} cy={pt.y} r={retryCoords.length === 1 ? 3.5 : 2.5} className={styles.retryPoint} />
              ))}
              {firstCoords.map((pt, i) => (
                <circle key={`f-${i}`} cx={pt.x} cy={pt.y} r={firstCoords.length === 1 ? 4 : 2.8} className={styles.firstPoint} />
              ))}

              {points.map((pt, idx) => {
                const x = xForIndex(idx, points.length);
                const showLabel = idx % labelStride === 0 || idx === points.length - 1;
                const slotW = points.length > 1 ? PLOT_W / (points.length - 1) : PLOT_W;
                return (
                  <g key={pt.dayKey}>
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
