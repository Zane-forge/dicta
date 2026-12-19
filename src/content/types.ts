import type { ExamId } from "../lib/exam";

/** 根目录：已接入的题库清单；新增教材只加一条，不改页面组件。 */
export interface BooksCatalog {
  books: BookCatalogEntry[];
}

export interface BookCatalogEntry {
  id: string;
  title: string;
  /** 相对于 /content/ 的目录名，如 cam20 */
  path: string;
  exam?: ExamId;
  year?: number;
  month?: number;
  variant?: number;
}

export interface ContentIndex {
  book: string;
  sections: SectionMeta[];
}

export interface SectionMeta {
  id: string;
  test: number;
  section: number;
  title: string;
  sentenceCount: number;
  blankCount: number;
  keyPointCount: number;
}

export interface Section {
  id: string;
  test: number;
  section: number;
  title: string;
  sentences: Sentence[];
}

export interface Sentence {
  index: number;
  audio: string;
  start: number;
  end: number;
  text: string;
  blanks: Blank[];
}

export interface Blank {
  id: string;
  kind: "keypoint" | "frequent";
  questionNo: number | null;
  charStart: number;
  charEnd: number;
  answer: string;
  accepted: string[];
}
