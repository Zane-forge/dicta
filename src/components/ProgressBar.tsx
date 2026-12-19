import styles from "./ProgressBar.module.css";

export type ProgressSegment = "submitted" | "skipped" | "remaining";

export function ProgressBar({
  segments,
  value,
  max = 100,
  label,
}: {
  segments?: readonly ProgressSegment[];
  /** 连续进度（0–max）；首页本书进度等场景使用。 */
  value?: number;
  max?: number;
  label?: string;
}) {
  if (segments) {
    const done = segments.filter((segment) => segment !== "remaining").length;
    return (
      <div className={styles.hit}>
        <div
          className={styles.track}
          role="progressbar"
          aria-label={label}
          aria-valuemin={0}
          aria-valuemax={segments.length}
          aria-valuenow={done}
        >
          {segments.map((segment, index) => (
            <span key={index} className={`${styles.segment} ${styles[segment]}`} />
          ))}
        </div>
      </div>
    );
  }

  const safeMax = Math.max(0, max);
  const ratio = safeMax <= 0 ? 0 : Math.min(1, Math.max(0, (value ?? 0) / safeMax));
  return (
    <div className={styles.hit}>
      <div
        className={styles.track}
        role="progressbar"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={safeMax}
        aria-valuenow={Math.round(ratio * safeMax)}
      >
        <span className={styles.fill} style={{ width: `${ratio * 100}%` }} />
      </div>
    </div>
  );
}
