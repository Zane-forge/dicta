import { useEffect, useState } from "react";
import { Button } from "../../components/Button";
import { Tag } from "../../components/Tag";
import { copy } from "../../copy";
import { formatIntensiveOriginLabel, formatPaperOriginLabel } from "../../lib/exam";
import { judgeBlank, type JudgeResult } from "../../lib/judge";
import type { NotebookRedoRecord, RemoveAction, WordOccurrenceView, WordViewItem } from "../../lib/notebook";
import { formatLocalIso } from "../../lib/papers/storage";
import { HeadphonesIcon, PaperIcon } from "../home/icons";
import { ClipWavePlayer } from "./ClipWavePlayer";
import { TrashIcon } from "./icons";
import type { MediaClipState } from "./useMediaClipPlayer";
import styles from "./NotebookCards.module.css";

function HighlightedText({ text, start, end }: { text: string; start: number; end: number }) {
  if (start < 0 || end > text.length || start >= end) return <>{text}</>;
  return (
    <>
      {text.slice(0, start)}
      <mark className={styles.mark}>{text.slice(start, end)}</mark>
      {text.slice(end)}
    </>
  );
}

function originText(occ: WordOccurrenceView): string {
  if (occ.source === "paper") {
    return formatPaperOriginLabel(
      { bookId: occ.bookId, bookNumber: occ.bookNumber },
      occ.test,
      occ.partOrSection,
      occ.locationNumber,
    );
  }
  return formatIntensiveOriginLabel(
    { bookId: occ.bookId, bookNumber: occ.bookNumber },
    occ.test,
    occ.partOrSection,
    occ.locationNumber,
  );
}

function pickPracticeOccurrence(item: WordViewItem): WordOccurrenceView | null {
  for (let i = item.occurrences.length - 1; i >= 0; i -= 1) {
    const occ = item.occurrences[i];
    if (occ?.clip && occ.contextText) return occ;
  }
  return item.occurrences[item.occurrences.length - 1] ?? null;
}

