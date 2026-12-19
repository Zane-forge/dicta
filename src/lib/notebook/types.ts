import type { ErrorType } from "../judge";

export type NotebookKind = "wrong" | "saved" | "sentence";

/** 一条出现。错词按次累加；收藏的词和整句各空、各句只留一条。 */
export interface NotebookEntry {
  id: string;
  submissionId: string;
  kind: NotebookKind;
  bookId: string;
  sectionId: string;
  sentenceIndex: number;
  blankId: string;
  answer: string;
  input: string;
  errorType: ErrorType | null;
  epoch: number;
  createdAt: string;
}

export interface NotebookStore {
  version: 1;
  epochs: Record<string, number>;
  entries: NotebookEntry[];
}

export interface WrongDraft {
  id: string;
  submissionId: string;
  bookId: string;
  sectionId: string;
  sentenceIndex: number;
  blankId: string;
  answer: string;
  input: string;
  errorType: ErrorType;
  epoch: number;
  createdAt: string;
}

export interface SavedDraft {
  bookId: string;
  sectionId: string;
  sentenceIndex: number;
  blankId: string;
  answer: string;
  input: string;
  epoch: number;
  createdAt: string;
}

export interface SentenceDraft {
  bookId: string;
  sectionId: string;
  sentenceIndex: number;
  epoch: number;
  createdAt: string;
}

export interface FirstWrongDraft {
  bookId: string;
  sectionId: string;
  sentenceIndex: number;
  blankId: string;
  answer: string;
  input: string;
  errorType: ErrorType;
  epoch: number;
  createdAt: string;
}
