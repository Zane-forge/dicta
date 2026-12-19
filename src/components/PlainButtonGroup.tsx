import { Fragment, type ReactNode } from "react";
import styles from "./GlassButtonGroup.module.css";

export function PlainButtonGroup({
  label,
  items,
}: {
  label: string;
  items: readonly { key: string; label: ReactNode; disabled?: boolean; onClick?: () => void }[];
}) {
  return (
    <div className={`${styles.group} ${styles.plainGroup}`} role="group" aria-label={label} data-neu="md">
      {items.map((item, index) => (
        <Fragment key={item.key}>
          {index > 0 ? <span className={styles.rule} aria-hidden /> : null}
          <button
            type="button"
            className={`${styles.cell} ${styles.plainCell}`}
            disabled={item.disabled}
            data-neu-press=""
            onClick={item.disabled ? undefined : item.onClick}
          >
            {item.label}
          </button>
        </Fragment>
      ))}
    </div>
  );
}
