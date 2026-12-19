import { PAPER_ACTIVITY_STORAGE_KEY } from "../../config";
import { judgeBlank, type ErrorType } from "../judge";
import { normalizeAnswer } from "../judge/normalize";
import { readChoiceSelection, type PaperChoiceQuestion, type PaperGroupDetail } from "./content";
import { isIsoTime, type AttemptSummary, type DraftSummary, type PaperActivity } from "./types";

export interface PaperDraftRecord {
  groupId: string;
  answers: Record<string, string>;
  audioTime: number;
  filled: number;
  total: number;
  updatedAt: string;
}

export interface PaperAttemptItem {
  number: number;
  input: string;
  correct: boolean;
  errorType: ErrorType | null;
}

export interface PaperAttemptRecord {
  id: string;
  groupId: string;
  correct: number;
  total: number;
  accuracy: number;
  submittedAt: string;
  stamped?: true;
  stampedAt?: string;
  items: readonly PaperAttemptItem[];
}

export interface PaperActivityStore {
  version: 1;
  drafts: Record<string, PaperDraftRecord>;
  attempts: readonly PaperAttemptRecord[];
}

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

const ERROR_TYPES: readonly ErrorType[] = ["empty", "plural", "spelling", "wordCount", "misheard"];

export function emptyPaperActivityStore(): PaperActivityStore {
  return { version: 1, drafts: {}, attempts: [] };
}

function browserStorage(): StorageLike | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isErrorType(value: unknown): value is ErrorType {
  return typeof value === "string" && (ERROR_TYPES as readonly string[]).includes(value);
}

function isDraftRecord(value: unknown): value is PaperDraftRecord {
  if (!isRecord(value)) return false;
  if (typeof value.groupId !== "string" || value.groupId.length === 0) return false;
  if (!isRecord(value.answers)) return false;
  if (!Object.values(value.answers).every((item) => typeof item === "string")) return false;
  if (typeof value.audioTime !== "number" || !Number.isFinite(value.audioTime) || value.audioTime < 0) return false;
  if (typeof value.filled !== "number" || !Number.isInteger(value.filled) || value.filled < 0) return false;
  if (typeof value.total !== "number" || !Number.isInteger(value.total) || value.total < 1) return false;
  return isIsoTime(value.updatedAt);
}

function isAttemptItem(value: unknown): value is PaperAttemptItem {
  if (!isRecord(value)) return false;
  if (typeof value.number !== "number" || !Number.isInteger(value.number) || value.number < 1) return false;
  if (typeof value.input !== "string") return false;
  if (typeof value.correct !== "boolean") return false;
  return value.errorType === null || isErrorType(value.errorType);
}

function isAttemptRecord(value: unknown): value is PaperAttemptRecord {
  if (!isRecord(value)) return false;
  if (typeof value.id !== "string" || value.id.length === 0) return false;
  if (typeof value.groupId !== "string" || value.groupId.length === 0) return false;
  if (typeof value.correct !== "number" || !Number.isInteger(value.correct) || value.correct < 0) return false;
  if (typeof value.total !== "number" || !Number.isInteger(value.total) || value.total < 1) return false;
  if (typeof value.accuracy !== "number" || !Number.isInteger(value.accuracy) || value.accuracy < 0 || value.accuracy > 100) {
    return false;
  }
  if (value.stamped !== undefined && value.stamped !== true) return false;
  if (value.stampedAt !== undefined && (!isIsoTime(value.stampedAt) || !Number.isFinite(Date.parse(value.stampedAt)))) return false;
  if (!isIsoTime(value.submittedAt)) return false;
  return Array.isArray(value.items) && value.items.every((item) => isAttemptItem(item));
}

export function formatLocalIso(now: Date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  const offsetMinutes = -now.getTimezoneOffset();
  const sign = offsetMinutes >= 0 ? "+" : "-";
  const abs = Math.abs(offsetMinutes);
  const offset = `${sign}${pad(Math.floor(abs / 60))}:${pad(abs % 60)}`;
  return (
    `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}` +
    `T${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}${offset}`
  );
}

