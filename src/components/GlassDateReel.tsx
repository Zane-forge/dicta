import { useEffect, useMemo, useRef, useState } from "react";
import { copy } from "../copy";
import { Button } from "./Button";
import { GlassAnchorPopover } from "./GlassAnchorPopover";
import {
  buildMinuteOptions,
  clampDay,
  daysInMonth,
  defaultParts,
  formatReelDisplay,
  pad2,
  parseReelValue,
  serializeReelValue,
  type GlassDateReelMode,
  type ReelParts,
} from "./glassDateReelUtils";
import styles from "./GlassDateReel.module.css";

export type { GlassDateReelMode };

export interface GlassDateReelProps {
  /** 受控值：date 为 YYYY-MM-DD；time 为 HH:mm；datetime 为 YYYY-MM-DDTHH:mm；null 表示未选。 */
  value: string | null;
  onChange: (value: string | null) => void;
  label?: string;
  placeholder?: string;
  mode?: GlassDateReelMode;
  locale?: string;
  hourCycle?: 12 | 24;
  minuteStep?: number;
  minYear?: number;
  maxYear?: number;
  clearable?: boolean;
  clearLabel?: string;
  confirmLabel?: string;
  todayLabel?: string;
  align?: "start" | "center" | "end";
  disabled?: boolean;
  className?: string;
}

interface ReelOption {
  value: number;
  label: string;
}

const ITEM_HEIGHT = 36;
const VISIBLE_RADIUS = 3.2;
const WHEEL_SETTLE_MS = 110;