export function WordDetailView({
  item,
  practicing,
  player,
  onRemove,
  onOpenPaper,
  onSaveRedo,
}: {
  item: WordViewItem;
  practicing: boolean;
  player: MediaClipState;
  onRemove: (action: RemoveAction) => void;
  onOpenPaper: (groupId: string, attemptId: string | null, questionNumber: number) => void;
  onSaveRedo: (redo: NotebookRedoRecord) => void;
}) {
  const [input, setInput] = useState("");
  const [result, setResult] = useState<JudgeResult | null>(null);

  useEffect(() => {
    setInput("");
    setResult(null);
  }, [item.id, practicing]);

  if (practicing) {
    const target = pickPracticeOccurrence(item);
    const hasSpan =
      target?.contextText !== null &&
      target !== null &&
      target.highlightStart >= 0 &&
      target.highlightEnd > target.highlightStart &&
      target.highlightEnd <= target.contextText.length;
    const before = hasSpan && target?.contextText ? target.contextText.slice(0, target.highlightStart) : "";
    const after = hasSpan && target?.contextText ? target.contextText.slice(target.highlightEnd) : "";

    function handleSubmit() {
      const judged = judgeBlank(input, { answer: item.answer, accepted: [...item.accepted] });
      setResult(judged);
      const now = new Date();
      onSaveRedo({
        id: `redo-word:${item.key}:${now.getTime()}`,
        targetType: "word",
        targetKey: item.key,
        correct: judged.correct,
        input: input.trim(),
        errorType: judged.errorType,
        createdAt: formatLocalIso(now),
      });
    }

    return (
      <div className={styles.practiceBox}>
        <ClipWavePlayer clip={target?.clip ?? null} player={player} />

        <p className={styles.line}>
          {hasSpan ? before : null}
          <span className={styles.blankSlot}>
            <span className={styles.blankMirror} aria-hidden>
              {input || " "}
            </span>
            <input
              type="text"
              className={styles.blankInput}
              value={input}
              disabled={result !== null}
              autoComplete="off"
              autoCorrect="off"
              autoCapitalize="off"
              spellCheck={false}
              aria-label={copy.notebookDictationHeading}
              onChange={(event) => setInput(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter" && result === null) handleSubmit();
              }}
            />
          </span>
          {hasSpan ? after : null}
        </p>

        {result === null ? (
          <div className={styles.practiceActions}>
            <Button variant="accent" size="compact" onClick={handleSubmit}>
              {copy.notebookSubmitPractice}
            </Button>
          </div>
        ) : (
          <div className={styles.resultBanner}>
            <p className={styles.wroteRow}>
              <Tag kind={result.correct ? "mastered" : (result.errorType ?? "misheard")} />
              <span>{copy.notebookCorrectAnswer}</span>
              <span className={styles.correctInput}>{item.answer}</span>
              {!result.correct && input.trim() ? (
                <>
                  <span>{copy.notebookWrote}</span>
                  <span className={styles.wrongInput}>{input.trim()}</span>
                </>
              ) : null}
            </p>
            <div className={styles.practiceActions}>
              <Button
                variant="local"
                size="compact"
                onClick={() => {
                  setInput("");
                  setResult(null);
                }}
              >
                {copy.notebookRetryPractice}
              </Button>
            </div>
          </div>
        )}
      </div>
    );
  }

  return (
    <>
      {item.occurrences.map((occ) => (
        <article key={occ.id} className={styles.card}>
          <div className={styles.metaRow}>
            <div className={styles.originGroup}>
              <span className={styles.originIcon} aria-hidden>
                {occ.source === "paper" ? <PaperIcon /> : <HeadphonesIcon />}
              </span>
              <Tag kind={occ.source === "paper" ? "sourcePaper" : "sourceIntensive"} />
              <p className={styles.originText}>{originText(occ)}</p>
            </div>

            <div className={styles.cardActions}>
              {occ.paperRef ? (
                <Button
                  variant="text"
                  size="compact"
                  className={styles.linkBtn}
                  onClick={() =>
                    onOpenPaper(occ.paperRef!.groupId, occ.paperRef!.attemptId, occ.paperRef!.questionNumber)
                  }
                >
                  {`${copy.notebookViewOriginal} ›`}
                </Button>
              ) : null}
              <Button
                variant="text"
                size="compact"
                className={styles.iconAction}
                aria-label={copy.notebookRemove}
                onClick={() => onRemove(occ.removeAction)}
              >
                <TrashIcon />
              </Button>
            </div>
          </div>

          {occ.contextText ? (
            <p className={styles.line}>
              <HighlightedText text={occ.contextText} start={occ.highlightStart} end={occ.highlightEnd} />
            </p>
          ) : (
            <p className={styles.missing}>{copy.notebookMissing}</p>
          )}

          <p className={styles.wroteRow}>
            <span>{copy.notebookWrote}</span>
            <span className={occ.kind === "wrong" ? styles.wrongInput : undefined}>
              {occ.input.trim() || copy.paperReviewEmptyAnswer}
            </span>
            {occ.errorType ? <Tag kind={occ.errorType} /> : <Tag kind="saved" />}
          </p>

          <ClipWavePlayer clip={occ.clip} player={player} />
        </article>
      ))}

      {item.redos.length > 0 ? (
        <section className={styles.sectionBlock}>
          <h3 className={styles.sectionHeading}>{copy.notebookRedoRecordLabel}</h3>
          {item.redos.map((redo) => (
            <div key={redo.id} className={styles.historyRow}>
              <div className={styles.historyMeta}>
                <Tag kind={redo.correct ? "mastered" : (redo.errorType ?? "misheard")} />
                <span className={redo.correct ? styles.correctInput : styles.wrongInput}>
                  {redo.input || copy.paperReviewEmptyAnswer}
                </span>
              </div>
              <Button
                variant="text"
                size="compact"
                className={styles.iconAction}
                aria-label={copy.notebookRemove}
                onClick={() => onRemove({ kind: "redo", redoId: redo.id })}
              >
                <TrashIcon />
              </Button>
            </div>
          ))}
        </section>
      ) : null}
    </>
  );
}
