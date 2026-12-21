import type { ShadowingEvaluation } from "../../lib/shadowing/types";
import styles from "./ShadowingSentence.module.css";

export function ShadowingSentence({
  text,
  hidden,
  evaluation,
}: {
  text: string;
  hidden: boolean;
  evaluation: ShadowingEvaluation | null;
}) {
  if (hidden && !evaluation) {
    return <p className={styles.masked}>已隐藏原句，点击「显示原句」可随时查看</p>;
  }

  if (!evaluation) {
    return <p className={styles.sentence}>{text}</p>;
  }

  return (
    <div className={styles.resultBox}>
      <p className={styles.sentence} aria-label="逐词跟读比对结果">
        {evaluation.words.map((word, idx) => {
          const cls =
            word.status === "ok"
              ? styles.wordOk
              : word.status === "wrong"
                ? styles.wordWrong
                : styles.wordMissing;
          const title =
            word.status === "wrong" && word.spoken
              ? `识别为：${word.spoken}`
              : word.status === "missing"
                ? "未识别到此词"
                : undefined;
          return (
            <span key={`${word.normalized}-${idx}`} className={`${styles.word} ${cls}`} title={title}>
              {word.text}
              {word.status === "wrong" && word.spoken ? (
                <span className={styles.spokenHint}>{word.spoken}</span>
              ) : null}
            </span>
          );
        })}
      </p>
      {evaluation.recognizedText ? (
        <p className={styles.recognized}>
          <span className={styles.recognizedLabel}>识别结果</span>
          {evaluation.recognizedText}
        </p>
      ) : (
        <p className={styles.recognized}>未识别到清晰英文语音，请靠近麦克风再试一次</p>
      )}
    </div>
  );
}
