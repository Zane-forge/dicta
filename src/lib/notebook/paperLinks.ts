import { NOTEBOOK_LINKS_STORAGE_KEY } from "../../config";
import type { ErrorType } from "../judge";
import type { PaperAttemptItem } from "../papers/storage";
import type { NotebookStorage } from "./store";

export interface PaperWordLink {
  id: string;
  kind: "wrong" | "saved";
  groupId: string;
  bookId: string;
  bookNumber: number;
  test: number;
  part: number;
  questionNumber: number;
  attemptId: string | null;
  answer: string;
  input: string;
  errorType: ErrorType | null;
  createdAt: string;
}

export interface PaperSentenceLink {
  id: string;
  groupId: string;
  bookId: string;
  bookNumber: number;
  test: number;
  part: number;
  questionNumbers: readonly number[];
  createdAt: string;
}

export interface SavedPaperQuestion {
  id: string;
  groupId: string;
  bookId: string;
  bookNumber: number;
  test: number;
  part: number;
  questionNumbers: readonly number[];
  createdAt: string;
}

export interface NotebookRedoRecord {
  id: string;
  targetType: "word" | "paper";
  targetKey: string;
  correct: boolean;
  input: string;
  errorType: ErrorType | null;
  items?: readonly PaperAttemptItem[];
  createdAt: string;
}

export interface NotebookLinksStore {
  version: 1;
  words: PaperWordLink[];
  sentences: PaperSentenceLink[];
  savedQuestions: SavedPaperQuestion[];
  removedPaperAttempts: string[];
  redos: NotebookRedoRecord[];
}

export type UndoableLinkAction =
  | { type: "paperWord"; record: PaperWordLink }
  | { type: "paperSentence"; record: PaperSentenceLink }
  | { type: "savedQuestion"; record: SavedPaperQuestion }
  | { type: "paperAttempt"; tombstoneId: string }
  | { type: "redo"; record: NotebookRedoRecord };

const ERRORS = new Set<ErrorType>(["empty", "plural", "spelling", "wordCount", "misheard"]);

export function emptyNotebookLinks(): NotebookLinksStore {
  return {
    version: 1,
    words: [],
    sentences: [],
    savedQuestions: [],
    removedPaperAttempts: [],
    redos: [],
  };
}

export function sortQuestionNumbers(numbers: readonly number[]): number[] {
  return [...new Set(numbers)].sort((a, b) => a - b);
}

export function paperQuestionKey(groupId: string, numbers: readonly number[]): string {
  return `${groupId}::${sortQuestionNumbers(numbers).join("-")}`;
}

export function paperAttemptRecordId(attemptId: string, questionKey: string): string {
  return `${attemptId}::${questionKey}`;
}

export function paperWordWrongId(attemptId: string, groupId: string, questionNumber: number): string {
  return `pword-wrong:${attemptId}:${groupId}:${questionNumber}`;
}

export function paperWordSavedId(groupId: string, questionNumber: number): string {
  return `pword-saved:${groupId}:${questionNumber}`;
}

export function paperSentenceId(groupId: string, numbers: readonly number[]): string {
  return `psent:${paperQuestionKey(groupId, numbers)}`;
}

export function hasPaperWordWrong(
  store: NotebookLinksStore,
  attemptId: string,
  groupId: string,
  questionNumber: number,
): boolean {
  const id = paperWordWrongId(attemptId, groupId, questionNumber);
  return store.words.some((item) => item.id === id);
}

export function hasPaperWordSaved(store: NotebookLinksStore, groupId: string, questionNumber: number): boolean {
  const id = paperWordSavedId(groupId, questionNumber);
  return store.words.some((item) => item.id === id);
}

export function hasPaperSentence(store: NotebookLinksStore, groupId: string, numbers: readonly number[]): boolean {
  const id = paperSentenceId(groupId, numbers);
  return store.sentences.some((item) => item.id === id);
}

export function hasSavedPaperQuestion(store: NotebookLinksStore, groupId: string, numbers: readonly number[]): boolean {
  const id = paperQuestionKey(groupId, numbers);
  return store.savedQuestions.some((item) => item.id === id);
}

