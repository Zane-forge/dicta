import { copy } from "../../copy";
import styles from "./ScoreSummary.module.css";

export function ScoreSummary({
  correct,
  total,
  accuracy,
  keyPoint,
}: {
  correct: number;
  total: number;
  accuracy: number;
  keyPoint: { correct: number; total: number } | null;
}) {
  return (
    <div className={styles.summary}>
      <div className={styles.figure}>
        <p className={styles.number}>{`${correct} / ${total}`}</p>
        <p className={styles.label}>{copy.correctCount}</p>
      </div>
      <div className={styles.figure}>
        <p className={styles.number}>{`${accuracy}%`}</p>
        <p className={styles.label}>{copy.accuracy}</p>
      </div>
      {keyPoint ? (
        <div className={styles.figure}>
          <p className={styles.number}>{`${keyPoint.correct} / ${keyPoint.total}`}</p>
          <p className={styles.label}>{copy.keyPoint}</p>
        </div>
      ) : null}
    </div>
  );
}
