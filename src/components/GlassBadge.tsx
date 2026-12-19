import type { ReactNode } from "react";
import styles from "./GlassBadge.module.css";

export function GlassBadge({
  text,
  children,
  className,
  plain = false,
}: {
  text?: string;
  children?: ReactNode;
  className?: string;
  plain?: boolean;
}) {
  const badgeClass = plain ? `${styles.badge} ${styles.badgePlain}` : styles.badge;
  return (
    <span className={[styles.slot, className].filter(Boolean).join(" ")} aria-hidden="true">
      <span className={badgeClass}>{text ?? children}</span>
    </span>
  );
}