export function confirmPaperSpellingWrong(
  store: NotebookLinksStore,
  draft: Omit<PaperWordLink, "id" | "kind" | "errorType"> & { attemptId: string },
): NotebookLinksStore {
  const id = paperWordWrongId(draft.attemptId, draft.groupId, draft.questionNumber);
  if (store.words.some((item) => item.id === id)) return store;
  const record: PaperWordLink = {
    ...draft,
    id,
    kind: "wrong",
    errorType: "spelling",
  };
  return { ...store, words: [...store.words, record] };
}

export function setPaperWordSaved(
  store: NotebookLinksStore,
  draft: Omit<PaperWordLink, "id" | "kind" | "errorType">,
  on: boolean,
): NotebookLinksStore {
  const id = paperWordSavedId(draft.groupId, draft.questionNumber);
  const exists = store.words.some((item) => item.id === id);
  if (on === exists) return store;
  if (!on) {
    return { ...store, words: store.words.filter((item) => item.id !== id) };
  }
  const record: PaperWordLink = {
    ...draft,
    id,
    kind: "saved",
    errorType: null,
  };
  return { ...store, words: [...store.words, record] };
}

export function setPaperSentenceSaved(
  store: NotebookLinksStore,
  draft: Omit<PaperSentenceLink, "id" | "questionNumbers"> & { questionNumbers: readonly number[] },
  on: boolean,
): NotebookLinksStore {
  const numbers = sortQuestionNumbers(draft.questionNumbers);
  const id = paperSentenceId(draft.groupId, numbers);
  const exists = store.sentences.some((item) => item.id === id);
  if (on === exists) return store;
  if (!on) {
    return { ...store, sentences: store.sentences.filter((item) => item.id !== id) };
  }
  const record: PaperSentenceLink = { ...draft, id, questionNumbers: numbers };
  return { ...store, sentences: [...store.sentences, record] };
}

export function setSavedPaperQuestion(
  store: NotebookLinksStore,
  draft: Omit<SavedPaperQuestion, "id" | "questionNumbers"> & { questionNumbers: readonly number[] },
  on: boolean,
): NotebookLinksStore {
  const numbers = sortQuestionNumbers(draft.questionNumbers);
  const id = paperQuestionKey(draft.groupId, numbers);
  const exists = store.savedQuestions.some((item) => item.id === id);
  if (on === exists) return store;
  if (!on) {
    return { ...store, savedQuestions: store.savedQuestions.filter((item) => item.id !== id) };
  }
  const record: SavedPaperQuestion = { ...draft, id, questionNumbers: numbers };
  return { ...store, savedQuestions: [...store.savedQuestions, record] };
}

export function recordNotebookRedo(store: NotebookLinksStore, redo: NotebookRedoRecord): NotebookLinksStore {
  if (store.redos.some((item) => item.id === redo.id)) return store;
  return { ...store, redos: [...store.redos, redo] };
}

export function removePaperWordLink(
  store: NotebookLinksStore,
  id: string,
): { store: NotebookLinksStore; undo: UndoableLinkAction | null } {
  const found = store.words.find((item) => item.id === id);
  if (!found) return { store, undo: null };
  return {
    store: { ...store, words: store.words.filter((item) => item.id !== id) },
    undo: { type: "paperWord", record: found },
  };
}

export function removePaperSentenceLink(
  store: NotebookLinksStore,
  id: string,
): { store: NotebookLinksStore; undo: UndoableLinkAction | null } {
  const found = store.sentences.find((item) => item.id === id);
  if (!found) return { store, undo: null };
  return {
    store: { ...store, sentences: store.sentences.filter((item) => item.id !== id) },
    undo: { type: "paperSentence", record: found },
  };
}

export function removeSavedPaperQuestion(
  store: NotebookLinksStore,
  id: string,
): { store: NotebookLinksStore; undo: UndoableLinkAction | null } {
  const found = store.savedQuestions.find((item) => item.id === id);
  if (!found) return { store, undo: null };
  return {
    store: { ...store, savedQuestions: store.savedQuestions.filter((item) => item.id !== id) },
    undo: { type: "savedQuestion", record: found },
  };
}

