import { AUTO_NEXT_SECONDS } from "../../config";
import type { Blank, Section, Sentence } from "../../content/types";
import { judgeBlank } from "../../lib/judge";
import { type BlankAttempt, type SectionProgress } from "../../lib/storage";

export type PracticeMode = "normal" | "retry" | "blind";

export interface SessionState {
  progress: SectionProgress;
  redoing: boolean;
  countdown: number | null;
  promptSkipped: boolean;
}

export interface StepResult {
  state: SessionState;
  finished: boolean;
}

function same(state: SessionState): StepResult {
  return { state, finished: false };
}

export function findSentence(section: Section, index: number): Sentence | undefined {
  return section.sentences.find((sentence) => sentence.index === index);
}

function wrongBlank(progress: SectionProgress, blank: Blank): boolean {
  const attempt = progress.firstResults[blank.id];
  return attempt !== undefined && !attempt.result.correct;
}

export function queueFor(section: Section, progress: SectionProgress, mode: PracticeMode): number[] {
  if (mode === "retry") {
    return section.sentences
      .filter((sentence) => sentence.blanks.some((blank) => wrongBlank(progress, blank)))
      .map((sentence) => sentence.index);
  }
  return section.sentences.map((sentence) => sentence.index);
}

export function activeBlanks(sentence: Sentence, progress: SectionProgress, mode: PracticeMode): Blank[] {
  if (mode === "retry") return sentence.blanks.filter((blank) => wrongBlank(progress, blank));
  return sentence.blanks;
}

export function unsubmittedCount(section: Section, progress: SectionProgress): number {
  let count = 0;
  for (const sentence of section.sentences) {
    for (const blank of sentence.blanks) {
      if (!progress.firstResults[blank.id]) count += 1;
    }
  }
  return count;
}

function clampIndex(section: Section, index: number): number {
  const last = section.sentences.length - 1;
  if (last < 0) return 0;
  if (!Number.isInteger(index) || index < 0) return 0;
  return Math.min(last, index);
}

function snapIndex(queue: readonly number[], index: number): number {
  if (queue.length === 0) return index;
  if (queue.includes(index)) return index;
  return queue.find((item) => item >= index) ?? queue[0];
}

export function createSession(
  section: Section,
  progress: SectionProgress,
  mode: PracticeMode,
  initialSentenceIndex?: number | null,
): SessionState {
  if (mode === "blind") {
    const startIndex =
      typeof initialSentenceIndex === "number" && Number.isInteger(initialSentenceIndex)
        ? clampIndex(section, initialSentenceIndex)
        : (section.sentences[0]?.index ?? 0);
    return {
      progress: { ...progress, currentIndex: startIndex },
      redoing: false,
      countdown: null,
      promptSkipped: false,
    };
  }
  const queue = queueFor(section, progress, mode);
  const requestedIndex =
    typeof initialSentenceIndex === "number" && Number.isInteger(initialSentenceIndex)
      ? initialSentenceIndex
      : progress.currentIndex;
  const currentIndex = snapIndex(queue, clampIndex(section, requestedIndex));
  const sentence = findSentence(section, currentIndex);
  const blanks = sentence ? activeBlanks(sentence, progress, mode) : [];
  const hasRedoDraft =
    mode === "normal" &&
    blanks.length > 0 &&
    blanks.every((blank) => progress.firstResults[blank.id] !== undefined) &&
    blanks.some((blank) => {
      const shown = progress.retryResults[blank.id] ?? progress.firstResults[blank.id];
      return shown !== undefined && (progress.inputs[blank.id] ?? "") !== shown.input;
    });
  return {
    progress: { ...progress, currentIndex },
    redoing: hasRedoDraft,
    countdown: null,
    promptSkipped: false,
  };
}

export function changeInput(state: SessionState, blankId: string, value: string): StepResult {
  return {
    finished: false,
    state: {
      ...state,
      progress: { ...state.progress, inputs: { ...state.progress.inputs, [blankId]: value } },
    },
  };
}

export function submitSentence(state: SessionState, section: Section, mode: PracticeMode): StepResult {
  if (mode === "blind") return same(state);
  const sentence = findSentence(section, state.progress.currentIndex);
  if (!sentence) return same(state);
  const blanks = activeBlanks(sentence, state.progress, mode);
  if (blanks.length === 0) return same(state);
  const recordRetry = mode === "retry" || state.redoing;
  if (!recordRetry && blanks.every((blank) => state.progress.firstResults[blank.id])) return same(state);

  const firstResults = { ...state.progress.firstResults };
  const retryResults = { ...state.progress.retryResults };
  let allCorrect = true;
  for (const blank of blanks) {
    const input = state.progress.inputs[blank.id] ?? "";
    const attempt: BlankAttempt = { input, result: judgeBlank(input, blank) };
    if (!attempt.result.correct) allCorrect = false;
    if (recordRetry) retryResults[blank.id] = attempt;
    else if (!firstResults[blank.id]) firstResults[blank.id] = attempt;
  }
  return {
    finished: false,
    state: {
      ...state,
      redoing: false,
      countdown: allCorrect ? AUTO_NEXT_SECONDS : null,
      progress: { ...state.progress, firstResults, retryResults },
    },
  };
}

