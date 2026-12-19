import type { ExamId } from "../exam";

export type ListeningKind = "news" | "dialogue" | "passage" | "lecture";

/** 首版只开放对话。其余类型跟考试出现，但不可选。 */
export function listeningKindsForExam(exam: ExamId): ListeningKind[] {
  if (exam === "cet4") return ["news", "dialogue", "passage"];
  if (exam === "cet6") return ["dialogue", "passage", "lecture"];
  return ["dialogue", "passage"];
}

export function listeningKindEnabled(kind: ListeningKind): boolean {
  return kind === "dialogue";
}
