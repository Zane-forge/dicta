import { judgeBlank } from "../../src/lib/judge/index.ts";
import type { ErrorType } from "../../src/lib/judge/types.ts";
import { HttpError } from "../errors.ts";
import type { TimedDialogueSentence } from "./types.ts";

export interface GradedBlank {
  id: string;
  kind: "frequent";
  questionNo: null;
  charStart: number;
  charEnd: number;
  answer: string;
  accepted: string[];
  input: string;
  correct: boolean;
  errorType: ErrorType | null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** 只判这一句。答案在提交之后才离开服务端。 */
export function gradeDialogueSentence(
  sentence: TimedDialogueSentence,
  inputs: unknown,
): { index: number; text: string; blanks: GradedBlank[] } {
  if (!isRecord(inputs)) throw new HttpError(400, "INVALID_INPUTS", "请提交这一句的填空");
  const blanks = [...sentence.blanks].sort((a, b) => a.charStart - b.charStart || a.charEnd - b.charEnd);
  return {
    index: sentence.index,
    text: sentence.text,
    blanks: blanks.map((blank) => {
      const raw = inputs[blank.id];
      const input = typeof raw === "string" ? raw.slice(0, 200) : "";
      const result = judgeBlank(input, { answer: blank.answer, accepted: blank.accepted ?? [] });
      return {
        id: blank.id,
        kind: "frequent",
        questionNo: null,
        charStart: blank.charStart,
        charEnd: blank.charEnd,
        answer: blank.answer,
        accepted: blank.accepted ?? [],
        input,
        correct: result.correct,
        errorType: result.errorType,
      };
    }),
  };
}
