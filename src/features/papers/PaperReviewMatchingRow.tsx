import { Button } from "../../components/Button";
import { Tag } from "../../components/Tag";
import { copy } from "../../copy";
import type { PaperChoiceOption, PaperMatchingQuestion } from "../../lib/papers/content";
import type { PaperAttemptItem } from "../../lib/papers/storage";
import { PaperReviewActions, type PaperRowNotebookState } from "./PaperReviewActions";
import { formatClock } from "./usePaperAudio";
import styles from "./PaperReviewMatchingRow.module.css";

function formatOption(key: string, map: ReadonlyMap<string, string>): string {
  const text = map.get(key);
  return text ? `${key} · ${text}` : key;
}

export function PaperReviewMatchingRow({
  question,
  options,
  item,
  playing,
  onToggleClip,
  notebook,
}: {
  question: PaperMatchingQuestion;
  options: readonly PaperChoiceOption[];
  item: PaperAttemptItem;
  playing: boolean;
  onToggleClip: () => void;
  notebook?: PaperRowNotebookState;
}) {
  const optionMap = new Map(options.map((opt) => [opt.key, opt.text]));
  const picked = item.input.trim().toUpperCase();
  const clipRange = `${formatClock(question.clipStart)}–${formatClock(question.clipEnd)}`;

  return (
    <li className={styles.item} data-review-q={question.number}>
      <div className={styles.head}>
        <div className={styles.promptWrap}>
          <span className={`${styles.num} ${item.correct ? styles.correctNum : styles.wrongNum}`}>
            {question.number}
          </span>
          <p className={styles.prompt}>{question.prompt}</p>
        </div>

        <div className={styles.controls}>
          {!item.correct && item.errorType ? <Tag kind={item.errorType} /> : null}
          <Button variant="local" size="compact" onClick={onToggleClip}>
            {playing ? `■ ${copy.paperReviewClipStop}` : `▶ ${copy.paperReviewClipPlay} ${clipRange}`}
          </Button>
        </div>
      </div>

      <div className={styles.answers}>
        {item.correct ? (
          <p className={`${styles.pill} ${styles.pillRight}`}>
            <span className={styles.pillLabel}>{copy.paperReviewChoiceCorrect}</span>
            <span>{formatOption(question.answer, optionMap)}</span>
          </p>
        ) : (
          <>
            <p className={`${styles.pill} ${styles.pillWrong}`}>
              <span className={styles.pillLabel}>{copy.paperReviewYoursLabel}</span>
              <span className={styles.struck}>
                {picked ? formatOption(picked, optionMap) : copy.paperReviewEmptyAnswer}
              </span>
            </p>
            <p className={`${styles.pill} ${styles.pillRight}`}>
              <span className={styles.pillLabel}>{copy.paperReviewAnswerLabel}</span>
              <span>{formatOption(question.answer, optionMap)}</span>
            </p>
          </>
        )}
      </div>

      <div className={styles.details}>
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
