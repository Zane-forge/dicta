import type { ReactNode } from "react";
import styles from "./UnderlineTabs.module.css";

export function UnderlineTabs<T extends string>({
  label,
  value,
  options,
  onChange,
  spread = false,
}: {
  label: string;
  value: T;
  options: readonly { value: T; label: string; badge?: ReactNode }[];
  onChange: (value: T) => void;
  spread?: boolean;
}) {
  return (
    <div className={spread ? `${styles.tabs} ${styles.spread}` : styles.tabs} role="group" aria-label={label}>
      {options.map((option) => {
        const selected = option.value === value;
        return (
          <button
            key={option.value}
            type="button"
            className={selected ? `${styles.tab} ${styles.tabOn}` : styles.tab}
            aria-pressed={selected}
            onClick={() => {
              if (!selected) onChange(option.value);
            }}
          >
            <span>{option.label}</span>
            {option.badge !== undefined ? <span className={styles.badge}>{option.badge}</span> : null}
          </button>
        );
      })}
    </div>
  );
}
