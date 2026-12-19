import { useEffect, useRef, useState } from "react";
import { NOTEBOOK_TOAST_MS } from "../config";
import type { GlassOptics } from "./liquid-glass/glass-layer";
import { GlassCard } from "./liquid-glass/glass-card";
import { Button } from "./Button";
import { useVisualMode } from "./VisualModeProvider";
import styles from "./Toaster.module.css";

export interface ToastNotice {
  tone: "success" | "error";
  message: string;
  actionLabel?: string;
  token: number;
}

function tokenNumber(name: string, fallback: number): number {
  if (typeof document === "undefined") return fallback;
  const value = Number.parseFloat(getComputedStyle(document.documentElement).getPropertyValue(name));
  return Number.isFinite(value) ? value : fallback;
}

function inkOptics(appearance: "light" | "dark"): GlassOptics {
  if (appearance === "dark") {
    return {
      saturation: 0,
      dispersion: 0,
      tintColor: "var(--glass-dark-tint)",
      borderColor: "var(--glass-dark-rim)",
      borderAlpha: tokenNumber("--glass-dark-rim-alpha", 0.2),
      outlineColor: "var(--text-primary)",
      outlineAlpha: 0.1,
    };
  }
  return {
    saturation: 0,
    dispersion: 0,
    tintColor: "var(--home-surface)",
    borderColor: "var(--text-primary)",
    borderAlpha: 0.14,
    outlineColor: "var(--text-primary)",
    outlineAlpha: 0.06,
  };
}

export function Toaster({
  notice,
  onClose,
  onAction,
  durationMs,
  anchor = false,
}: {
  notice: ToastNotice | null;
  onClose: () => void;
  onAction?: () => void;
  /** 不传则沿用错题本轻提示的 3200 毫秒。 */
  durationMs?: number;
  /** 视口里还有别的轻提示时，这一条留在原位，其余向上错开。 */
  anchor?: boolean;
}) {
  const { mode, appearance } = useVisualMode();
  const [shown, setShown] = useState<ToastNotice | null>(notice);
  const [phase, setPhase] = useState<"in" | "out">("in");
  const onCloseRef = useRef(onClose);
  const liveToken = useRef<number | null>(notice?.token ?? null);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!notice) {
      const closing = liveToken.current;
      setPhase("out");
      const exit = window.setTimeout(() => {
        setShown((current) => (current && current.token === closing ? null : current));
      }, 240);
      return () => window.clearTimeout(exit);
    }
    const token = notice.token;
    const wait = durationMs ?? NOTEBOOK_TOAST_MS;
    liveToken.current = token;
    setShown(notice);
    setPhase("in");
    const hide = window.setTimeout(() => {
      if (liveToken.current !== token) return;
      onCloseRef.current();
    }, wait);
    return () => window.clearTimeout(hide);
  }, [notice, durationMs]);

  if (!shown) return null;
  const card = (
    <div className={phase === "out" ? `${styles.card} ${styles.out}` : styles.card}>
      <p className={shown.tone === "error" ? styles.error : styles.message}>{shown.message}</p>
      {shown.actionLabel ? (
        <Button variant="text" size="compact" onClick={onAction}>
          {shown.actionLabel}
        </Button>
      ) : null}
    </div>
  );

  return (
    <div className={styles.dock} role="status" data-glass-skip="" data-toast-anchor={anchor ? "" : undefined}>
      {mode === "minimal" ? (
        <div className={styles.plain}>{card}</div>
      ) : (
        <GlassCard
          className={`${styles.glass} !rounded-[var(--radius-pill)] !text-[color:var(--text-primary)]`}
          material="clear"
          tint={appearance === "dark" ? 0.86 : 0.94}
          blur={3}
          optics={inkOptics(appearance)}
        >
          {card}
        </GlassCard>
      )}
    </div>
  );
}
