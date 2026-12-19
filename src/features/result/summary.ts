import type { Section } from "../../content/types";
import type { ErrorType } from "../../lib/judge";
import type { ProgressStore, SectionProgress } from "../../lib/storage";

const ERROR_ORDER: readonly ErrorType[] = ["empty", "plural", "spelling", "wordCount", "misheard"];

export interface MistakeItem {
  blankId: string;
  sentenceIndex: number;
  audio: string;
  input: string;
  answer: string;
  errorType: ErrorType;
}

export interface ResultSummary {
  correct: number;
  total: number;
  accuracy: number;
  keyPoint: { correct: number; total: number } | null;
  errors: { type: ErrorType; count: number }[];
  mistakes: MistakeItem[];
}

/** 成绩只看 firstResults。没提交的空算进总数，但不编造成绩。 */
export function summarize(section: Section, progress: SectionProgress): ResultSummary {
  let correct = 0;
  let keyCorrect = 0;
  let keyTotal = 0;
  const counts = new Map<ErrorType, number>();
  const mistakes: MistakeItem[] = [];
  const sentences = [...section.sentences].sort((left, right) => left.index - right.index);
  for (const sentence of sentences) {
    const blanks = [...sentence.blanks].sort((left, right) => left.charStart - right.charStart);
    for (const blank of blanks) {
      if (blank.kind === "keypoint") keyTotal += 1;
      const attempt = progress.firstResults[blank.id];
      if (attempt?.result.correct) {
        correct += 1;
        if (blank.kind === "keypoint") keyCorrect += 1;
        continue;
      }
      const errorType = attempt?.result.errorType;
      if (!errorType) continue;
      counts.set(errorType, (counts.get(errorType) ?? 0) + 1);
      mistakes.push({
        blankId: blank.id,
        sentenceIndex: sentence.index,
        audio: sentence.audio,
        input: attempt.input,
        answer: blank.answer,
        errorType,
      });
    }
  }
  const total = sentences.reduce((sum, sentence) => sum + sentence.blanks.length, 0);
  return {
    correct,
    total,
    accuracy: total === 0 ? 0 : Math.min(100, Math.round((correct / total) * 100)),
    keyPoint: keyTotal === 0 ? null : { correct: keyCorrect, total: keyTotal },
    errors: ERROR_ORDER.filter((type) => (counts.get(type) ?? 0) > 0).map((type) => ({
      type,
      count: counts.get(type) ?? 0,
    })),
    mistakes,
  };
}

export function nextSectionId(ids: readonly string[], currentId: string): string | null {
  const index = ids.indexOf(currentId);
  if (index < 0 || index + 1 >= ids.length) return null;
  return ids[index + 1] ?? null;
}

export function withoutSection(store: ProgressStore, sectionId: string): ProgressStore {
  const sections = { ...store.sections };
  delete sections[sectionId];
  return {
    lastSectionId: store.lastSectionId === sectionId ? null : store.lastSectionId,
    sections,
  };
}
