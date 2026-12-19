import { Button } from "../../components/Button";
import { Tag } from "../../components/Tag";
import { copy } from "../../copy";
import { formatPaperOriginLabel } from "../../lib/exam";
import type { NotebookRedoRecord, PaperViewItem, RemoveAction } from "../../lib/notebook";
import { paperAssetUrl } from "../../lib/papers/content";
import { PaperIcon } from "../home/icons";
import { PaperMapFigure } from "../papers/PaperMapFigure";
import { ClipWavePlayer } from "./ClipWavePlayer";
import { BookmarkIcon, TrashIcon } from "./icons";
import { PaperQuestionRedo } from "./PaperQuestionRedo";
import type { MediaClipState } from "./useMediaClipPlayer";
import styles from "./NotebookCards.module.css";

function formatNumbers(numbers: readonly number[]): string {
  return numbers.length === 1 ? String(numbers[0]) : `${numbers[0]}–${numbers[numbers.length - 1]}`;
}

export function PaperDetailView({
  item,
  practicing,
  player,
  onRemove,
  onToggleBookmark,
  onOpenPaper,
  onSaveRedo,
}: {
  item: PaperViewItem;
  practicing: boolean;
  player: MediaClipState;
  onRemove: (action: RemoveAction) => void;
  onToggleBookmark: (item: PaperViewItem) => void;
  onOpenPaper: (groupId: string, attemptId: string | null, questionNumber: number) => void;
  onSaveRedo: (redo: NotebookRedoRecord) => void;
}) {
  const snapshot = item.snapshot;

  if (practicing && snapshot) {
    return <PaperQuestionRedo item={item} snapshot={snapshot} player={player} onSaveRedo={onSaveRedo} />;
  }

  const latestAttemptId = item.history.find((h) => h.attemptId)?.attemptId ?? null;
  const originLabel = formatPaperOriginLabel(
    { bookId: item.bookId, bookNumber: item.bookNumber },
    item.test,
    item.part,
    formatNumbers(item.numbers),
  );

  return (
    <article className={styles.card}>
      <div className={styles.metaRow}>
        <div className={styles.originGroup}>
          <span className={styles.originIcon} aria-hidden>
            <PaperIcon />
          </span>
          <Tag kind="sourcePaper" />
          <p className={styles.originText}>{originLabel}</p>
          {item.mastered ? <Tag kind="mastered" /> : null}
        </div>

        <div className={styles.cardActions}>
          <Button
            variant="text"
            size="compact"
            className={styles.linkBtn}
            onClick={() => onOpenPaper(item.groupId, latestAttemptId, item.numbers[0] ?? 1)}
          >
            {`${copy.notebookViewOriginal} ›`}
          </Button>
          <Button
            variant="text"
            size="compact"
            className={styles.iconAction}
            aria-label={item.bookmarked ? copy.notebookSavedQuestion : copy.notebookSaveQuestion}
            aria-pressed={item.bookmarked}
            onClick={() => onToggleBookmark(item)}
          >
            <BookmarkIcon filled={item.bookmarked} />
          </Button>
        </div>
      </div>

      {!snapshot ? (
        <p className={styles.missing}>{copy.notebookMissing}</p>
      ) : (
        <>
          <p className={styles.instruction}>{snapshot.instruction}</p>

          {snapshot.completion ? (
            <p className={styles.line}>
              {snapshot.completion.before}
              <mark className={styles.mark}>{snapshot.completion.answer}</mark>
              {snapshot.completion.after}
            </p>
          ) : snapshot.choice ? (
            <>
              <p className={styles.line}>{snapshot.choice.prompt}</p>
              <ul className={styles.optionList}>
                {snapshot.choice.options.map((opt) => {
                  const isAnswer = snapshot.choice!.answers.includes(opt.key);
                  return (
                    <li key={opt.key} className={`${styles.optionRow} ${isAnswer ? styles.optionRight : ""}`}>
                      <span className={styles.optionKey}>{opt.key}</span>
                      <span>{opt.text}</span>
                    </li>
                  );
                })}
              </ul>
            </>
          ) : snapshot.matching ? (
            <>
              <p className={styles.line}>{snapshot.matching.question.prompt}</p>
              <p className={styles.wroteRow}>
                <span>{copy.notebookCorrectAnswer}</span>
                <span className={styles.correctInput}>{snapshot.matching.question.answer}</span>
              </p>
              <ul className={styles.optionList}>
                {snapshot.matching.block.options.map((opt) => {
                  const isAnswer = opt.key === snapshot.matching!.question.answer;
                  return (
                    <li key={opt.key} className={`${styles.optionRow} ${isAnswer ? styles.optionRight : ""}`}>
                      <span className={styles.optionKey}>{opt.key}</span>
                      <span>{opt.text}</span>
                    </li>
                  );
                })}
              </ul>
            </>
          ) : snapshot.map ? (
            <>
              <p className={styles.line}>{snapshot.map.question.prompt}</p>
              <p className={styles.wroteRow}>
                <span>{copy.notebookCorrectAnswer}</span>
                <span className={styles.correctInput}>{snapshot.map.question.answer}</span>
              </p>
              <PaperMapFigure src={paperAssetUrl(snapshot.map.block.image)} title={snapshot.map.block.mapTitle} compact />
            </>
          ) : null}

          {snapshot.clips.map((clip) => (
            <ClipWavePlayer key={clip.id} clip={clip} player={player} label={clip.label} />
          ))}
          {snapshot.passageClip ? (
            <ClipWavePlayer
              key={snapshot.passageClip.id}
              clip={snapshot.passageClip}
              player={player}
              label={copy.paperReviewReplayPassage}
            />
          ) : null}

          {snapshot.transcript || snapshot.trapDetail || snapshot.distractors.length > 0 ? (
            <div className={styles.analysis}>
              {snapshot.completion && snapshot.completion.accepted.length > 0 ? (
                <p className={styles.analysisLine}>
                  <span className={styles.analysisLabel}>{copy.paperReviewAcceptedLabel}</span>
                  <span>{snapshot.completion.accepted.join(" / ")}</span>
                </p>
              ) : null}
              {snapshot.transcript ? (
                <p className={styles.analysisLine}>
                  <span className={styles.analysisLabel}>{copy.paperReviewTranscriptLabel}</span>
                  <span className={styles.analysisQuote}>{snapshot.transcript}</span>
                </p>
              ) : null}
              {snapshot.trapDetail ? (
                <p className={styles.analysisLine}>
                  <span className={styles.analysisLabel}>{copy.paperReviewTrapLabel}</span>
                  <span>{snapshot.trapDetail}</span>
                </p>
              ) : null}
              {snapshot.distractors.length > 0 ? (
                <p className={styles.analysisLine}>
                  <span className={styles.analysisLabel}>{copy.paperReviewDistractorsLabel}</span>
                  <span>{snapshot.distractors.join(" · ")}</span>
                </p>
              ) : null}
            </div>
          ) : null}
        </>
      )}

      {item.history.length > 0 ? (
        <section className={styles.sectionBlock}>
          {item.history.map((record) => {
            const inputs = record.items.map((it) => it.input.trim()).filter(Boolean);
            return (
              <div key={record.id} className={styles.historyRow}>
                <div className={styles.historyMeta}>
                  <Tag kind={record.status} />
                  <span>
                    {record.origin === "redo" ? copy.notebookRedoRecordLabel : copy.notebookOfficialRecordLabel}
                  </span>
                  {record.totalCount > 1 ? <span>{`${record.correctCount} / ${record.totalCount}`}</span> : null}
                  <span>{copy.notebookWrote}</span>
                  <span className={record.allCorrect ? styles.correctInput : styles.wrongInput}>
                    {inputs.length > 0 ? inputs.join(", ") : copy.paperReviewEmptyAnswer}
                  </span>
                </div>
                <Button
                  variant="text"
                  size="compact"
                  className={styles.iconAction}
                  aria-label={copy.notebookRemove}
                  onClick={() => onRemove(record.removeAction)}
                >
                  <TrashIcon />
                </Button>
              </div>
            );
          })}
        </section>
      ) : null}
    </article>
  );
}
