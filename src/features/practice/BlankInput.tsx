import type { Ref } from "react";
import { Tag } from "../../components/Tag";
import type { Blank } from "../../content/types";
import type { BlankAttempt } from "../../lib/storage";
import styles from "./BlankInput.module.css";

export function BlankInput({
  blank,
  value,
  editable,
  attempt,
  inputRef,
  onChange,
  picked = false,
  onPick,
  onPickArm,
}: {
  blank: Blank;
  value: string;
  editable: boolean;
  attempt: BlankAttempt | undefined;
  inputRef?: Ref<HTMLInputElement>;
  onChange: (value: string) => void;
  picked?: boolean;
  onPick?: () => void;
  onPickArm?: () => void;
}) {
  const tone = attempt ? (attempt.result.correct ? styles.correct : styles.wrong) : styles.editing;
  return (
    <span className={`${styles.slot} ${tone}`}>
      {editable ? (
        <>
          <span className={styles.mirror} aria-hidden="true">
            {value || "\u00a0"}
          </span>
          <input
            ref={inputRef}
            className={styles.field}
            value={value}
            size={1}
            aria-label={blank.questionNo ? `第 ${blank.questionNo} 题听写填空` : "听写填空"}
            spellCheck={false}
            autoCapitalize="off"
            autoCorrect="off"
            onChange={(event) => onChange(event.target.value)}
          />
        </>
      ) : null}
      {!editable && !attempt ? <span className={styles.filled}>{"\u00a0"}</span> : null}
      {attempt?.result.correct && onPick ? (
        <button
          type="button"
          className={picked ? `${styles.filled} ${styles.pick} ${styles.picked}` : `${styles.filled} ${styles.pick}`}
          aria-pressed={picked}
          onMouseDown={onPickArm}
          onFocus={onPickArm}
          onClick={onPick}
        >
          {blank.answer}
        </button>
      ) : null}
      {attempt?.result.correct && !onPick ? <span className={styles.filled}>{blank.answer}</span> : null}
      {attempt && !attempt.result.correct ? (
        <span className={attempt.input ? `${styles.filled} ${styles.struck}` : styles.filled}>
          {attempt.input || "\u00a0"}
        </span>
      ) : null}
      {editable && blank.kind === "keypoint" ? (
        <span className={styles.under}>
          <Tag kind="keypoint" />
        </span>
      ) : null}
      {attempt && !attempt.result.correct && attempt.result.errorType ? (
        <span className={styles.under}>
          <span className={styles.answer}>{blank.answer}</span>
          <Tag kind={attempt.result.errorType} />
        </span>
      ) : null}
    </span>
  );
}
