import { errorTypeLabel } from "../../copy";
import type { ErrorType } from "../../lib/judge";
import styles from "./ErrorBreakdown.module.css";

export function ErrorBreakdown({ counts }: { counts: readonly { type: ErrorType; count: number }[] }) {
  if (counts.length === 0) return null;
  const max = Math.max(...counts.map((item) => item.count));
  return (
    <div className={styles.breakdown}>
      {counts.map((item) => (
        <div key={item.type} className={styles.item}>
          <span className={styles.name}>{errorTypeLabel[item.type]}</span>
          <span className={styles.track}>
            <span className={`${styles.bar} ${styles[item.type]}`} style={{ width: `${(item.count / max) * 100}%` }} />
          </span>
          <span className={styles.count}>{item.count}</span>
        </div>
      ))}
    </div>
  );
}
