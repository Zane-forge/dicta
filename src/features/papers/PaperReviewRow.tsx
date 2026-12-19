import { Button } from "../../components/Button";
import { Tag } from "../../components/Tag";
import { copy } from "../../copy";
import type { PaperQuestion } from "../../lib/papers/content";
import type { PaperAttemptItem } from "../../lib/papers/storage";
import { PaperReviewActions, type PaperRowNotebookState } from "./PaperReviewActions";
import { formatClock } from "./usePaperAudio";
import styles from "./PaperReviewRow.module.css";

export function PaperReviewRow({
  question,
  item,
  playing,
  onToggleClip,
  notebook,
}: {
  question: PaperQuestion;
  item: PaperAttemptItem;
  playing: boolean;
  onToggleClip: () => void;
  notebook?: PaperRowNotebookState;
}) {
  const userText = item.input.trim();
  const clipRange = `${formatClock(question.clipStart)}–${formatClock(question.clipEnd)}`;

  return (
    <li className={styles.item} data-review-q={question.number}>
      <div className={styles.head}>
        <div className={styles.promptWrap}>
          <span className={`${styles.num} ${item.correct ? styles.correctNum : styles.wrongNum}`}>
            {question.number}
          </span>
          <p className={styles.prompt}>
            {question.before}
            {item.correct ? (
              <span className={styles.goodBlank}>{userText || question.answer}</span>
            ) : (
              <>
                <span className={styles.badBlank}>{userText || copy.paperReviewEmptyAnswer}</span>
                <span className={styles.answerInline}>{question.answer}</span>
              </>
            )}
            {question.after}
          </p>
        </div>

        <div className={styles.controls}>
          {!item.correct && item.errorType ? <Tag kind={item.errorType} /> : null}
          <Button variant="local" size="compact" onClick={onToggleClip}>
            {playing ? `■ ${copy.paperReviewClipStop}` : `▶ ${copy.paperReviewClipPlay} ${clipRange}`}
          </Button>
        </div>
      </div>

      <div className={styles.details}>
        {question.accepted.length > 0 ? (
          <p className={styles.meta}>
            <span className={styles.label}>{copy.paperReviewAcceptedLabel}</span>
            <span>{question.accepted.join(" / ")}</span>
          </p>
        ) : null}
        {question.transcript ? (
          <p className={styles.meta}>
            <span className={styles.label}>{copy.paperReviewTranscriptLabel}</span>
            <span className={styles.quote}>{question.transcript}</span>
          </p>
        ) : null}
        {question.trapDetail ? (
          <p className={styles.meta}>
            <span className={styles.label}>{copy.paperReviewTrapLabel}</span>
            <span>{question.trapDetail}</span>
          </p>
        ) : null}
        {question.distractors.length > 0 ? (
          <p className={styles.meta}>
            <span className={styles.label}>{copy.paperReviewDistractorsLabel}</span>
            <span>{question.distractors.join(" · ")}</span>
          </p>
        ) : null}
        <PaperReviewActions state={notebook} />
      </div>
    </li>
  );
}