export function removePaperAttemptRecord(
  store: NotebookLinksStore,
  tombstoneId: string,
): { store: NotebookLinksStore; undo: UndoableLinkAction | null } {
  if (store.removedPaperAttempts.includes(tombstoneId)) return { store, undo: null };
  return {
    store: { ...store, removedPaperAttempts: [...store.removedPaperAttempts, tombstoneId] },
    undo: { type: "paperAttempt", tombstoneId },
  };
}

export function removeNotebookRedo(
  store: NotebookLinksStore,
  id: string,
): { store: NotebookLinksStore; undo: UndoableLinkAction | null } {
  const found = store.redos.find((item) => item.id === id);
  if (!found) return { store, undo: null };
  return {
    store: { ...store, redos: store.redos.filter((item) => item.id !== id) },
    undo: { type: "redo", record: found },
  };
}

export function restoreLinkAction(store: NotebookLinksStore, action: UndoableLinkAction): NotebookLinksStore {
  if (action.type === "paperWord") {
    if (store.words.some((item) => item.id === action.record.id)) return store;
    return { ...store, words: [...store.words, action.record] };
  }
  if (action.type === "paperSentence") {
    if (store.sentences.some((item) => item.id === action.record.id)) return store;
    return { ...store, sentences: [...store.sentences, action.record] };
  }
  if (action.type === "savedQuestion") {
    if (store.savedQuestions.some((item) => item.id === action.record.id)) return store;
    return { ...store, savedQuestions: [...store.savedQuestions, action.record] };
  }
  if (action.type === "paperAttempt") {
    return {
      ...store,
      removedPaperAttempts: store.removedPaperAttempts.filter((id) => id !== action.tombstoneId),
    };
  }
  if (store.redos.some((item) => item.id === action.record.id)) return store;
  return { ...store, redos: [...store.redos, action.record] };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isInt(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 1;
}

function isNumArray(value: unknown): value is number[] {
  return Array.isArray(value) && value.length > 0 && value.every((item) => isInt(item));
}

function parseErrorType(value: unknown): ErrorType | null | undefined {
  if (value === null) return null;
  if (typeof value === "string" && ERRORS.has(value as ErrorType)) return value as ErrorType;
  return undefined;
}

function parseAttemptItems(value: unknown): PaperAttemptItem[] | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value)) return undefined;
  const items: PaperAttemptItem[] = [];
  for (const item of value) {
    if (!isRecord(item) || !isInt(item.number) || typeof item.input !== "string" || typeof item.correct !== "boolean") {
      return undefined;
    }
    const err = parseErrorType(item.errorType);
    if (err === undefined) return undefined;
    items.push({ number: item.number, input: item.input, correct: item.correct, errorType: err });
  }
  return items;
}

