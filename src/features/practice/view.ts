import type { ProgressSegment } from "../../components/ProgressBar";
import type { Blank, Section, Sentence } from "../../content/types";
import type { BlankAttempt, SectionProgress } from "../../lib/storage";
import {
  activeBlanks,
  findSentence,
  queueFor,
  unsubmittedCount,
  type PracticeMode,
  type SessionState,
} from "./session";

export interface BlankView {
  blank: Blank;
  editable: boolean;
  value: string;
  attempt: BlankAttempt | undefined;
}

export interface PracticeView {
  position: number;
  total: number;
  isLast: boolean;
  segments: ProgressSegment[];
  sentence: Sentence | null;
  listenOnly: boolean;
  revealed: boolean;
  blanks: BlankView[];
  hiddenBlankIds: ReadonlySet<string>;
  showTranscript: boolean;
  showRedo: boolean;
  canSubmit: boolean;
  canGoPrevious: boolean;
  countdown: number | null;
  skippedCount: number | null;
  redoing: boolean;
}

function shownAttempt(
  progress: SectionProgress,
  blank: Blank,
  mode: PracticeMode,
  redoing: boolean,
): BlankAttempt | undefined {
  if (redoing) return undefined;
  if (mode === "retry") return progress.retryResults[blank.id];
  return progress.retryResults[blank.id] ?? progress.firstResults[blank.id];
}

function segmentFor(
  sentence: Sentence,
  progress: SectionProgress,
  mode: PracticeMode,
  currentIndex: number,
): ProgressSegment {
  if (mode === "blind") return sentence.index < currentIndex ? "submitted" : "remaining";
  const blanks = activeBlanks(sentence, progress, mode);
  const done = (blank: Blank): boolean =>
    mode === "retry" ? progress.retryResults[blank.id] !== undefined : progress.firstResults[blank.id] !== undefined;
  if (blanks.length === 0) return sentence.index < currentIndex ? "submitted" : "remaining";
  if (blanks.every(done)) return "submitted";
  if (sentence.index < currentIndex) return "skipped";
  return "remaining";
}

export function deriveView(section: Section, state: SessionState, mode: PracticeMode): PracticeView {
  const queue = queueFor(section, state.progress, mode);
  const position = queue.indexOf(state.progress.currentIndex);
  const sentence = findSentence(section, state.progress.currentIndex) ?? null;
  const blanks = sentence === null ? [] : activeBlanks(sentence, state.progress, mode);
  const blankViews = blanks.map((blank) => ({
    blank,
    attempt: shownAttempt(state.progress, blank, mode, state.redoing),
    value: state.progress.inputs[blank.id] ?? "",
    editable: shownAttempt(state.progress, blank, mode, state.redoing) === undefined,
  }));
  const graded = blankViews.length > 0 && blankViews.every((item) => item.attempt !== undefined);
  const allCorrect = graded && blankViews.every((item) => item.attempt?.result.correct === true);
  const hiddenBlankIds = new Set(
    (sentence?.blanks ?? []).filter((blank) => !blanks.some((active) => active.id === blank.id)).map((blank) => blank.id),
  );
  return {
    position: position >= 0 ? position + 1 : 0,
    total: queue.length,
    isLast: queue.length === 0 || position >= queue.length - 1,
    segments: queue.map((index) => {
      const item = findSentence(section, index);
      return item ? segmentFor(item, state.progress, mode, state.progress.currentIndex) : "remaining";
    }),
    sentence,
    listenOnly: sentence !== null && sentence.blanks.length === 0,
    revealed: sentence !== null && state.progress.revealed.includes(sentence.index),
    blanks: blankViews,
    hiddenBlankIds,
    showTranscript: graded && !allCorrect,
    showRedo: graded,
    canSubmit: mode !== "blind" && blankViews.length > 0 && !graded,
    canGoPrevious: position > 0,
    countdown: state.countdown,
    skippedCount: mode === "blind" || !state.promptSkipped ? null : unsubmittedCount(section, state.progress),
    redoing: state.redoing,
  };
}
