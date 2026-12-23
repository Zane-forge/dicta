import { useEffect, useRef, useState } from "react";

function shouldSkipMotion(): boolean {
  if (typeof window === "undefined") return true;
  if (document.documentElement.dataset.visual === "minimal") return true;
  if (typeof window.matchMedia === "function") {
    return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  }
  return false;
}

/**
 * 方案三「极简丝滑」数字过渡：
 * - 首次挂载从 0 平滑滚到目标值
 * - 切换时间范围时直接从旧值平滑过渡到新值，不回退不闪屏
 * - 极简模式或系统减弱动效时直接显示最终值
 */
export function useAnimatedNumber(
  target: number,
  options: { durationMs?: number; decimals?: number } = {},
): number {
  const durationMs = options.durationMs ?? 1600;
  const decimals = options.decimals ?? 0;
  const safeTarget = Number.isFinite(target) ? target : 0;

  const [display, setDisplay] = useState<number>(() => (shouldSkipMotion() ? safeTarget : 0));
  const currentRef = useRef<number>(display);
  currentRef.current = display;

  useEffect(() => {
    if (shouldSkipMotion() || durationMs <= 0) {
      setDisplay(safeTarget);
      return;
    }

    const from = currentRef.current;
    if (Math.abs(safeTarget - from) < 1e-6) {
      setDisplay(safeTarget);
      return;
    }

    let rafId = 0;
    const startTime = performance.now();
    const factor = Math.pow(10, decimals);

    const step = (now: number) => {
      const elapsed = now - startTime;
      const t = Math.min(1, elapsed / durationMs);
      // 平缓的 easeOutQuad：避免前半段冲得太快，让数字攀升过程更从容可见
      const eased = 1 - Math.pow(1 - t, 2);
      const next = from + (safeTarget - from) * eased;
      const rounded = Math.round(next * factor) / factor;
      setDisplay(t >= 1 ? safeTarget : rounded);
      if (t < 1) {
        rafId = requestAnimationFrame(step);
      }
    };

    rafId = requestAnimationFrame(step);
    return () => cancelAnimationFrame(rafId);
  }, [safeTarget, durationMs, decimals]);

  return display;
}

/**
 * 首帧后置为 true，用于让横向进度条首次进场从 0% 顺滑拉开，
 * 后续切换时间范围时保持 true，直接从旧宽度平滑伸缩到新宽度。
 */
export function useMountReveal(): boolean {
  const [revealed, setRevealed] = useState<boolean>(() => shouldSkipMotion());

  useEffect(() => {
    if (revealed) return;
    let frame1 = 0;
    let frame2 = 0;
    frame1 = requestAnimationFrame(() => {
      frame2 = requestAnimationFrame(() => setRevealed(true));
    });
    return () => {
      cancelAnimationFrame(frame1);
      cancelAnimationFrame(frame2);
    };
  }, [revealed]);

  return revealed;
}
