import { useId, useMemo, useState } from "react";
import type {
  AdminCostApiBreakdownItem,
  AdminCostTimelineDayItem,
  AdminDailyCostResponse,
} from "../../lib/admin/api";
import styles from "./AiCostPanel.module.css";

const VIEW_W = 640;
const VIEW_H = 212;
const PAD_L = 54;
const PAD_R = 18;
const PAD_T = 18;
const PAD_B = 28;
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
  const safeMax = Math.max(0.0001, maxVal);
  const clamped = Math.max(0, Math.min(safeMax, value));
  return PAD_T + ((safeMax - clamped) / safeMax) * PLOT_H;
}

function niceUpperBound(maxVal: number): number {
  if (maxVal <= 0) return 0.5;
  const exp = Math.floor(Math.log10(maxVal));
  const base = Math.pow(10, exp);
  const norm = maxVal / base;
  const step = norm <= 1.2 ? 1.2 : norm <= 2 ? 2 : norm <= 5 ? 5 : 10;
  return step * base;
}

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

function formatCny(n: number): string {
  return `¥${n.toFixed(4)}`;
}

function formatAxisCny(n: number): string {
  if (n === 0) return "¥0";
  if (n >= 10) return `¥${n.toFixed(1)}`;
  if (n >= 0.1) return `¥${n.toFixed(2)}`;
  return `¥${n.toFixed(3)}`;
}

