import { useEffect, useMemo, useState } from "react";
import { Button } from "../../components/Button";
import { Tag } from "../../components/Tag";
import { copy, fillTemplate } from "../../copy";
import {
  classifyPaperQuestionStatus,
  type NotebookRedoRecord,
  type PaperQuestionSnapshot,
  type PaperViewItem,
} from "../../lib/notebook";
import {
  writeChoiceSelection,
  type PaperBlock,
  type PaperGroupDetail,
} from "../../lib/papers/content";
import { formatLocalIso, gradePaperSubmission, type PaperAttemptItem } from "../../lib/papers/storage";
import { PaperChoiceBlockView } from "../papers/PaperChoiceBlock";
import { PaperMapBlockView } from "../papers/PaperMapBlock";
import { PaperMatchingBlockView } from "../papers/PaperMatchingBlock";
import { ClipWavePlayer } from "./ClipWavePlayer";
import type { MediaClipState } from "./useMediaClipPlayer";
import styles from "./NotebookCards.module.css";

function buildSingleBlock(snapshot: PaperQuestionSnapshot): PaperBlock | null {
  const first = snapshot.numbers[0] ?? 1;
  const last = snapshot.numbers[snapshot.numbers.length - 1] ?? first;
  if (snapshot.kind === "completion" && snapshot.completion) {
    return {
      kind: "completion",
      firstQuestion: first,
      lastQuestion: last,
      instruction: snapshot.instruction,
      sections: [{ heading: null, questions: [snapshot.completion] }],
    };
  }
  if (snapshot.kind === "choice" && snapshot.choice) {
    return {
      kind: "choice",
      firstQuestion: first,
      lastQuestion: last,
      instruction: snapshot.instruction,
      promptDisplay: snapshot.promptDisplay,
      questions: [snapshot.choice],
    };
  }
  if (snapshot.kind === "matching" && snapshot.matching) {
    return {
      kind: "matching",
      firstQuestion: first,
      lastQuestion: last,
      instruction: snapshot.instruction,
      leadPrompt: snapshot.matching.block.leadPrompt,
      boxTitle: snapshot.matching.block.boxTitle,
      allowReuse: snapshot.matching.block.allowReuse,
      options: snapshot.matching.block.options,
      questions: [snapshot.matching.question],
    };
  }
  if (snapshot.kind === "map" && snapshot.map) {
    return {
      kind: "map",
      firstQuestion: first,
      lastQuestion: last,
      instruction: snapshot.instruction,
      mapTitle: snapshot.map.block.mapTitle,
      image: snapshot.map.block.image,
      letterRange: snapshot.map.block.letterRange,
      questions: [snapshot.map.question],
    };
  }
  return null;
}

