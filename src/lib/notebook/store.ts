import { NOTEBOOK_STORAGE_KEY } from "../../config";
import { emptyNotebook } from "./model";
import type { NotebookEntry, NotebookKind, NotebookStore } from "./types";
import type { ErrorType } from "../judge";

export interface NotebookStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

const BOOK_ID = /^[a-z0-9]+$/;
const SECTION_ID = /^t[1-4]s[1-4]$/;
const KINDS = new Set<NotebookKind>(["wrong", "saved", "sentence"]);
const ERRORS = new Set<ErrorType>(["empty", "plural", "spelling", "wordCount", "misheard"]);
const BLOCKED_KEYS = new Set(["__proto__", "constructor", "prototype"]);

function browserStorage(): NotebookStorage | null {
  try {
    if (typeof localStorage === "undefined") return null;
    return localStorage;
  } catch {
    return null;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isIndex(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 && value < 10_000;
}

function parseEpochs(value: unknown): Record<string, number> {
  if (!isRecord(value)) return {};
  const epochs: Record<string, number> = {};
  for (const [key, item] of Object.entries(value)) {
    if (BLOCKED_KEYS.has(key) || !isIndex(item)) continue;
    const parts = key.split(":");
    if (parts.length !== 2 || !BOOK_ID.test(parts[0] ?? "") || !SECTION_ID.test(parts[1] ?? "")) continue;
    epochs[key] = item;
  }
  return epochs;
}

function parseEntry(value: unknown): NotebookEntry | null {
  if (!isRecord(value)) return null;
  if (typeof value.id !== "string" || value.id.length === 0 || value.id.length > 300) return null;
  if (typeof value.submissionId !== "string" || value.submissionId.length === 0 || value.submissionId.length > 300) {
    return null;
  }
  if (typeof value.kind !== "string" || !KINDS.has(value.kind as NotebookKind)) return null;
  const kind = value.kind as NotebookKind;
  if (typeof value.bookId !== "string" || !BOOK_ID.test(value.bookId)) return null;
  if (typeof value.sectionId !== "string" || !SECTION_ID.test(value.sectionId)) return null;
  if (!isIndex(value.sentenceIndex)) return null;
  if (typeof value.blankId !== "string" || value.blankId.length > 80) return null;
  if (typeof value.answer !== "string" || value.answer.length > 200) return null;
  if (typeof value.input !== "string" || value.input.length > 200) return null;
  if (!(value.errorType === null || (typeof value.errorType === "string" && ERRORS.has(value.errorType as ErrorType)))) {
    return null;
  }
  if (!isIndex(value.epoch)) return null;
  if (typeof value.createdAt !== "string" || value.createdAt.length === 0 || value.createdAt.length > 40) return null;
  if (kind === "sentence" && (value.blankId !== "" || value.answer !== "" || value.errorType !== null)) return null;
  if (kind !== "sentence" && value.blankId.length === 0) return null;
  if (kind === "saved" && value.errorType !== null) return null;
  if (kind === "wrong" && value.errorType === null) return null;
  return {
    id: value.id,
    submissionId: value.submissionId,
    kind,
    bookId: value.bookId,
    sectionId: value.sectionId,
    sentenceIndex: value.sentenceIndex,
    blankId: value.blankId,
    answer: value.answer,
    input: value.input,
    errorType: value.errorType as ErrorType | null,
    epoch: value.epoch,
    createdAt: value.createdAt,
  };
}

export function parseNotebook(value: unknown): NotebookStore | null {
  if (!isRecord(value) || value.version !== 1 || !Array.isArray(value.entries)) return null;
  const entries: NotebookEntry[] = [];
  const seen = new Set<string>();
  for (const item of value.entries) {
    const entry = parseEntry(item);
    if (!entry || seen.has(entry.id)) continue;
    seen.add(entry.id);
    entries.push(entry);
  }
  return { version: 1, epochs: parseEpochs(value.epochs), entries };
}

export function loadNotebook(storage?: NotebookStorage): NotebookStore {
  const target = storage ?? browserStorage();
  if (target === null) return emptyNotebook();
  try {
    const raw = target.getItem(NOTEBOOK_STORAGE_KEY);
    if (raw === null) return emptyNotebook();
    return parseNotebook(JSON.parse(raw) as unknown) ?? emptyNotebook();
  } catch {
    return emptyNotebook();
  }
}

/** 失败时返回 false，调用方不能把它显示成已记下。 */
export function saveNotebook(store: NotebookStore, storage?: NotebookStorage): boolean {
  const target = storage ?? browserStorage();
  if (target === null) return false;
  try {
    target.setItem(NOTEBOOK_STORAGE_KEY, JSON.stringify(store));
    return true;
  } catch {
    return false;
  }
}
