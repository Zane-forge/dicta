import { Button } from "../../components/Button";
import { Tag } from "../../components/Tag";
import { copy } from "../../copy";
import type { PaperAudioWindow, PaperChoiceQuestion } from "../../lib/papers/content";
import type { PaperAttemptItem } from "../../lib/papers/storage";
import { PaperReviewActions, type PaperRowNotebookState } from "./PaperReviewActions";
import { formatClock } from "./usePaperAudio";
import styles from "./PaperReviewChoiceRow.module.css";

function rangeLabel(numbers: readonly number[]): string {
  return numbers.length === 1 ? String(numbers[0]) : `${numbers[0]}–${numbers[numbers.length - 1]}`;
}

export function PaperReviewChoiceRow({
  question,
  items,
  spoken = false,
  passageAudio,
  activeClipId,
  onToggleClip,
  notebook,
}: {
  question: PaperChoiceQuestion;
  items: readonly PaperAttemptItem[];
  spoken?: boolean;
  passageAudio?: PaperAudioWindow;
  activeClipId: string | null;
  onToggleClip: (clipId: string, startSec: number, endSec: number) => void;
  notebook?: PaperRowNotebookState;
}) {
  const pickedSet = new Set(items.map((item) => item.input.trim().toUpperCase()).filter(Boolean));
  const answerSet = new Set(question.answers.map((ans) => ans.toUpperCase()));
  const correctCount = items.filter((item) => item.correct).length;
  const allCorrect = correctCount === items.length;
  const firstError = items.find((item) => !item.correct && item.errorType)?.errorType ?? null;
  const clips =
    question.clips && question.clips.length > 0
      ? question.clips
      : [{ start: question.clipStart, end: question.clipEnd }];
  const passageClipId = `${question.numbers[0]}-passage`;
  const playingPassage = activeClipId === passageClipId;

  return (
    <li className={styles.item} data-review-q={question.numbers[0]}>
      <div className={styles.head}>
        <div className={styles.promptWrap}>
          <span className={`${styles.num} ${allCorrect ? styles.correctNum : styles.wrongNum}`}>
            {rangeLabel(question.numbers)}
          </span>
          <p className={styles.prompt}>
            {spoken ? `${copy.paperReviewSpokenPrompt}：${question.prompt}` : question.prompt}
          </p>
        </div>

        <div className={styles.controls}>
          {question.selectCount > 1 ? (
            <span className={`${styles.score} ${allCorrect ? styles.correctNum : styles.wrongNum}`}>
              {`${correctCount} / ${question.selectCount}`}
            </span>
          ) : null}
          {!allCorrect && firstError ? <Tag kind={firstError} /> : null}
          {clips.map((clip, index) => {
            const clipId = `${question.numbers[0]}-${index}`;
            const playing = activeClipId === clipId;
            const range = `${formatClock(clip.start)}–${formatClock(clip.end)}`;
            const prefix = clip.label ?? copy.paperReviewClipPlay;
            return (
              <Button
                key={clipId}
                variant="local"
                size="compact"
                onClick={() => onToggleClip(clipId, clip.start, clip.end)}
              >
                {playing ? `■ ${copy.paperReviewClipStop}` : `▶ ${prefix} ${range}`}
              </Button>
            );
          })}
          {passageAudio ? (
            <Button
              variant="local"
              size="compact"
              onClick={() => onToggleClip(passageClipId, passageAudio.start, passageAudio.end)}
            >
              {playingPassage
                ? `■ ${copy.paperReviewClipStop}`
                : `▶ ${copy.paperReviewReplayPassage} ${formatClock(passageAudio.start)}–${formatClock(passageAudio.end)}`}
            </Button>
          ) : null}
        </div>
      </div>

      <ul className={styles.options}>
        {question.options.map((option) => {
          const isPicked = pickedSet.has(option.key);
          const isAnswer = answerSet.has(option.key);
          const tone =
            isPicked && isAnswer
              ? styles.optRight
              : isPicked && !isAnswer
                ? styles.optWrong
                : isAnswer
                  ? styles.optMissed
                  : "";
          const stateText =
            isPicked && isAnswer
              ? copy.paperReviewChoiceCorrect
              : isPicked && !isAnswer
                ? copy.paperReviewChoiceWrong
                : isAnswer
                  ? copy.paperReviewChoiceMissed
                  : "";
          return (
            <li key={option.key} className={`${styles.option} ${tone}`}>
              <span className={styles.key}>{option.key}</span>
              <span className={styles.text}>{option.text}</span>
              {stateText ? <span className={styles.state}>{stateText}</span> : null}
            </li>
          );
        })}
      </ul>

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