export function readPaperActivityStore(storage: StorageLike | null = browserStorage()): PaperActivityStore {
  if (!storage) return emptyPaperActivityStore();
  try {
    const raw = storage.getItem(PAPER_ACTIVITY_STORAGE_KEY);
    if (!raw) return emptyPaperActivityStore();
    const parsed: unknown = JSON.parse(raw);
    if (!isRecord(parsed) || parsed.version !== 1) return emptyPaperActivityStore();

    const drafts: Record<string, PaperDraftRecord> = {};
    if (isRecord(parsed.drafts)) {
      for (const [key, item] of Object.entries(parsed.drafts)) {
        if (isDraftRecord(item) && item.groupId === key) drafts[key] = item;
      }
    }

    const attempts: PaperAttemptRecord[] = [];
    if (Array.isArray(parsed.attempts)) {
      for (const item of parsed.attempts) {
        if (isAttemptRecord(item)) attempts.push(item);
      }
    }

    return { version: 1, drafts, attempts };
  } catch {
    return emptyPaperActivityStore();
  }
}

export function writePaperActivityStore(
  store: PaperActivityStore,
  storage: StorageLike | null = browserStorage(),
): boolean {
  if (!storage) return false;
  try {
    storage.setItem(PAPER_ACTIVITY_STORAGE_KEY, JSON.stringify(store));
    return true;
  } catch {
    return false;
  }
}

export function toPaperActivity(store: PaperActivityStore): PaperActivity {
  const drafts: DraftSummary[] = Object.values(store.drafts).map((draft) => ({
    groupId: draft.groupId,
    filled: draft.filled,
    total: draft.total,
    updatedAt: draft.updatedAt,
  }));
  const attempts: AttemptSummary[] = store.attempts.map((attempt) => ({
    id: attempt.id,
    groupId: attempt.groupId,
    correct: attempt.correct,
    total: attempt.total,
    submittedAt: attempt.submittedAt,
  }));
  return { drafts, attempts };
}

export function countFilledAnswers(answers: Record<string, string>, questionNumbers: readonly number[]): number {
  let count = 0;
  for (const num of questionNumbers) {
    if ((answers[String(num)] ?? "").trim().length > 0) count += 1;
  }
  return count;
}

export function savePaperDraft(
  store: PaperActivityStore,
  groupId: string,
  answers: Record<string, string>,
  questionNumbers: readonly number[],
  audioTime: number,
  now: Date = new Date(),
): PaperActivityStore {
  const filled = countFilledAnswers(answers, questionNumbers);
  if (filled === 0) {
    return clearPaperDraft(store, groupId);
  }
  const cleanAnswers: Record<string, string> = {};
  for (const num of questionNumbers) {
    const key = String(num);
    const val = answers[key];
    if (typeof val === "string" && val.length > 0) cleanAnswers[key] = val;
  }
  const safeTime = Number.isFinite(audioTime) && audioTime > 0 ? Math.round(audioTime * 10) / 10 : 0;
  return {
    ...store,
    drafts: {
      ...store.drafts,
      [groupId]: {
        groupId,
        answers: cleanAnswers,
        audioTime: safeTime,
        filled,
        total: questionNumbers.length,
        updatedAt: formatLocalIso(now),
      },
    },
  };
}

export function clearPaperDraft(store: PaperActivityStore, groupId: string): PaperActivityStore {
  if (!(groupId in store.drafts)) return store;
  const nextDrafts = { ...store.drafts };
  delete nextDrafts[groupId];
  return { ...store, drafts: nextDrafts };
}

/** 雅思选择题判分：单选精确比对；多选（如五选二）不限顺序，命中一个得一分，漏选记未作答。 */
function gradeChoiceQuestion(q: PaperChoiceQuestion, answers: Record<string, string>): PaperAttemptItem[] {
  const picked = readChoiceSelection(answers, q.numbers);
  const answerSet = new Set(q.answers.map((item) => item.toUpperCase()));
  const hits = picked.filter((letter) => answerSet.has(letter));
  const misses = picked.filter((letter) => !answerSet.has(letter));

  return q.numbers.map((number, index) => {
    if (index < hits.length) {
      return { number, input: hits[index] ?? "", correct: true, errorType: null };
    }
    const missIdx = index - hits.length;
    if (missIdx < misses.length) {
      return { number, input: misses[missIdx] ?? "", correct: false, errorType: "misheard" };
    }
    return { number, input: "", correct: false, errorType: "empty" };
  });
}

