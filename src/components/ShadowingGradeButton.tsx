import type { ShadowingGrade } from "../lib/shadowing/types";
import { Button } from "./Button";
import styles from "./ShadowingGradeButton.module.css";

const GRADE_STYLE: Record<ShadowingGrade, string> = {
  A: styles.gradeA,
  B: styles.gradeB,
  C: styles.gradeC,
  D: styles.gradeD,
};

export function ShadowingGradeButton({
  grade,
  size = "default",
  onClick,
}: {
  grade: ShadowingGrade;
  size?: "compact" | "default" | "large";
  onClick?: () => void;
}) {
  const label = `你的等级：${grade}`;
  return (
    <Button
      variant="local"
      size={size}
      interactive={Boolean(onClick)}
      onClick={onClick}
      aria-label={label}
      className={`${styles.button} ${GRADE_STYLE[grade]}`}
    >
      <span className={styles.inner}>
        <span className={styles.dot} aria-hidden="true" />
        <span className={styles.letter}>{grade}</span>
      </span>
    </Button>
  );
}
