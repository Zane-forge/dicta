import { useEffect, useRef, type ReactNode, type SyntheticEvent } from "react";
import { GlassTabs as LiquidGlassTabs } from "./liquid-glass/glass-tabs";
import { PlainTabs } from "./PlainTabs";
import { useVisualMode } from "./VisualModeProvider";
import styles from "./GlassTabs.module.css";

export type GlassTabOption<T extends string = string> = {
  value: T;
  label: ReactNode;
  icon?: ReactNode;
  disabled?: boolean;
};

function blockInteraction(event: SyntheticEvent) {
  event.preventDefault();
  event.stopPropagation();
}

export function GlassTabs<T extends string>({
  label,
  value,
  options,
  onChange,
  size = "md",
  fullWidth = false,
  interactive = true,
}: {
  label: string;
  value: T;
  options: readonly GlassTabOption<T>[];
  onChange: (value: T) => void;
  size?: "sm" | "md" | "lg";
  /** true：容器撑满父级宽度，各选项等宽平分。 */
  fullWidth?: boolean;
  /** false：保留悬浮反馈，但不响应点击 / 拖拽 / 键盘选中（视觉占位）。 */
  interactive?: boolean;
}) {
  const { mode } = useVisualMode();
  const hostRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (interactive) return;
    const host = hostRef.current;
    if (!host) return;

    const items = host.querySelectorAll<HTMLElement>('[role="radio"], [role="tab"]');
    for (const item of items) {
      item.tabIndex = -1;
      item.setAttribute("aria-disabled", "true");
    }

    const group = host.querySelector<HTMLElement>('[role="radiogroup"], [role="tablist"]');
    if (group) group.tabIndex = -1;
  }, [interactive, options, value]);

  if (mode === "minimal") {
    return (
      <PlainTabs
        label={label}
        value={value}
        options={options}
        onChange={onChange}
        size={size}
        fullWidth={fullWidth}
        interactive={interactive}
      />
    );
  }

  const className = [styles.tabs, fullWidth ? styles.fullWidth : ""].filter(Boolean).join(" ");

  const tabs = (
    <LiquidGlassTabs
      aria-label={label}
      value={value}
      onValueChange={(next) => {
        const option = options.find((item) => item.value === next);
        if (!option || option.disabled) return;
        onChange(next);
      }}
      options={options}
      size={size}
      className={className}
      highlightClassName={styles.lens}
    />
  );

  if (interactive) return tabs;

  return (
    <div
      ref={hostRef}
      className={styles.inertHost}
      onPointerDownCapture={blockInteraction}
      onClickCapture={blockInteraction}
      onKeyDownCapture={blockInteraction}
    >
      {tabs}
    </div>
  );
}