export function PaperQuestionRedo({
  item,
  snapshot,
  player,
  onSaveRedo,
}: {
  item: PaperViewItem;
  snapshot: PaperQuestionSnapshot;
  player: MediaClipState;
  onSaveRedo: (redo: NotebookRedoRecord) => void;
}) {
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [graded, setGraded] = useState<readonly PaperAttemptItem[] | null>(null);

  useEffect(() => {
    setAnswers({});
    setGraded(null);
  }, [item.id]);

  const singleBlock = useMemo(() => buildSingleBlock(snapshot), [snapshot]);

  function handleSubmit() {
    if (!singleBlock) return;
    const now = new Date();
    const miniDetail: PaperGroupDetail = {
      id: item.groupId,
      bookId: item.bookId,
      bookNumber: item.bookNumber,
      test: item.test,
      part: item.part,
      firstQuestion: singleBlock.firstQuestion,
      lastQuestion: singleBlock.lastQuestion,
      audio: "",
      durationSec: 1,
      blocks: [singleBlock],
    };
    const attempt = gradePaperSubmission(miniDetail, answers, 0, now);
    setGraded(attempt.items);
    const allCorrect = attempt.correct === attempt.total;
    onSaveRedo({
      id: `redo-paper:${item.questionKey}:${now.getTime()}`,
      targetType: "paper",
      targetKey: item.questionKey,
      correct: allCorrect,
      input: attempt.items.map((it) => it.input).filter(Boolean).join(", "),
      errorType: attempt.items.find((it) => !it.correct)?.errorType ?? null,
      items: attempt.items,
      createdAt: formatLocalIso(now),
    });
  }

  const isSpoken = snapshot.promptDisplay === "spoken";
  const redoClips =
    isSpoken && snapshot.passageClip
      ? [{ ...snapshot.passageClip, label: copy.notebookPlayPassageNeutral }]
      : snapshot.clips.map((clip, idx) => ({
          ...clip,
          label: snapshot.clips.length > 1 ? `${copy.notebookPlayClipNeutral} ${idx + 1}` : copy.notebookPlayClipNeutral,
        }));

  const status = graded ? classifyPaperQuestionStatus(snapshot.kind, graded) : null;
  const answerSummary =
    snapshot.completion?.answer ??
    snapshot.choice?.answers.join(", ") ??
    snapshot.matching?.question.answer ??
    snapshot.map?.question.answer ??
    "";

  return (
    <div className={styles.practiceBox}>
      <p className={styles.instruction}>{snapshot.instruction}</p>

      {redoClips.map((clip) => (
        <ClipWavePlayer key={clip.id} clip={clip} player={player} label={clip.label} />
      ))}

      {singleBlock?.kind === "completion" && snapshot.completion ? (
        <p className={styles.line}>
          {snapshot.completion.before}
          <span className={styles.blankSlot}>
            <span className={styles.blankMirror} aria-hidden>
              {answers[String(snapshot.completion.number)] || " "}
            </span>
            <input
              type="text"
              className={styles.blankInput}
              value={answers[String(snapshot.completion.number)] ?? ""}
              disabled={graded !== null}
              autoComplete="off"
              autoCorrect="off"
              autoCapitalize="off"
              spellCheck={false}
              aria-label={fillTemplate(copy.paperBlankAria, { number: snapshot.completion.number })}
              onChange={(event) =>
                setAnswers({ [String(snapshot.completion!.number)]: event.target.value })
              }
              onKeyDown={(event) => {
                if (event.key === "Enter" && graded === null) handleSubmit();
              }}
            />
          </span>
          {snapshot.completion.after}
        </p>
      ) : singleBlock?.kind === "choice" ? (
        <PaperChoiceBlockView
          block={singleBlock}
          answers={answers}
          onChoiceChange={(numbers, selected) => {
            if (graded !== null) return;
            setAnswers((prev) => writeChoiceSelection(prev, numbers, selected));
          }}
        />
      ) : singleBlock?.kind === "matching" ? (
        <PaperMatchingBlockView
          block={singleBlock}
          answers={answers}
          onSelect={(num, val) => {
            if (graded !== null) return;
            setAnswers((prev) => ({ ...prev, [String(num)]: val }));
          }}
        />
      ) : singleBlock?.kind === "map" ? (
        <PaperMapBlockView
          block={singleBlock}
          answers={answers}
          onSelect={(num, val) => {
            if (graded !== null) return;
            setAnswers((prev) => ({ ...prev, [String(num)]: val }));
          }}
        />
      ) : null}

      {graded === null ? (
        <div className={styles.practiceActions}>
          <Button variant="accent" size="compact" onClick={handleSubmit}>
            {copy.notebookSubmitPractice}
          </Button>
        </div>
      ) : (
        <div className={styles.resultBanner}>
          <p className={styles.wroteRow}>
            {status ? <Tag kind={status} /> : null}
            <span>{copy.notebookCorrectAnswer}</span>
            <span className={styles.correctInput}>{answerSummary}</span>
          </p>
          {isSpoken && snapshot.choice ? (
            <p className={styles.analysisLine}>
              <span className={styles.analysisLabel}>{copy.paperReviewSpokenPrompt}</span>
              <span>{snapshot.choice.prompt}</span>
            </p>
          ) : null}
          {isSpoken && snapshot.passageClip
            ? snapshot.clips.map((clip) => (
                <ClipWavePlayer key={clip.id} clip={clip} player={player} label={clip.label} />
              ))
            : null}
          {snapshot.transcript || snapshot.trapDetail ? (
            <div className={styles.analysis}>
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
            </div>
          ) : null}
          <div className={styles.practiceActions}>
            <Button
              variant="local"
              size="compact"
              onClick={() => {
                setAnswers({});
                setGraded(null);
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
