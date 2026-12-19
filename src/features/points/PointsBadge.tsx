import { copy, fillTemplate } from "../../copy";
import styles from "./PointsBadge.module.css";

export function PointsBadge({
  points,
  onClick,
  className,
}: {
  points: number;
  onClick: () => void;
  className?: string;
}) {
  return (
    <button
      type="button"
      className={className ? `${styles.badge} ${className}` : styles.badge}
      aria-label={fillTemplate(copy.pointsOpenCenterAria, { points })}
      onClick={onClick}
    >
      <span className={styles.value}>{points}</span>
      <span className={styles.unit}>{copy.pointsUnit}</span>
      <span className={styles.chevron} aria-hidden="true">›</span>
    </button>
  );
}
