export type ErrorType = "empty" | "plural" | "spelling" | "wordCount" | "misheard";

export interface JudgeResult {
  correct: boolean;
  errorType: ErrorType | null;
}
