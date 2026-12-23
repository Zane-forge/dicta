import { PAPER_BROWSE_EXAM_KEY_PREFIX, PAPER_BROWSE_STORAGE_KEY } from "../../config";
import { isCetExam, type ExamId } from "../exam";
import type { VisualModeStorage } from "../visualMode";
import {
  isQuestionKind,
  type PaperBookFilter,
  type PaperBrowsePreference,
  type PaperTypeFilter,
} from "./types";

function storageKeyForExam(exam: ExamId): string {
  return exam === "ielts" ? PAPER_BROWSE_STORAGE_KEY : `${PAPER_BROWSE_EXAM_KEY_PREFIX}${exam}`;
}

function browserStorage(): VisualModeStorage | null {
  try {
    if (typeof localStorage === "undefined") return null;
    return localStorage;
  } catch {
    return null;
  }
}

export function defaultPaperBrowse(exam: ExamId = "ielts"): PaperBrowsePreference {
  return {
    mode: "book",
    type: { kind: isCetExam(exam) ? "choice" : "completion", part: "all" },
    book: { bookId: null, test: null, page: 1 },
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function positiveInt(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 1) return null;
  return value;
}

function readType(value: unknown, exam: ExamId = "ielts"): PaperTypeFilter {
  const base = defaultPaperBrowse(exam).type;
  if (!isRecord(value)) return base;
  if (isQuestionKind(value.kind)) base.kind = value.kind;
  if (isCetExam(exam)) base.kind = "choice";
  if (value.part === "all") base.part = "all";
  else {
    const part = positiveInt(value.part);
    if (part !== null) base.part = part;
  }
  return base;
}

function readBook(value: unknown): PaperBookFilter {
  const base = defaultPaperBrowse().book;
  if (!isRecord(value)) return base;
  if (value.bookId === null) base.bookId = null;
  else if (typeof value.bookId === "string" && value.bookId.length > 0) base.bookId = value.bookId;
  const test = value.test === null ? null : positiveInt(value.test);
  if (value.test === null || test !== null) base.test = test;
  const page = positiveInt(value.page);
  if (page !== null) base.page = page;
  return base;
}

/** 整段损坏或方式字段不认识时回到按套卷/按考次；其余字段只修坏掉的那一项。 */
export function parsePaperBrowse(raw: string, exam: ExamId = "ielts"): PaperBrowsePreference {
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return defaultPaperBrowse(exam);
  }
  if (!isRecord(data)) return defaultPaperBrowse(exam);
  if (data.mode !== "type" && data.mode !== "book") return defaultPaperBrowse(exam);
  return {
    mode: data.mode,
    type: readType(data.type, exam),
    book: readBook(data.book),
  };
}

export function readPaperBrowse(
  storage: VisualModeStorage | null = browserStorage(),
  exam: ExamId = "ielts",
): PaperBrowsePreference {
  if (storage === null) return defaultPaperBrowse(exam);
  try {
    const raw = storage.getItem(storageKeyForExam(exam));
    if (raw === null) return defaultPaperBrowse(exam);
    return parsePaperBrowse(raw, exam);
  } catch {
    return defaultPaperBrowse(exam);
  }
}

/** 写失败时不抛出。调用方仍应采用本次选择。 */
export function writePaperBrowse(
  preference: PaperBrowsePreference,
  storage: VisualModeStorage | null = browserStorage(),
  exam: ExamId = "ielts",
): void {
  if (storage === null) return;
  try {
    storage.setItem(storageKeyForExam(exam), JSON.stringify(preference));
  } catch {
    /* 偏好写不进去时仍允许本次会话内切换。 */
  }
}

export function paperBrowseEqual(a: PaperBrowsePreference, b: PaperBrowsePreference): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}
