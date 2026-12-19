import styles from "./Button.module.css";
import { GlassActionButton } from "./liquid-glass/glass-action-button";
import { GlassButton } from "./liquid-glass/glass-button";
import { PlainButton, type ButtonProps, type ButtonVariant } from "./PlainButton";
import { useVisualMode } from "./VisualModeProvider";

export type { ButtonProps, ButtonVariant };

const text = "!text-[length:var(--font-ui)]";
const dialogText = "!text-[length:var(--font-dialog-action)]";

export function Button(props: ButtonProps) {
  const { mode } = useVisualMode();
  if (mode === "minimal" || props.plain) return <PlainButton {...props} />;

  const {
    variant = "primary",
    size = "default",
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
    actionSuccessLabel,
    actionErrorLabel,
    actionResetKey,
  } = props;
  const glassSize = size === "large" ? "lg" : size === "compact" ? "sm" : "md";
  const selectedClass = selected ? styles.selected : "";
  const layoutClass = [text, selectedClass, className].filter(Boolean).join(" ");
  const inert = !interactive;
  const click = inert || disabled ? undefined : onClick;
  const tabIndex = inert ? -1 : undefined;

  if (variant === "action") {
    return (
      <GlassActionButton
        material="clear"
        size={glassSize === "lg" ? "lg" : "md"}
        disabled={disabled}
        type={type}
        className={`${text} ${styles.action} ${className}`}
        resetAfter={1600}
        resetKey={actionResetKey}
        successLabel={actionSuccessLabel}
        errorLabel={actionErrorLabel}
        aria-label={ariaLabel}
        aria-pressed={ariaPressed}
        onAction={() => {
          onClick?.();
        }}
      >
        {children}
      </GlassActionButton>
    );
  }
  if (variant === "frost" || variant === "accent") {
    return (
      <GlassButton
        material="tinted"
        size={glassSize}
        pull={false}
        disabled={disabled}
        type={type}
        className={`${dialogText} ${styles[variant]} ${className}`}
        icon={icon}
        iconPosition={iconPosition}
        aria-label={ariaLabel}
        aria-current={ariaCurrent}
        aria-pressed={ariaPressed}
        onClick={() => {
          onClick?.();
        }}
      >
        {children}
      </GlassButton>
    );
  }
  const pull = !inert && (variant === "local" || variant === "primary");
  return (
    <GlassButton
      material="clear"
      size={glassSize}
      pull={pull}
      disabled={disabled}
      type={type}
      className={layoutClass}
      icon={icon}
      iconPosition={iconPosition}
      aria-label={ariaLabel}
      aria-current={ariaCurrent}
      aria-pressed={ariaPressed}
      tabIndex={tabIndex}
      onClick={(event) => {
        if (inert) {
          event.preventDefault();
          event.currentTarget.blur();
          return;
        }
        click?.();
      }}
      onKeyDown={
        inert
          ? (event) => {
              if (event.key === "Enter" || event.key === " ") event.preventDefault();
            }
          : undefined
      }
    >
      {children}
    </GlassButton>
  );
}
