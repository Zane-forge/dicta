import { barFill } from "./waveform";
import styles from "./SentenceWave.module.css";

export function SentenceWave({
  peaks,
  progress,
  dense = false,
}: {
  peaks: readonly number[];
  progress: number;
  dense?: boolean;
}) {
  return (
    <div className={dense ? `${styles.wave} ${styles.dense}` : styles.wave} aria-hidden="true">
      {peaks.map((peak, index) => {
        const fill = barFill(index, peaks.length, progress);
        const played = `${fill * 100}%`;
        return (
          <span
            key={index}
            className={styles.bar}
            style={{
              height: `${Math.max(peak, 0.08) * 100}%`,
              background: `linear-gradient(to right, var(--wave-played) ${played}, var(--wave-rest) ${played})`,
            }}
          />
        );
      })}
    </div>
  );
}
