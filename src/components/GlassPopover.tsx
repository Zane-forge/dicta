import { useMemo, type ReactNode } from "react";
import { GlassCard } from "./liquid-glass/glass-card";
import type { GlassOptics } from "./liquid-glass/glass-layer";
import { useVisualMode } from "./VisualModeProvider";
import styles from "./GlassPopover.module.css";

/** 低于上游默认 0.85，让中性底纹折射可见；进行中略更通透。 */
const TINT = {
  card: 0.42,
  active: 0.36,
} as const;

function tokenNumber(name: string, fallback: number): number {
  if (typeof document === "undefined") return fallback;
  const value = Number.parseFloat(getComputedStyle(document.documentElement).getPropertyValue(name));
  return Number.isFinite(value) ? value : fallback;
}

/** 夜间卡片仍走同一套玻璃，只换成石墨色调。数值在 tokens.css。 */
function darkCardOptics(): GlassOptics {
  return {
    dark: {
      tintColor: "var(--glass-dark-tint)",
      tint: tokenNumber("--glass-dark-cover", 0.68),
      borderColor: "var(--glass-dark-rim)",
      borderAlpha: tokenNumber("--glass-dark-rim-alpha", 0.16),
      outlineColor: "var(--glass-dark-outline)",
      outlineAlpha: tokenNumber("--glass-dark-outline-alpha", 0.14),
    },
  };
}

export function GlassPopover({
  children,
  padding = "md",
  tone = "default",
  layout = "card",
  fill = false,
  live = false,
  role,
  "aria-modal": ariaModal,
  "aria-label": ariaLabel,
}: {
  children?: ReactNode;
  padding?: "none" | "sm" | "md" | "lg";
  tone?: "default" | "active" | "done";
  layout?: "card" | "dialog";
  /** 在已经被限高的父级里撑满，把滚动留给子元素。 */
  fill?: boolean;
  /** 背后有动态内容时打开，液态玻璃持续折射。 */
  live?: boolean;
  role?: "dialog" | "alertdialog" | "region" | "group";
  "aria-modal"?: boolean | "true" | "false";
  "aria-label"?: string;
}) {
  const { mode, appearance } = useVisualMode();
  const optics = useMemo(() => (appearance === "dark" ? darkCardOptics() : undefined), [appearance]);
  const dialog = layout === "dialog";
  const minimal = mode === "minimal";
  const classes = [styles.surface, styles[padding]];
  if (dialog) classes.push(styles.dialog);
  else classes.push(minimal ? styles.raised : "rounded-[var(--radius-lg)]");
  if (tone !== "default") classes.push(styles[tone]);
  if (fill) classes.push(styles.hostFill);

  const body = <div className={fill ? styles.fill : styles.body}>{children}</div>;

  // 弹窗不用液态玻璃：折射会在中间留下糊斑。极简模式的卡片同样不挂载玻璃层。
  if (dialog || minimal) {
    return (
      <div className={classes.join(" ")} role={role} aria-modal={ariaModal} aria-label={ariaLabel}>
        {body}
      </div>
    );
  }

  const tint = tone === "active" ? TINT.active : TINT.card;

  return (
    <GlassCard
      className={classes.join(" ")}
      material="clear"
      tint={tint}
      blur={3}
      live={live}
      optics={optics}
      role={role}
      aria-modal={ariaModal}
      aria-label={ariaLabel}
    >
      {/* overflow 放在内层，避免裁掉 GlassCard 外阴影 */}
      {body}
    </GlassCard>
  );
}
