import type { ReactNode } from "react";
import { copy } from "../copy";
import styles from "./FullScreenLayout.module.css";
import { useCompactWindow } from "./useCompactWindow";

export function FullScreenLayout({ children, fill = false }: { children: ReactNode; fill?: boolean }) {
  const compact = useCompactWindow();
  return (
    <div className={styles.layout}>
      {compact ? <p className={styles.hint}>{copy.enlargeWindow}</p> : null}
      <div className={fill ? styles.fill : styles.center}>{children}</div>
    </div>
  );
}
