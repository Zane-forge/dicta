import type { ExamId } from "../exam";

export type ListeningKind = "news" | "dialogue" | "passage" | "lecture";

/** 按考试开放对应的听力类型：四级新闻/对话/篇章，六级对话/篇章/讲座，雅思对话/篇章。 */
export function listeningKindsForExam(exam: ExamId): ListeningKind[] {
  if (exam === "cet4") return ["news", "dialogue", "passage"];
  if (exam === "cet6") return ["dialogue", "passage", "lecture"];
  return ["dialogue", "passage"];
}

export function listeningKindEnabled(kind: ListeningKind): boolean {
  return kind === "dialogue" || kind === "news" || kind === "passage" || kind === "lecture";
}
