import { useEffect, useRef, type KeyboardEvent, type ReactNode } from "react";
import styles from "./GlassTabs.module.css";

type TabOption<T extends string> = {
  value: T;
  label: ReactNode;
  icon?: ReactNode;
  disabled?: boolean;
};

const ITEM_HEIGHT = {
  sm: styles.itemSm,
  md: styles.itemMd,
  lg: styles.itemLg,
} as const;

export function PlainTabs<T extends string>({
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
  options: readonly TabOption<T>[];
  onChange: (value: T) => void;
  size?: "sm" | "md" | "lg";
  fullWidth?: boolean;
  interactive?: boolean;
}) {
  const groupRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const group = groupRef.current;
    if (!group || !group.contains(document.activeElement)) return;
    group.querySelector<HTMLElement>('[aria-checked="true"]')?.focus();
  }, [value]);

  function move(event: KeyboardEvent<HTMLButtonElement>, current: T) {
    if (!interactive) {
      event.preventDefault();
      return;
    }
    const forward = event.key === "ArrowRight" || event.key === "ArrowDown";
    const back = event.key === "ArrowLeft" || event.key === "ArrowUp";
    if (!forward && !back) return;
    event.preventDefault();
    const index = options.findIndex((option) => option.value === current);
    const step = forward ? 1 : -1;
    const count = options.length;
    for (let offset = 1; offset < count; offset += 1) {
      const next = options[(index + step * offset + count) % count];
      if (next && !next.disabled && next.value !== current) {
        onChange(next.value);
        return;
      }
    }
  }

  const className = [styles.plain, fullWidth ? styles.fullWidth : ""].filter(Boolean).join(" ");

  return (
    <div ref={groupRef} className={className} role="radiogroup" aria-label={label}>
      {options.map((option) => {
        const selected = option.value === value;
        return (
          <button
            key={option.value}
            type="button"
            role="radio"
            aria-checked={selected}
            aria-disabled={!interactive || option.disabled ? true : undefined}
            disabled={option.disabled ? true : undefined}
            tabIndex={interactive && selected && !option.disabled ? 0 : -1}
            className={[styles.option, ITEM_HEIGHT[size], selected ? styles.optionOn : ""].filter(Boolean).join(" ")}
            data-neu={selected ? "sm" : undefined}
            data-neu-press=""
            data-inert={interactive ? undefined : ""}
            onClick={() => {
              if (!interactive || option.disabled || selected) return;
              onChange(option.value);
            }}
            onKeyDown={(event) => move(event, option.value)}
          >
            {option.icon}
            {option.label}
          </button>
        );
      })}
    </div>
  );
}
