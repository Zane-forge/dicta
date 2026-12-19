import styles from "./ProgressMatrix.module.css";

export type ProgressMatrixStatus = "done" | "active" | "fresh";

function MatrixMark({ status }: { status: ProgressMatrixStatus }) {
  return (
    <>
      <svg
        className={`${styles.mark} ${styles.check} ${status === "done" ? styles.markOn : styles.markOff}`}
        viewBox="0 0 16 16"
        aria-hidden
        focusable="false"
      >
        <path
          d="M3.4 8.2 6.5 11.2 12.6 4.8"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
      <span className={`${styles.mark} ${styles.dot} ${status === "active" ? styles.markOn : styles.markOff}`} />
    </>
  );
}

export function ProgressMatrix({ cells }: { cells: readonly ProgressMatrixStatus[] }) {
  return (
    <div className={styles.frame}>
      <div className={styles.matrix} aria-hidden>
        {cells.map((status, index) => (
          // 序号作 key：状态增减时方块留在原位，颜色和标识才能过渡。
          <span key={index} className={`${styles.cell} ${styles[status]}`}>
            <MatrixMark status={status} />
          </span>
        ))}
      </div>
    </div>
  );
}
