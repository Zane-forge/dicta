import type { ReactNode } from "react";
import styles from "./Button.module.css";

export type ButtonVariant = "local" | "nav" | "action" | "frost" | "accent" | "primary" | "secondary" | "text";

export type ButtonProps = {
  variant?: ButtonVariant;
  size?: "default" | "large" | "compact";
  /** true：强制使用纯平面按钮，不挂载液态玻璃层与折射特效。 */
  plain?: boolean;
  /** false：保留悬浮动效，但不响应点击与键盘激活（占位导航）。 */
  interactive?: boolean;
  selected?: boolean;
  disabled?: boolean;
  type?: "button" | "submit";
  children?: ReactNode;
  onClick?: () => void;
  icon?: ReactNode;
  iconPosition?: "start" | "end";
  className?: string;
  "aria-label"?: string;
  "aria-current"?: "page" | "true" | "false" | boolean;
  "aria-pressed"?: boolean | "true" | "false" | "mixed";
  /** 琉璃模式的水滴成功文案。极简模式忽略。 */
  actionSuccessLabel?: ReactNode;
  actionErrorLabel?: ReactNode;
  /** 变化时水滴回到空闲，避免把上一句的成功状态带过来。 */
  actionResetKey?: unknown;
};

function neuLevel(
  variant: ButtonVariant,
  size: NonNullable<ButtonProps["size"]>,
  selected: boolean,
): string {
  if (variant === "accent") return "accent";
  if (selected) return "inset";
  if (size === "compact" || variant === "text" || variant === "secondary") return "sm";
  if (size === "large") return "lg";
  return "md";
}

function ArrowMark() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden focusable="false">
      <path d="M4 12h14" />
      <path d="m11 5 7 7-7 7" />
    </svg>
  );
}

/** 极简模式的按钮：不挂载液态玻璃层，按压只走 CSS transform。 */
export function PlainButton({
  variant = "primary",
  size = "default",
  plain = false,
  disabled = false,
  interactive = true,
  selected = false,
  type = "button",
  children,
  onClick,
  icon,
  iconPosition = "start",
  className = "",
  "aria-label": ariaLabel,
  "aria-current": ariaCurrent,
  "aria-pressed": ariaPressed,
}: ButtonProps) {
  const inert = !interactive;
  const action = variant === "action";
  const dialog = variant === "frost" || variant === "accent";
  const sizeClass =
    size === "large" ? styles.sizeLarge : size === "compact" ? styles.sizeCompact : styles.sizeDefault;
  const classes = [styles.plain, sizeClass, dialog ? styles.dialogFont : "", action ? styles.actionFace : "", className]
    .filter(Boolean)
    .join(" ");

  return (
    <button
      type={type}
      className={classes}
      disabled={disabled}
      tabIndex={inert ? -1 : undefined}
      aria-label={ariaLabel}
      aria-current={ariaCurrent}
      aria-pressed={ariaPressed ?? (selected ? true : undefined)}
      data-neu={neuLevel(variant, size, selected)}
      data-neu-press=""
      data-plain-surface={plain ? variant : undefined}
      data-inert={inert ? "" : undefined}
      onClick={() => {
        if (inert || disabled) return;
        onClick?.();
      }}
      onKeyDown={
        inert
          ? (event) => {
              if (event.key === "Enter" || event.key === " ") event.preventDefault();
            }
          : undefined
      }
    >
      {icon && iconPosition === "start" ? <span className={styles.iconSlot}>{icon}</span> : null}
      {action ? <span className={styles.actionLabel}>{children}</span> : children}
      {icon && iconPosition === "end" ? <span className={styles.iconSlot}>{icon}</span> : null}
      {action ? (
        <span className={styles.actionMark} aria-hidden>
          <ArrowMark />
        </span>
      ) : null}
    </button>
  );
}