export function gradePaperSubmission(
  detail: PaperGroupDetail,
  answers: Record<string, string>,
  existingAttemptCount: number,
  now: Date = new Date(),
): PaperAttemptRecord {
  const items: PaperAttemptItem[] = [];
  for (const block of detail.blocks) {
    if (block.kind === "completion") {
      for (const section of block.sections) {
        for (const q of section.questions) {
          const input = answers[String(q.number)] ?? "";
          const result = judgeBlank(input, { answer: q.answer, accepted: [...q.accepted] });
          items.push({
            number: q.number,
            input,
            correct: result.correct,
            errorType: result.errorType,
          });
        }
      }
    } else if (block.kind === "choice") {
      for (const q of block.questions) {
        items.push(...gradeChoiceQuestion(q, answers));
      }
    } else {
      for (const q of block.questions) {
        const picked = normalizeAnswer(answers[String(q.number)] ?? "").toUpperCase();
        if (!picked) {
          items.push({ number: q.number, input: "", correct: false, errorType: "empty" });
        } else if (picked === q.answer.toUpperCase()) {
          items.push({ number: q.number, input: picked, correct: true, errorType: null });
        } else {
          items.push({ number: q.number, input: picked, correct: false, errorType: "misheard" });
        }
      }
    }
  }
  const correct = items.filter((item) => item.correct).length;
  const total = items.length;
  const accuracy = total === 0 ? 0 : Math.round((correct / total) * 100);
  const sequence = existingAttemptCount + 1;
  return {
    id: `${detail.id}-a${sequence}-${now.getTime()}`,
    groupId: detail.id,
    correct,
    total,
    accuracy,
    submittedAt: formatLocalIso(now),
    items,
  };
}

export function recordPaperAttempt(store: PaperActivityStore, attempt: PaperAttemptRecord): PaperActivityStore {
  const withoutDraft = clearPaperDraft(store, attempt.groupId);
  return {
    ...withoutDraft,
    attempts: [...withoutDraft.attempts, attempt],
  };
}

export function findPaperAttempt(
  store: PaperActivityStore,
  groupId: string,
  attemptId?: string,
): PaperAttemptRecord | null {
  if (attemptId) {
    return store.attempts.find((item) => item.id === attemptId && item.groupId === groupId) ?? null;
  }
  const matching = store.attempts.filter((item) => item.groupId === groupId);
  if (matching.length === 0) return null;
  return [...matching].sort(
    (a, b) => Date.parse(b.submittedAt) - Date.parse(a.submittedAt) || b.id.localeCompare(a.id),
  )[0] ?? null;
}

/** Update just this receipt, retaining later attempts and drafts from storage. */
export function stampPaperAttempt(groupId: string, attemptId: string, storage: StorageLike): PaperAttemptRecord | null {
  const store = readPaperActivityStore(storage);
  const target = findPaperAttempt(store, groupId, attemptId);
  if (!target || target.stamped) return target;
  const signed: PaperAttemptRecord = { ...target, stamped: true, stampedAt: new Date().toISOString() };
  const saved = writePaperActivityStore({
    ...store,
    attempts: store.attempts.map(item => item === target ? signed : item),
  }, storage);
  return saved ? signed : null;
}

export function paperErrorCounts(items: readonly PaperAttemptItem[]): Array<{ type: ErrorType; count: number }> {
  const counts = new Map<ErrorType, number>();
  for (const item of items) {
    if (!item.correct && item.errorType) {
      counts.set(item.errorType, (counts.get(item.errorType) ?? 0) + 1);
    }
  }
  return ERROR_TYPES.filter((type) => (counts.get(type) ?? 0) > 0).map((type) => ({
    type,
    count: counts.get(type) ?? 0,
  }));
}