function formatNumber(n: number): string {
  return n.toLocaleString("zh-CN");
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function shortDayLabel(day: string): string {
  return day.length === 10 ? day.slice(5) : day;
}

function calcDeltaPct(current: number, prev: number | null): { text: string; tone: "up" | "down" | "flat" } | null {
  if (prev === null) return null;
  if (prev === 0) {
    if (current === 0) return { text: "持平 0%", tone: "flat" };
    return { text: "新增消耗", tone: "up" };
  }
  const pct = ((current - prev) / prev) * 100;
  if (Math.abs(pct) < 0.05) return { text: "持平 0%", tone: "flat" };
  return {
    text: `${pct > 0 ? "+" : ""}${pct.toFixed(1)}%`,
    tone: pct > 0 ? "up" : "down",
  };
}

function formatApiUsage(api: AdminCostApiBreakdownItem): string {
  const parts: string[] = [];
  if (api.inputTokens > 0 || api.outputTokens > 0) {
    const hitRate = api.inputTokens > 0 ? ((api.cacheHitTokens / api.inputTokens) * 100).toFixed(1) : "0.0";
    parts.push(`入 ${formatNumber(api.inputTokens)}（缓存 ${hitRate}%）/ 出 ${formatNumber(api.outputTokens)}`);
  }
  if (api.audioBytes > 0) parts.push(`音频 ${formatBytes(api.audioBytes)}`);
  if (api.images > 0) parts.push(`图片 ${formatNumber(api.images)} 张`);
  if (api.smsCount > 0) parts.push(`短信 ${formatNumber(api.smsCount)} 条`);
  return parts.length > 0 ? parts.join(" · ") : "暂无用量";
}

export function AiCostPanel({
  data,
  loading,
  error,
  rangeDays,
  onChangeRangeDays,
}: {
  data: AdminDailyCostResponse | null;
  loading: boolean;
  error: string | null;
  rangeDays: 7 | 30 | 90;
  onChangeRangeDays: (days: 7 | 30 | 90) => void;
}) {
  const [selectedDay, setSelectedDay] = useState<string>("all");
  const [chartMode, setChartMode] = useState<"daily" | "cumulative">("daily");
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);
  const gradientId = useId();

  const timeline = useMemo<AdminCostTimelineDayItem[]>(() => data?.timeline ?? [], [data]);
  const apiTotals = useMemo<AdminCostApiBreakdownItem[]>(() => data?.apiTotals ?? [], [data]);

  const effectiveSelectedDay = useMemo(() => {
    if (selectedDay === "all") return "all";
    return timeline.some((d) => d.day === selectedDay) ? selectedDay : "all";
  }, [selectedDay, timeline]);

  const selectedDayIndex = useMemo(
    () => (effectiveSelectedDay === "all" ? -1 : timeline.findIndex((d) => d.day === effectiveSelectedDay)),
    [effectiveSelectedDay, timeline],
  );

  const selectedDayItem = selectedDayIndex >= 0 ? timeline[selectedDayIndex]! : null;
  const prevDayItem = selectedDayIndex > 0 ? timeline[selectedDayIndex - 1]! : null;

  const grandTotals = data?.grandTotals;
  const totalOffPeak = grandTotals?.pricedOffPeakCny ?? data?.totals.pricedOffPeakCny ?? 0;
  const totalPeak = grandTotals?.pricedPeakCny ?? data?.totals.pricedPeakCny ?? 0;
  const totalCalls = grandTotals?.calls ?? data?.totals.calls ?? 0;
  const totalBlocked = grandTotals?.blocked ?? 0;
  const totalDaysCount = grandTotals?.days ?? timeline.length;

  const scopeOffPeak = selectedDayItem ? selectedDayItem.pricedOffPeakCny : totalOffPeak;
  const scopePeak = selectedDayItem ? selectedDayItem.pricedPeakCny : totalPeak;
  const scopeCalls = selectedDayItem ? selectedDayItem.calls : totalCalls;
  const scopeInput = selectedDayItem ? selectedDayItem.inputTokens : (grandTotals?.inputTokens ?? 0);
  const scopeHit = selectedDayItem ? selectedDayItem.cacheHitTokens : (grandTotals?.cacheHitTokens ?? 0);
  const scopeHitRate = scopeInput > 0 ? (scopeHit / scopeInput) * 100 : 0;

  const dayDelta = selectedDayItem
    ? calcDeltaPct(selectedDayItem.pricedOffPeakCny, prevDayItem ? prevDayItem.pricedOffPeakCny : null)
    : null;

  // 当前视角（总和 或 所选日）的 API 列表：选某天时也合并展示未调用的 API 或仅展示当天列表
  const scopeApis = useMemo<AdminCostApiBreakdownItem[]>(() => {
    if (!selectedDayItem) return apiTotals;
    const byId = new Map(selectedDayItem.apis.map((a) => [a.id, a]));
    return apiTotals
      .map((base) => {
        const dayApi = byId.get(base.id);
        if (dayApi) return dayApi;
        return {
          ...base,
          calls: 0,
          blocked: 0,
          inputTokens: 0,
          cacheHitTokens: 0,
          outputTokens: 0,
          audioBytes: 0,
          images: 0,
          smsCount: 0,
          pricedOffPeakCny: 0,
          pricedPeakCny: 0,
          hasUnpriced: false,
          models: [],
        };
      })
      .sort((a, b) => b.pricedOffPeakCny - a.pricedOffPeakCny || b.calls - a.calls);
  }, [apiTotals, selectedDayItem]);

  // 折线图坐标
  const seriesValues = useMemo(
    () =>
      timeline.map((pt) =>
        chartMode === "daily" ? pt.pricedOffPeakCny : pt.cumulativeOffPeakCny,
      ),
    [chartMode, timeline],
  );
  const maxY = niceUpperBound(seriesValues.reduce((m, v) => Math.max(m, v), 0));
  const yTicks = [maxY, maxY * 0.5, 0];
  const coords: PlotPoint[] = seriesValues.map((val, idx) => ({
    x: xForIndex(idx, seriesValues.length),
    y: yForValue(val, maxY),
  }));
  const linePath = buildMonotonicPath(coords);
  const baseY = PAD_T + PLOT_H;
  const areaPath =
    coords.length >= 2
      ? `${linePath} L ${coords.at(-1)!.x.toFixed(1)} ${baseY.toFixed(1)} L ${coords[0]!.x.toFixed(1)} ${baseY.toFixed(1)} Z`
      : "";

  const activeHoverIdx =
    hoveredIdx !== null && hoveredIdx >= 0 && hoveredIdx < timeline.length ? hoveredIdx : null;
  const hoverDay = activeHoverIdx !== null ? timeline[activeHoverIdx]! : null;
  const hoverPrevDay = activeHoverIdx !== null && activeHoverIdx > 0 ? timeline[activeHoverIdx - 1]! : null;
  const hoverDelta = hoverDay
    ? calcDeltaPct(hoverDay.pricedOffPeakCny, hoverPrevDay ? hoverPrevDay.pricedOffPeakCny : null)
    : null;
  const labelStride = timeline.length > 10 ? Math.ceil(timeline.length / 8) : 1;

  if (loading && !data) {
    return <div className={styles.empty}>正在加载全站 AI 成本数据…</div>;
  }

  return (
    <div className={styles.panel}>
      {error ? (
        <p className={styles.errorBanner} role="alert">
          {error}
        </p>
      ) : null}

      {/* 顶栏：视角切换（累计总和 / 按天）+ 时间范围 */}
      <div className={styles.toolbar}>
        <div className={styles.scopeControls}>
          <button
            type="button"
            className={`${styles.pillBtn} ${effectiveSelectedDay === "all" ? styles.pillBtnActive : ""}`}
            onClick={() => setSelectedDay("all")}
          >
            累计总和
          </button>
          <select
            className={styles.daySelect}
            aria-label="按天查看成本"
            value={effectiveSelectedDay}
            onChange={(e) => setSelectedDay(e.target.value)}
          >
            <option value="all">按天筛选：全部（共 {timeline.length} 天）</option>
            {[...timeline].reverse().map((d) => (
              <option key={d.day} value={d.day}>
                {d.day}（{formatCny(d.pricedOffPeakCny)} · {formatNumber(d.calls)} 次）
              </option>
            ))}
          </select>
        </div>

        <div className={styles.rangeControls} role="group" aria-label="统计范围">
          {([7, 30, 90] as const).map((daysOpt) => (
            <button
              key={daysOpt}
              type="button"
              className={`${styles.rangeBtn} ${rangeDays === daysOpt ? styles.rangeBtnActive : ""}`}
              onClick={() => onChangeRangeDays(daysOpt)}
            >
              近 {daysOpt} 天
            </button>
          ))}
        </div>
      </div>

      {/* 核心 KPI 卡片 */}
      <section className={styles.kpiGrid} aria-label="AI 成本核心指标">
        <div className={styles.kpiCard}>
          <span className={styles.kpiLabel}>全站累计预估成本</span>
          <span className={styles.kpiValue}>{formatCny(totalOffPeak)}</span>
          <span className={styles.kpiSub}>
            空闲半价 · 高峰 {formatCny(totalPeak)}（近 {rangeDays} 天）
          </span>
        </div>

        <div className={styles.kpiCard}>
          <span className={styles.kpiLabel}>
            {selectedDayItem ? `${selectedDayItem.day} 当日成本` : "日均预估成本"}
          </span>
          <div className={styles.kpiValueRow}>
            <span className={styles.kpiValue}>
              {selectedDayItem
                ? formatCny(scopeOffPeak)
                : formatCny(totalDaysCount > 0 ? totalOffPeak / totalDaysCount : 0)}
            </span>
            {dayDelta ? (
              <span
                className={`${styles.deltaBadge} ${
                  dayDelta.tone === "up"
                    ? styles.deltaUp
                    : dayDelta.tone === "down"
                      ? styles.deltaDown
                      : styles.deltaFlat
                }`}
              >
                较前日 {dayDelta.text}
              </span>
            ) : null}
          </div>
          <span className={styles.kpiSub}>
            {selectedDayItem
              ? `当日高峰 ${formatCny(scopePeak)}`
              : `有效记录覆盖 ${totalDaysCount} 天`}
          </span>
        </div>

        <div className={styles.kpiCard}>
          <span className={styles.kpiLabel}>
            {selectedDayItem ? "当日 API 调用" : "全站累计 API 调用"}
          </span>
          <span className={styles.kpiValue}>{formatNumber(scopeCalls)}</span>
          <span className={styles.kpiSub}>
            {selectedDayItem
              ? `当日活跃 ${selectedDayItem.apis.length} 个 API`
              : totalBlocked > 0
                ? `限流拦截省下 ${formatNumber(totalBlocked)} 次`
                : "包含每日生成 + 实时用户调用"}
          </span>
        </div>

        <div className={styles.kpiCard}>
          <span className={styles.kpiLabel}>Token 缓存命中率</span>
          <span className={`${styles.kpiValue} ${styles.kpiGood}`}>{scopeHitRate.toFixed(1)}%</span>
          <span className={styles.kpiSub}>
            命中 {formatNumber(scopeHit)} / {formatNumber(scopeInput)}
          </span>
        </div>
      </section>

      {/* 每日成本趋势折线图（参考统计页 GrowthTrendCard） */}
      <section className={styles.chartCard} aria-label="每日 AI 成本变化折线图">
        <div className={styles.chartHeader}>
          <div className={styles.chartTitleGroup}>
            <h2 className={styles.sectionTitle}>成本变化趋势</h2>
            <span className={styles.chartHint}>点击任意日期圆点可查看当天各 API 消耗明细</span>
          </div>
          <div className={styles.modeSwitch} role="tablist" aria-label="折线图模式">
            <button
              type="button"
              role="tab"
              aria-selected={chartMode === "daily"}
              className={`${styles.modeBtn} ${chartMode === "daily" ? styles.modeBtnActive : ""}`}
              onClick={() => setChartMode("daily")}
            >
              每日变化
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={chartMode === "cumulative"}
              className={`${styles.modeBtn} ${chartMode === "cumulative" ? styles.modeBtnActive : ""}`}
              onClick={() => setChartMode("cumulative")}
            >
              累计曲线
            </button>
          </div>
        </div>

        {timeline.length === 0 ? (
          <div className={styles.emptyChart}>暂无可绘制的成本记录（产生 API 调用后自动呈现折线图）</div>
        ) : (
          <div className={styles.chartWrap} onMouseLeave={() => setHoveredIdx(null)}>
            {hoverDay ? (
              <div className={styles.tooltip} role="status">
                <strong>{hoverDay.day}</strong>
                <span>当日 {formatCny(hoverDay.pricedOffPeakCny)}</span>
                {hoverDelta ? <span>较前日 {hoverDelta.text}</span> : null}
                <span>累计 {formatCny(hoverDay.cumulativeOffPeakCny)}</span>
                <span>{formatNumber(hoverDay.calls)} 次调用</span>
              </div>
            ) : null}

            <svg
              className={styles.chartSvg}
              viewBox={`0 0 ${VIEW_W} ${VIEW_H}`}
              role="img"
              aria-label="每日 AI 成本趋势折线图"
            >
              <defs>
                <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="var(--stats-chart-first)" stopOpacity="0.22" />
                  <stop offset="100%" stopColor="var(--stats-chart-first)" stopOpacity="0.01" />
                </linearGradient>
              </defs>

              {yTicks.map((tick, idx) => {
                const y = yForValue(tick, maxY);
                return (
                  <g key={idx}>
                    <line
                      x1={PAD_L}
                      y1={y}
                      x2={VIEW_W - PAD_R}
                      y2={y}
                      stroke="var(--stats-chart-grid)"
                      strokeDasharray={idx === 2 ? undefined : "3 4"}
                      strokeWidth="1"
                    />
                    <text x={PAD_L - 8} y={y + 3.5} textAnchor="end" className={styles.axisLabel}>
                      {formatAxisCny(tick)}
                    </text>
                  </g>
                );
              })}

              {areaPath ? <path d={areaPath} fill={`url(#${gradientId})`} /> : null}
              {linePath ? (
                <path
                  d={linePath}
                  fill="none"
                  stroke="var(--stats-chart-first)"
                  strokeWidth="2.4"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              ) : null}

              {coords.map((pt, idx) => {
                const item = timeline[idx]!;
                const isSelected = item.day === effectiveSelectedDay;
                const isHovered = idx === activeHoverIdx;
                const showLabel = idx % labelStride === 0 || idx === timeline.length - 1;
                return (
                  <g key={item.day}>
                    {(isHovered || isSelected) ? (
                      <line
                        x1={pt.x}
                        y1={PAD_T}
                        x2={pt.x}
                        y2={baseY}
                        stroke="var(--stats-chart-grid)"
                        strokeDasharray="2 3"
                        strokeWidth="1"
                      />
                    ) : null}
                    <circle
                      cx={pt.x}
                      cy={pt.y}
                      r={isSelected ? 5.5 : isHovered ? 5 : 3.5}
                      fill={isSelected ? "var(--status-correct)" : "var(--stats-chart-first)"}
                      stroke="var(--home-surface)"
                      strokeWidth="2"
                      className={styles.chartPoint}
                      onMouseEnter={() => setHoveredIdx(idx)}
                      onClick={() => setSelectedDay(isSelected ? "all" : item.day)}
                    />
                    {/* 隐形热区，方便鼠标悬停和点击 */}
                    <rect
                      x={pt.x - Math.max(14, PLOT_W / Math.max(2, timeline.length * 2))}
                      y={PAD_T}
                      width={Math.max(28, PLOT_W / Math.max(1, timeline.length))}
                      height={PLOT_H + 6}
                      fill="transparent"
                      className={styles.chartPoint}
                      onMouseEnter={() => setHoveredIdx(idx)}
                      onClick={() => setSelectedDay(isSelected ? "all" : item.day)}
                    />
                    {showLabel ? (
                      <text x={pt.x} y={VIEW_H - 8} textAnchor="middle" className={styles.axisLabel}>
                        {shortDayLabel(item.day)}
                      </text>
                    ) : null}
                  </g>
                );
              })}
            </svg>
          </div>
        )}
      </section>

      {/* 按 API 维度成本与用途外显明细 */}
      <section className={styles.apiSection} aria-label="按 API 消耗明细与用途说明">
        <div className={styles.apiHeader}>
          <div>
            <h2 className={styles.sectionTitle}>
              按 API 消耗明细（{selectedDayItem ? `${selectedDayItem.day} 当日` : `近 ${rangeDays} 天累计`}）
            </h2>
            <p className={styles.sectionSub}>
              每个 API 的实际作用、当前视角预估花费、占比与调用明细一目了然
            </p>
          </div>
          {selectedDayItem ? (
            <button type="button" className={styles.resetDayBtn} onClick={() => setSelectedDay("all")}>
              返回累计总和
            </button>
          ) : null}
        </div>

        <div className={styles.apiList}>
          {scopeApis.map((api) => {
            const sharePct =
              scopeOffPeak > 0 ? Math.min(100, (api.pricedOffPeakCny / scopeOffPeak) * 100) : 0;
            return (
              <article key={api.id} className={styles.apiCard}>
                <div className={styles.apiTop}>
                  <div className={styles.apiTitleBlock}>
                    <div className={styles.apiNameRow}>
                      <strong className={styles.apiName}>{api.title}</strong>
                      <code className={styles.envCode}>{api.envKey}</code>
                      {api.configured !== undefined ? (
                        <span
                          className={`${styles.statusPill} ${
                            api.configured ? styles.statusOn : styles.statusOff
                          }`}
                        >
                          {api.configured ? "已配置" : "未配置"}
                        </span>
                      ) : null}
                    </div>
                    <p className={styles.apiPurpose}>作用：{api.purpose}</p>
                  </div>

                  <div className={styles.apiCostBlock}>
                    <div className={styles.apiCostMain}>
                      {api.pricedOffPeakCny > 0 ? (
                        <>
                          <strong>{formatCny(api.pricedOffPeakCny)}</strong>
                          {scopeOffPeak > 0 ? (
                            <span className={styles.shareText}>占比 {sharePct.toFixed(1)}%</span>
                          ) : null}
                        </>
                      ) : api.calls > 0 ? (
                        <span className={styles.billNote}>按云账单结算</span>
                      ) : (
                        <span className={styles.zeroCost}>¥0.0000</span>
                      )}
                    </div>
                    {api.pricedPeakCny > 0 && api.pricedPeakCny !== api.pricedOffPeakCny ? (
                      <span className={styles.apiCostSub}>高峰 {formatCny(api.pricedPeakCny)}</span>
                    ) : null}
                  </div>
                </div>

                <div className={styles.shareTrack} aria-hidden="true">
                  <div className={styles.shareFill} style={{ width: `${sharePct}%` }} />
                </div>

                <div className={styles.apiFoot}>
                  <span>
                    调用 <strong>{formatNumber(api.calls)}</strong> 次
                    {api.blocked > 0 ? `（拦截 ${formatNumber(api.blocked)} 次）` : ""}
                  </span>
                  <span>{formatApiUsage(api)}</span>
                  <span className={styles.modelTags}>
                    {api.models.length > 0 ? (
                      api.models.map((m) => (
                        <span key={m} className={styles.modelTag}>
                          {m}
                        </span>
                      ))
                    ) : (
                      <span className={styles.mutedTag}>{api.unitLabel}</span>
                    )}
                  </span>
                </div>
              </article>
            );
          })}
        </div>
      </section>

      {/* 每日精选按日明细表（保留以便核对完成/审批篇数） */}
      {data && data.days.length > 0 ? (
        <section className={styles.tableCard} aria-label="每日精选按日明细">
          <h2 className={styles.sectionTitle}>每日精选按日生成明细</h2>
          <div className={styles.tableScroll}>
            <table className={styles.table}>
              <thead>
                <tr>
                  <th>日期</th>
                  <th>完成 / 通过</th>
                  <th>调用次数</th>
                  <th>输入 Token（命中率）</th>
                  <th>输出 Token</th>
                  <th>预估花费（空闲 / 高峰）</th>
                </tr>
              </thead>
              <tbody>
                {data.days.map((row) => (
                  <tr
                    key={row.day}
                    className={row.day === effectiveSelectedDay ? styles.rowSelected : undefined}
                    onClick={() => setSelectedDay(row.day === effectiveSelectedDay ? "all" : row.day)}
                  >
                    <td className={styles.mono}>{row.day}</td>
                    <td className={styles.mono}>
                      {row.completedSlots} / {row.approvedSlots}
                    </td>
                    <td className={styles.mono}>{formatNumber(row.calls)}</td>
                    <td className={styles.mono}>
                      {formatNumber(row.inputTokens)}（{row.cacheHitRate.toFixed(1)}%）
                    </td>
                    <td className={styles.mono}>{formatNumber(row.outputTokens)}</td>
                    <td className={styles.mono}>
                      <strong>{formatCny(row.pricedOffPeakCny)}</strong> / {formatCny(row.pricedPeakCny)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      ) : null}

      {data?.totals.skippedLines ? (
        <p className={styles.notice}>
          注：累计跳过 {data.totals.skippedLines} 条残缺或格式异常的调用日志记录。
        </p>
      ) : null}
    </div>
  );
}