export function redoSentence(state: SessionState, section: Section, mode: PracticeMode): StepResult {
  const sentence = findSentence(section, state.progress.currentIndex);
  if (!sentence) return same(state);
  const inputs = { ...state.progress.inputs };
  for (const blank of activeBlanks(sentence, state.progress, mode)) inputs[blank.id] = "";
  return {
    finished: false,
    state: {
      ...state,
      redoing: true,
      countdown: null,
      progress: { ...state.progress, inputs },
    },
  };
}

export function revealSentence(state: SessionState): StepResult {
  const index = state.progress.currentIndex;
  if (state.progress.revealed.includes(index)) return same(state);
  return {
    finished: false,
    state: {
      ...state,
      progress: { ...state.progress, revealed: [...state.progress.revealed, index] },
    },
  };
}

export function cancelCountdown(state: SessionState): StepResult {
  if (state.countdown === null) return same(state);
  return { finished: false, state: { ...state, countdown: null } };
}

export function goPrevious(state: SessionState, section: Section, mode: PracticeMode): StepResult {
  const queue = queueFor(section, state.progress, mode);
  const position = queue.indexOf(state.progress.currentIndex);
  if (position <= 0) return same(state);
  return {
    finished: false,
    state: {
      ...state,
      redoing: false,
      countdown: null,
      promptSkipped: false,
      progress: { ...state.progress, currentIndex: queue[position - 1] },
    },
  };
}

export function goNext(state: SessionState, section: Section, mode: PracticeMode, now: string): StepResult {
  if (mode === "blind") {
    const queue = queueFor(section, state.progress, mode);
    const position = queue.indexOf(state.progress.currentIndex);
    const hasNext = position >= 0 && position < queue.length - 1;
    if (hasNext) {
      return {
        finished: false,
        state: {
          ...state,
          redoing: false,
          countdown: null,
          promptSkipped: false,
          progress: { ...state.progress, currentIndex: queue[position + 1] },
        },
      };
    }
    return {
      finished: true,
      state: { ...state, redoing: false, countdown: null, promptSkipped: false },
    };
  }
  if (state.promptSkipped) return same(state);
  const queue = queueFor(section, state.progress, mode);
  const position = queue.indexOf(state.progress.currentIndex);
  const hasNext = position >= 0 && position < queue.length - 1;
  if (hasNext) {
    return {
      finished: false,
      state: {
        ...state,
        redoing: false,
        countdown: null,
        progress: { ...state.progress, currentIndex: queue[position + 1] },
      },
    };
  }
  if (mode === "retry" || queue.length === 0) {
    return { finished: mode === "retry", state: { ...state, redoing: false, countdown: null } };
  }
  if (unsubmittedCount(section, state.progress) > 0) {
    return {
      finished: false,
      state: { ...state, redoing: false, countdown: null, promptSkipped: true },
    };
  }
  return {
    finished: true,
    state: {
      ...state,
      redoing: false,
      countdown: null,
      progress: { ...state.progress, completedAt: state.progress.completedAt ?? now },
    },
  };
}

export function goFillSkipped(state: SessionState, section: Section): StepResult {
  const target = section.sentences.find((sentence) =>
    sentence.blanks.some((blank) => !state.progress.firstResults[blank.id]),
  );
  return {
    finished: false,
    state: {
      ...state,
      redoing: false,
      countdown: null,
      promptSkipped: false,
      progress: { ...state.progress, currentIndex: target?.index ?? state.progress.currentIndex },
    },
  };
}

/** 跳过的空按 PRD 记为未作答，不在这里补判已经写下但没提交的草稿。 */
export function acceptSkipped(state: SessionState, section: Section, now: string): StepResult {
  const firstResults = { ...state.progress.firstResults };
  for (const sentence of section.sentences) {
    for (const blank of sentence.blanks) {
      if (firstResults[blank.id]) continue;
      firstResults[blank.id] = {
        input: state.progress.inputs[blank.id] ?? "",
        result: { correct: false, errorType: "empty" },
      };
    }
  }
  return {
    finished: true,
    state: {
      ...state,
      redoing: false,
      countdown: null,
      promptSkipped: false,
      progress: {
        ...state.progress,
        firstResults,
        completedAt: state.progress.completedAt ?? now,
      },
    },
  };
}
