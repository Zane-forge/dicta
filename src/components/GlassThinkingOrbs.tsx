import { useEffect, useRef } from "react";
import { GlassLayer } from "./liquid-glass/glass-layer";
import { createOrbRenderer, scheduleOrb, type ThinkingOrbState } from "./liquid-glass/thinking-orbs";
import { MarqueeText } from "./MarqueeText";
import { useVisualMode } from "./VisualModeProvider";
import styles from "./GlassThinkingOrbs.module.css";

export type { ThinkingOrbState };

export function GlassThinkingOrbs({
  state,
  label,
  speed = 1,
  paused = false,
  fullWidth = false,
  onClick,
  ariaLabel,
}: {
  state: ThinkingOrbState;
  label: string;
  speed?: number;
  paused?: boolean;
  fullWidth?: boolean;
  onClick?: () => void;
  ariaLabel?: string;
}) {
  const { mode } = useVisualMode();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const textRef = useRef<HTMLSpanElement>(null);
  const stateRef = useRef(state);
  const speedRef = useRef(speed);
  const pausedRef = useRef(paused);
  stateRef.current = state;
  speedRef.current = speed;
  pausedRef.current = paused;
  const glass = mode === "rich";

  useEffect(() => {
    const canvas = canvasRef.current;
    const context = canvas?.getContext("2d");
    if (!canvas || !context) return;
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    let renderer = createOrbRenderer(context, 32);
    let time = 0;
    let last = performance.now();
    let sweeping = false;
    let visible = true;

    function measure() {
      const px = canvas!.getBoundingClientRect().width || 32;
      canvas!.width = canvas!.height = Math.round(px * Math.min(3, Math.max(2, window.devicePixelRatio || 1)));
      return px;
    }

    function tick(now: number) {
      const delta = Math.max(0, Math.min(0.08, (now - last) / 1000));
      last = now;
      const rate = pausedRef.current ? 0 : speedRef.current;
      time += delta * (rate > 0 ? rate : 0);
      renderer(stateRef.current, time, delta, false);
      const text = textRef.current;
      if (!text || motion.matches || rate <= 0) return;
      const progress = Math.min(1, (time % 2.2) / (2.2 * 0.78));
      if (progress < 1 || sweeping) {
        text.style.backgroundPositionX = `${(100 * (1 - progress)).toFixed(2)}%`;
      }
      sweeping = progress < 1;
    }

    function refresh() {
      const still = pausedRef.current || speedRef.current <= 0 || motion.matches;
      const shown = visible && !document.hidden;
      scheduleOrb(tick, shown && !still);
      const ink = getComputedStyle(canvas!).color;
      context!.fillStyle = ink;
      context!.strokeStyle = ink;
      last = performance.now();
      if (still) renderer(stateRef.current, time, 0, true);
    }

    function resize() {
      renderer = createOrbRenderer(context!, measure());
      refresh();
    }

    const theme = new MutationObserver(refresh);
    theme.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["class", "data-theme", "data-visual"],
    });
    if (canvas.parentElement) {
      theme.observe(canvas.parentElement, { attributes: true, attributeFilter: ["data-glass-tone"] });
    }
    motion.addEventListener("change", refresh);
    document.addEventListener("visibilitychange", refresh);
    const seen = new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting;
      refresh();
    });
    seen.observe(canvas);
    const sized = new ResizeObserver(resize);
    sized.observe(canvas);
    resize();

    return () => {
      seen.disconnect();
      theme.disconnect();
      sized.disconnect();
      motion.removeEventListener("change", refresh);
      document.removeEventListener("visibilitychange", refresh);
      scheduleOrb(tick, false);
    };
  }, []);

  const hostClass = [
    styles.orbs,
    glass ? "" : styles.plain,
    fullWidth ? styles.fullWidth : "",
    onClick ? styles.interactive : "",
  ]
    .filter(Boolean)
    .join(" ");

  const inner = (
    <>
      {glass ? <GlassLayer material="clear" tint={0.6} swell={false} pull={false} /> : null}
      <canvas ref={canvasRef} className={styles.particles} aria-hidden="true" />
      <MarqueeText
        text={label}
        active={!paused}
        className={styles.label}
        trackClassName={styles.shimmer}
        trackRef={textRef}
      />
    </>
  );

  if (onClick) {
    return (
      <button
        type="button"
        className={hostClass}
        data-glass-host={glass ? "" : undefined}
        aria-label={ariaLabel ?? label}
        onClick={onClick}
      >
        {inner}
      </button>
    );
  }

  return (
    <span
      className={hostClass}
      data-glass-host={glass ? "" : undefined}
      role="status"
      aria-atomic="true"
    >
      {inner}
    </span>
  );
}