export function parseNotebookLinks(value: unknown): NotebookLinksStore | null {
  if (!isRecord(value) || value.version !== 1) return null;
  const words: PaperWordLink[] = [];
  const seenWords = new Set<string>();
  if (Array.isArray(value.words)) {
    for (const item of value.words) {
      if (!isRecord(item)) continue;
      if (typeof item.id !== "string" || !item.id || seenWords.has(item.id)) continue;
      if (item.kind !== "wrong" && item.kind !== "saved") continue;
      if (
        typeof item.groupId !== "string" ||
        typeof item.bookId !== "string" ||
        !isInt(item.bookNumber) ||
        !isInt(item.test) ||
        !isInt(item.part) ||
        !isInt(item.questionNumber) ||
        (item.attemptId !== null && typeof item.attemptId !== "string") ||
        typeof item.answer !== "string" ||
        typeof item.input !== "string" ||
        typeof item.createdAt !== "string"
      ) {
        continue;
      }
      const err = parseErrorType(item.errorType);
      if (err === undefined) continue;
      seenWords.add(item.id);
      words.push({
        id: item.id,
        kind: item.kind,
        groupId: item.groupId,
        bookId: item.bookId,
        bookNumber: item.bookNumber,
        test: item.test,
        part: item.part,
        questionNumber: item.questionNumber,
        attemptId: item.attemptId,
        answer: item.answer,
        input: item.input,
        errorType: err,
        createdAt: item.createdAt,
      });
    }
  }

  const sentences: PaperSentenceLink[] = [];
  const seenSentences = new Set<string>();
  if (Array.isArray(value.sentences)) {
    for (const item of value.sentences) {
      if (!isRecord(item) || typeof item.id !== "string" || !item.id || seenSentences.has(item.id)) continue;
      if (
        typeof item.groupId !== "string" ||
        typeof item.bookId !== "string" ||
        !isInt(item.bookNumber) ||
        !isInt(item.test) ||
        !isInt(item.part) ||
        !isNumArray(item.questionNumbers) ||
        typeof item.createdAt !== "string"
      ) {
        continue;
      }
      seenSentences.add(item.id);
      sentences.push({
        id: item.id,
        groupId: item.groupId,
        bookId: item.bookId,
        bookNumber: item.bookNumber,
        test: item.test,
        part: item.part,
        questionNumbers: sortQuestionNumbers(item.questionNumbers),
        createdAt: item.createdAt,
      });
    }
  }

  const savedQuestions: SavedPaperQuestion[] = [];
  const seenSaved = new Set<string>();
  if (Array.isArray(value.savedQuestions)) {
    for (const item of value.savedQuestions) {
      if (!isRecord(item) || typeof item.id !== "string" || !item.id || seenSaved.has(item.id)) continue;
      if (
        typeof item.groupId !== "string" ||
        typeof item.bookId !== "string" ||
        !isInt(item.bookNumber) ||
        !isInt(item.test) ||
        !isInt(item.part) ||
        !isNumArray(item.questionNumbers) ||
        typeof item.createdAt !== "string"
      ) {
        continue;
      }
      seenSaved.add(item.id);
      savedQuestions.push({
        id: item.id,
        groupId: item.groupId,
        bookId: item.bookId,
        bookNumber: item.bookNumber,
        test: item.test,
        part: item.part,
        questionNumbers: sortQuestionNumbers(item.questionNumbers),
        createdAt: item.createdAt,
      });
    }
  }

  const removedPaperAttempts = Array.isArray(value.removedPaperAttempts)
    ? [...new Set(value.removedPaperAttempts.filter((id): id is string => typeof id === "string" && id.length > 0))]
    : [];

  const redos: NotebookRedoRecord[] = [];
  const seenRedos = new Set<string>();
  if (Array.isArray(value.redos)) {
    for (const item of value.redos) {
      if (!isRecord(item) || typeof item.id !== "string" || !item.id || seenRedos.has(item.id)) continue;
      if (item.targetType !== "word" && item.targetType !== "paper") continue;
      if (
        typeof item.targetKey !== "string" ||
        typeof item.correct !== "boolean" ||
        typeof item.input !== "string" ||
        typeof item.createdAt !== "string"
      ) {
        continue;
      }
      const err = parseErrorType(item.errorType);
      if (err === undefined) continue;
      const parsedItems = parseAttemptItems(item.items);
      if (item.items !== undefined && !parsedItems) continue;
      seenRedos.add(item.id);
      redos.push({
        id: item.id,
        targetType: item.targetType,
        targetKey: item.targetKey,
        correct: item.correct,
        input: item.input,
        errorType: err,
        ...(parsedItems ? { items: parsedItems } : {}),
        createdAt: item.createdAt,
      });
    }
  }

  return { version: 1, words, sentences, savedQuestions, removedPaperAttempts, redos };
}

function browserStorage(): NotebookStorage | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

export function loadNotebookLinks(storage?: NotebookStorage): NotebookLinksStore {
  const target = storage ?? browserStorage();
  if (!target) return emptyNotebookLinks();
  try {
    const raw = target.getItem(NOTEBOOK_LINKS_STORAGE_KEY);
    if (!raw) return emptyNotebookLinks();
    return parseNotebookLinks(JSON.parse(raw) as unknown) ?? emptyNotebookLinks();
  } catch {
    return emptyNotebookLinks();
  }
}

export function saveNotebookLinks(store: NotebookLinksStore, storage?: NotebookStorage): boolean {
  const target = storage ?? browserStorage();
  if (!target) return false;
  try {
    target.setItem(NOTEBOOK_LINKS_STORAGE_KEY, JSON.stringify(store));
    return true;
  } catch {
    return false;
  }
}
