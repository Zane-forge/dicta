import { useEffect, useRef, type MouseEvent, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { SWEEP, sweepFrom, sweepPage, warmSweep, type SweepFrom } from "./liquid-glass/glass-sweep";
import { useVisualMode } from "./VisualModeProvider";
import styles from "./SweepPage.module.css";

export type SweepPageFrom = SweepFrom;

export type SweepPagePlay = {
  /** 波从哪边来。`center` 是从触发处张开的一圈。 */
  from?: SweepPageFrom;
  /** 波揭开新画面时执行。在视图过渡里同步提交，所以新状态落在波后面。 */
  change: () => void;
  /** 波出发前要等的事。不传则只保留收拢所需的时间。 */
  work?: () => unknown;
  /** 四色，从波尾到波前。不传用水墨；`null` 才用套件原来的调色。 */
  colors?: readonly string[] | null;
  /**
   * 没有请求要等：页面一次收到底，波跟着收拢一起到满。
   * 收拢深度不少于冲击，溶解和压暗用主题切换那一档。
   */
  anticipate?: boolean;
  /** 波穿过触发器。透明玻璃若留在波外，会抠出一个页面底色的洞。 */
  cross?: boolean;
};

const INK_TOKENS = ["--sweep-ink-deep", "--sweep-ink-vivid", "--sweep-ink-light", "--sweep-ink-pale"] as const;
/** 与 tokens.css 同一套。变量读不到时仍用水墨，避免退回套件里的紫。 */
const INK_FALLBACK = ["#161616", "#3c3c3c", "#8d8d8d", "#f5f5f5"] as const;

function inkColors(): readonly string[] {
  if (typeof document === "undefined") return INK_FALLBACK;
  const style = getComputedStyle(document.documentElement);
  return INK_TOKENS.map((name, index) => {
    const value = style.getPropertyValue(name).trim();
    return /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(value) ? value : INK_FALLBACK[index];
  });
}

/** 一次收到底，并且按主题切换那一档溶解、压暗。 */
const ANTICIPATE = {
  hold: SWEEP.strike,
  soft: 1.2,
  dusk: 0.09,
} as const;

/**
 * 收拢、冲击、扫过加起来大约五秒。观察不到结束时用它放开锁，
 * 避免一次没播完的扫过把以后的点击全部吃掉。
 */
const SWEEP_LOCK_MS = 8000;

let sweeping = false;

function commit(change: () => void) {
  flushSync(change);
}

/**
 * 从某个控件播放整页玻璃扫过。返回 false 表示这次没有播
 * （极简模式不要调它；减弱动效、没有视图过渡、或已经在播）。
 * 播不了且当前没有另一场在播时，仍会执行 `change`。
 */
export function playSweepPage(control: Element, options: SweepPagePlay): boolean {
  if (sweeping || document.documentElement.hasAttribute("data-sweep")) return false;

  const origin = sweepFrom(control, options.from ?? "center");
  if (options.cross !== false) origin.under = null;

  const played = sweepPage({
    ...origin,
    colors: options.colors === undefined ? inkColors() : options.colors,
    tune: options.anticipate ? { ...ANTICIPATE } : undefined,
    work: Promise.resolve().then(() => options.work?.()),
    change: () => commit(options.change),
  });

  if (!played) {
    commit(options.change);
    return false;
  }

  sweeping = true;
  const keep = origin.keep instanceof HTMLElement ? origin.keep : null;
  let observer: MutationObserver | null = null;
  const timer = window.setTimeout(release, SWEEP_LOCK_MS);
  function release() {
    sweeping = false;
    observer?.disconnect();
    window.clearTimeout(timer);
  }
  if (keep) {
    observer = new MutationObserver(() => {
      if (!keep.inert) release();
    });
    observer.observe(keep, { attributes: true, attributeFilter: ["inert"] });
  }
  return true;
}

/**
 * 包住一个触发器。点击时播放玻璃扫过，并在波揭开时执行 `change`。
 * 极简模式不挂载玻璃，直接执行 `change`。
 */
export function SweepPage({
  from = "center",
  change,
  work,
  colors,
  anticipate = false,
  cross = true,
  children,
}: SweepPagePlay & { children: ReactNode }) {
  const { mode } = useVisualMode();
  const host = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    if (mode === "minimal") return;
    const control = host.current;
    if (!control) return;
    return warmSweep(control, from);
  }, [mode, from]);

  function onClick(event: MouseEvent<HTMLSpanElement>) {
    if (mode === "minimal") {
      commit(change);
      return;
    }
    playSweepPage(event.currentTarget, { from, change, work, colors, anticipate, cross });
  }

  return (
    <span ref={host} className={styles.host} onClick={onClick}>
      {children}
    </span>
  );
}