function prefersReducedMotion(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return false;
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function rubberBand(offset: number, min: number, max: number): number {
  if (offset < min) return min - (min - offset) * 0.32;
  if (offset > max) return max + (offset - max) * 0.32;
  return offset;
}

function CalendarIcon() {
  return (
    <svg width="1em" height="1em" viewBox="0 0 20 20" fill="none" aria-hidden>
      <rect x="3" y="4.25" width="14" height="12.75" rx="2.5" stroke="currentColor" strokeWidth="1.5" />
      <path d="M3 8.25h14M6.75 2.75v2.75M13.25 2.75v2.75" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
    </svg>
  );
}

/**
 * 惯性物理滚轮列：
 * - 拖拽与触控板/鼠标滚轮均驱动连续浮点偏移（offset），60/120fps 直接写 DOM transform；
 * - 松手后带阻尼滑行惯性 + 边缘橡皮筋回弹 + 弹簧吸附至最近整格；
 * - 实时 3D 圆柱投影（位移、倾角、缩放与透明度连续过渡）。
 */
function ReelColumn({
  ariaLabel,
  options,
  value,
  onChange,
}: {
  ariaLabel: string;
  options: readonly ReelOption[];
  value: number;
  onChange: (next: number) => void;
}) {
  const columnRef = useRef<HTMLDivElement>(null);
  const itemRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const onChangeRef = useRef(onChange);
  const optionsRef = useRef(options);
  onChangeRef.current = onChange;
  optionsRef.current = options;

  const selectedIndex = Math.max(
    0,
    options.findIndex((opt) => opt.value === value),
  );

  const physics = useRef({
    offset: selectedIndex,
    velocity: 0, // items / second
    target: null as number | null,
    dragging: false,
    pointerId: -1,
    lastY: 0,
    lastTime: 0,
    dragDistance: 0,
    rafId: 0,
    lastFrameTime: 0,
    wheelTimer: 0,
    lastEmittedIndex: selectedIndex,
  });

  function renderFrame() {
    const p = physics.current;
    const reduced = prefersReducedMotion();
    const list = itemRefs.current;
    const count = optionsRef.current.length;
    const nearest = Math.min(count - 1, Math.max(0, Math.round(p.offset)));

    for (let i = 0; i < count; i += 1) {
      const node = list[i];
      if (!node) continue;
      const dist = i - p.offset;
      const absDist = Math.abs(dist);
      if (absDist > VISIBLE_RADIUS) {
        node.style.opacity = "0";
        node.style.pointerEvents = "none";
        node.style.transform = `translate3d(0, ${dist * ITEM_HEIGHT}px, 0)`;
        continue;
      }

      if (reduced) {
        node.style.opacity = absDist < 0.5 ? "1" : absDist < 1.5 ? "0.65" : "0.35";
        node.style.transform = `translate3d(0, ${dist * ITEM_HEIGHT}px, 0)`;
      } else {
        const angleRad = dist * 0.34;
        const y = Math.sin(angleRad) * (ITEM_HEIGHT / 0.34);
        const rotateX = -dist * 19;
        const scale = Math.max(0.78, 1 - absDist * 0.075);
        const opacity = Math.max(0, 1 - absDist * 0.32);
        node.style.opacity = opacity.toFixed(3);
        node.style.transform = `translate3d(0, ${y.toFixed(2)}px, 0) rotateX(${rotateX.toFixed(1)}deg) scale(${scale.toFixed(3)})`;
      }
      node.style.pointerEvents = "auto";
      node.dataset.active = i === nearest ? "true" : "false";
    }
  }

  function emitIfChanged(index: number) {
    const p = physics.current;
    const opts = optionsRef.current;
    const clamped = Math.min(opts.length - 1, Math.max(0, index));
    if (clamped !== p.lastEmittedIndex) {
      p.lastEmittedIndex = clamped;
      const opt = opts[clamped];
      if (opt) onChangeRef.current(opt.value);
    }
  }

  function step(now: number) {
    const p = physics.current;
    const maxIdx = Math.max(0, optionsRef.current.length - 1);
    const dt = p.lastFrameTime ? Math.min(0.05, (now - p.lastFrameTime) / 1000) : 1 / 60;
    p.lastFrameTime = now;

    if (p.dragging) {
      renderFrame();
      p.rafId = 0;
      return;
    }

    if (prefersReducedMotion()) {
      const dest = p.target !== null ? p.target : Math.min(maxIdx, Math.max(0, Math.round(p.offset)));
      p.offset = dest;
      p.velocity = 0;
      p.target = null;
      renderFrame();
      emitIfChanged(dest);
      p.rafId = 0;
      return;
    }

    if (p.target !== null) {
      // 弹簧吸附至目标格（临界微欠阻尼，带柔和到位手感）
      const stiffness = 170;
      const damping = 22;
      const displacement = p.target - p.offset;
      const accel = displacement * stiffness - p.velocity * damping;
      p.velocity += accel * dt;
      p.offset += p.velocity * dt;

      if (Math.abs(displacement) < 0.004 && Math.abs(p.velocity) < 0.04) {
        p.offset = p.target;
        p.velocity = 0;
        const snapped = p.target;
        p.target = null;
        renderFrame();
        emitIfChanged(snapped);
        p.rafId = 0;
        return;
      }
      renderFrame();
      emitIfChanged(Math.round(p.offset));
      p.rafId = requestAnimationFrame(step);
      return;
    }

    // 自由惯性滑行阶段
    const friction = Math.pow(0.06, dt); // 每秒自然衰减至 6%，流畅但不拖沓
    p.offset += p.velocity * dt;
    p.velocity *= friction;

    // 越界立即交由回弹弹簧拉回边界
    if (p.offset < 0) {
      p.target = 0;
      p.velocity *= 0.35;
    } else if (p.offset > maxIdx) {
      p.target = maxIdx;
      p.velocity *= 0.35;
    } else if (Math.abs(p.velocity) < 0.75) {
      // 速度降到阈值以下，按当前余速预测落点并弹簧吸附
      const projected = Math.round(p.offset + p.velocity * 0.08);
      p.target = Math.min(maxIdx, Math.max(0, projected));
    }

    renderFrame();
    emitIfChanged(Math.round(p.offset));
    p.rafId = requestAnimationFrame(step);
  }

  function ensureRunning() {
    const p = physics.current;
    if (p.rafId === 0) {
      p.lastFrameTime = 0;
      p.rafId = requestAnimationFrame(step);
    }
  }

  // 外部受控值或选项数量变化时（如点“今天”或切月份），平滑弹簧过渡过去
  useEffect(() => {
    const p = physics.current;
    const maxIdx = Math.max(0, options.length - 1);
    const clamped = Math.min(maxIdx, Math.max(0, selectedIndex));
    p.lastEmittedIndex = clamped;
    if (!p.dragging && Math.abs(p.offset - clamped) > 0.01) {
      p.target = clamped;
      ensureRunning();
    } else {
      p.offset = clamped;
      renderFrame();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedIndex, options.length]);

  // 初次挂载渲染 & 非被动 wheel 监听（拦截滚轮并施加惯性）
  useEffect(() => {
    renderFrame();
    const el = columnRef.current;
    if (!el) return;

    const handleWheel = (event: WheelEvent) => {
      event.preventDefault();
      event.stopPropagation();
      const p = physics.current;
      const maxIdx = Math.max(0, optionsRef.current.length - 1);
      const deltaItems = event.deltaY / ITEM_HEIGHT;

      p.target = null;
      const nextRaw = p.offset + deltaItems * 0.65;
      p.offset = rubberBand(nextRaw, 0, maxIdx);
      // 注入与滚轮方向一致的惯性速度
      p.velocity = Math.max(-28, Math.min(28, p.velocity * 0.45 + deltaItems * 7.5));
      renderFrame();
      emitIfChanged(Math.round(p.offset));

      if (p.wheelTimer) window.clearTimeout(p.wheelTimer);
      p.wheelTimer = window.setTimeout(() => {
        p.wheelTimer = 0;
        ensureRunning();
      }, WHEEL_SETTLE_MS);
    };

    el.addEventListener("wheel", handleWheel, { passive: false });
    return () => {
      el.removeEventListener("wheel", handleWheel);
      const p = physics.current;
      if (p.rafId) cancelAnimationFrame(p.rafId);
      if (p.wheelTimer) window.clearTimeout(p.wheelTimer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function handlePointerDown(event: React.PointerEvent<HTMLDivElement>) {
    if (event.button !== 0) return;
    const p = physics.current;
    if (p.rafId) {
      cancelAnimationFrame(p.rafId);
      p.rafId = 0;
    }
    if (p.wheelTimer) {
      window.clearTimeout(p.wheelTimer);
      p.wheelTimer = 0;
    }
    p.dragging = true;
    p.pointerId = event.pointerId;
    p.lastY = event.clientY;
    p.lastTime = performance.now();
    p.dragDistance = 0;
    p.velocity = 0;
    p.target = null;
    event.currentTarget.setPointerCapture(event.pointerId);
  }

  function handlePointerMove(event: React.PointerEvent<HTMLDivElement>) {
    const p = physics.current;
    if (!p.dragging || event.pointerId !== p.pointerId) return;
    const now = performance.now();
    const dy = event.clientY - p.lastY;
    const dt = Math.max(0.004, (now - p.lastTime) / 1000);
    p.dragDistance += Math.abs(dy);
    p.lastY = event.clientY;
    p.lastTime = now;

    const maxIdx = Math.max(0, optionsRef.current.length - 1);
    const deltaItems = -dy / ITEM_HEIGHT;
    const rawNext = p.offset + deltaItems;
    p.offset =
      rawNext < 0 || rawNext > maxIdx
        ? p.offset + deltaItems * 0.32
        : rawNext;

    const instVel = deltaItems / dt;
    p.velocity = p.velocity * 0.6 + instVel * 0.4;
    renderFrame();
    emitIfChanged(Math.round(p.offset));
  }

  function finishDrag(event: React.PointerEvent<HTMLDivElement>) {
    const p = physics.current;
    if (!p.dragging || event.pointerId !== p.pointerId) return;
    p.dragging = false;
    p.pointerId = -1;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }

    const maxIdx = Math.max(0, optionsRef.current.length - 1);
    // 轻点某一项：直接弹簧过渡到该项
    if (p.dragDistance < 5) {
      const hit = (event.target as HTMLElement | null)?.closest<HTMLButtonElement>("[data-reel-index]");
      if (hit) {
        const idx = Number(hit.dataset.reelIndex);
        if (Number.isInteger(idx)) {
          p.velocity = 0;
          p.target = Math.min(maxIdx, Math.max(0, idx));
          ensureRunning();
          return;
        }
      }
    }

    // 限制极端甩动速度，松手后自然滑行再吸附
    p.velocity = Math.max(-36, Math.min(36, p.velocity));
    if (p.offset < 0) {
      p.target = 0;
    } else if (p.offset > maxIdx) {
      p.target = maxIdx;
    } else if (Math.abs(p.velocity) < 0.8) {
      p.target = Math.min(maxIdx, Math.max(0, Math.round(p.offset)));
    }
    ensureRunning();
  }

  return (
    <div
      ref={columnRef}
      className={styles.column}
      role="listbox"
      aria-label={ariaLabel}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={finishDrag}
      onPointerCancel={finishDrag}
    >
      <div className={styles.drum}>
        {options.map((opt, index) => (
          <button
            key={opt.value}
            ref={(el) => {
              itemRefs.current[index] = el;
            }}
            type="button"
            role="option"
            aria-selected={index === selectedIndex}
            data-reel-index={index}
            data-active={index === selectedIndex ? "true" : "false"}
            className={styles.item}
            onClick={(e) => {
              // 仅处理键盘回车等非指针触发
              if (e.detail === 0) {
                physics.current.velocity = 0;
                physics.current.target = index;
                ensureRunning();
              }
            }}
          >
            {opt.label}
          </button>
        ))}
      </div>
    </div>
  );
}

/**
 * 可复用惯性滚轮日期/时间选择器：
 * 支持 date / time / datetime 三种模式，拖拽与滚轮具备自然阻尼惯性、边缘回弹和弹簧吸附。
 */
export function GlassDateReel({
  value,
  onChange,
  label = copy.settingsExamDateLabel,
  placeholder = copy.settingsExamDatePlaceholder,
  mode = "date",
  locale = "zh-CN",
  hourCycle = 24,
  minuteStep = 1,
  minYear,
  maxYear,
  clearable = true,
  clearLabel = copy.settingsExamDateClear,
  confirmLabel = copy.settingsExamDateConfirm,
  todayLabel = copy.settingsExamDateToday,
  align = "end",
  disabled = false,
  className = "",
}: GlassDateReelProps) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<ReelParts>(() =>
    parseReelValue(value, mode, new Date(), minuteStep),
  );

  const isZh = locale.toLowerCase().startsWith("zh");
  const currentYear = new Date().getFullYear();
  const startYear = minYear ?? currentYear - 1;
  const endYear = maxYear ?? currentYear + 4;

  const yearOptions = useMemo<ReelOption[]>(() => {
    const out: ReelOption[] = [];
    for (let y = startYear; y <= endYear; y += 1) {
      out.push({ value: y, label: isZh ? `${y}年` : String(y) });
    }
    return out;
  }, [startYear, endYear, isZh]);

  const monthOptions = useMemo<ReelOption[]>(() => {
    return Array.from({ length: 12 }, (_, i) => {
      const m = i + 1;
      return { value: m, label: isZh ? `${m}月` : pad2(m) };
    });
  }, [isZh]);

  const dayOptions = useMemo<ReelOption[]>(() => {
    const total = daysInMonth(draft.year, draft.month);
    return Array.from({ length: total }, (_, i) => {
      const d = i + 1;
      return { value: d, label: isZh ? `${d}日` : pad2(d) };
    });
  }, [draft.year, draft.month, isZh]);

  const hourOptions = useMemo<ReelOption[]>(() => {
    return Array.from({ length: 24 }, (_, h) => {
      if (hourCycle === 12) {
        const suffix = h < 12 ? "AM" : "PM";
        const display = h % 12 === 0 ? 12 : h % 12;
        return { value: h, label: `${display} ${suffix}` };
      }
      return { value: h, label: isZh ? `${pad2(h)}时` : pad2(h) };
    });
  }, [hourCycle, isZh]);

  const minuteOptions = useMemo<ReelOption[]>(() => {
    return buildMinuteOptions(minuteStep).map((m) => ({
      value: m,
      label: isZh ? `${pad2(m)}分` : pad2(m),
    }));
  }, [minuteStep, isZh]);

  function handleOpenChange(nextOpen: boolean) {
    if (disabled && nextOpen) return;
    if (nextOpen) {
      setDraft(parseReelValue(value, mode, new Date(), minuteStep));
    }
    setOpen(nextOpen);
  }

  function updateDraft(patch: Partial<ReelParts>) {
    setDraft((prev) => {
      const year = patch.year ?? prev.year;
      const month = patch.month ?? prev.month;
      const day = clampDay(year, month, patch.day ?? prev.day);
      return {
        year,
        month,
        day,
        hour: patch.hour ?? prev.hour,
        minute: patch.minute ?? prev.minute,
      };
    });
  }

  const display = formatReelDisplay(value, mode, locale);
  const showDate = mode === "date" || mode === "datetime";
  const showTime = mode === "time" || mode === "datetime";

  return (
    <div className={`${styles.host} ${className}`.trim()}>
      <GlassAnchorPopover
        label={label}
        ariaLabel={label}
        align={align}
        side="bottom"
        open={open}
        onOpenChange={handleOpenChange}
        triggerClassName={styles.trigger}
        panelClassName={mode === "datetime" ? `${styles.panel} ${styles.panelWide}` : styles.panel}
        triggerContent={
          <span className={styles.triggerInner}>
            <span className={display ? styles.valueText : styles.placeholderText}>
              {display ?? placeholder}
            </span>
            <span className={styles.triggerIcon} aria-hidden>
              <CalendarIcon />
            </span>
          </span>
        }
      >
        <div className={styles.popoverBody}>
          <div className={styles.reelViewport}>
            <div className={styles.lensBand} aria-hidden />
            <div className={styles.columns}>
              {showDate ? (
                <>
                  <ReelColumn
                    ariaLabel="年"
                    options={yearOptions}
                    value={draft.year}
                    onChange={(year) => updateDraft({ year })}
                  />
                  <ReelColumn
                    ariaLabel="月"
                    options={monthOptions}
                    value={draft.month}
                    onChange={(month) => updateDraft({ month })}
                  />
                  <ReelColumn
                    ariaLabel="日"
                    options={dayOptions}
                    value={draft.day}
                    onChange={(day) => updateDraft({ day })}
                  />
                </>
              ) : null}
              {showTime ? (
                <>
                  <ReelColumn
                    ariaLabel="时"
                    options={hourOptions}
                    value={draft.hour}
                    onChange={(hour) => updateDraft({ hour })}
                  />
                  <ReelColumn
                    ariaLabel="分"
                    options={minuteOptions}
                    value={draft.minute}
                    onChange={(minute) => updateDraft({ minute })}
                  />
                </>
              ) : null}
            </div>
          </div>

          <div className={styles.footer}>
            <div className={styles.footerLeft}>
              {clearable && value !== null ? (
                <button
                  type="button"
                  className={styles.linkBtn}
                  onClick={() => {
                    onChange(null);
                    setOpen(false);
                  }}
                >
                  {clearLabel}
                </button>
              ) : null}
              <button
                type="button"
                className={styles.linkBtn}
                onClick={() => setDraft(defaultParts(new Date(), minuteStep))}
              >
                {todayLabel}
              </button>
            </div>
            <Button
              variant="accent"
              size="compact"
              onClick={() => {
                onChange(serializeReelValue(draft, mode));
                setOpen(false);
              }}
            >
              {confirmLabel}
            </Button>
          </div>
        </div>
      </GlassAnchorPopover>
    </div>
  );
}
