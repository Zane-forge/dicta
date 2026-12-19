import type { Blank } from "../../content/types";
import { classifyError } from "./classify";
import { answersEquivalent } from "./compare";
import { normalizeAnswer } from "./normalize";
import type { ErrorType, JudgeResult } from "./types";

export type { ErrorType, JudgeResult };

export function judgeBlank(input: string, blank: Pick<Blank, "answer" | "accepted">): JudgeResult {
  const normalizedInput = normalizeAnswer(input);
  const candidates = [blank.answer, ...blank.accepted].map((item) => normalizeAnswer(item));
  if (candidates.some((candidate) => answersEquivalent(normalizedInput, candidate))) {
    return { correct: true, errorType: null };
  }
  return { correct: false, errorType: classifyError(normalizedInput, candidates) };
}
