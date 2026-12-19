import { DEFAULT_BOOK_ID, PROGRESS_STORAGE_KEY } from "../../config";
import type { ErrorType, JudgeResult } from "../judge";
import type { BlankAttempt, LoadProgressResult, ProgressStore, SectionProgress } from "./types";

const ERROR_TYPES: readonly ErrorType[] = ["empty", "plural", "spelling", "wordCount", "misheard"];
const BLOCKED_KEYS = new Set(["__proto__", "constructor", "prototype"]);
const SECTION_ID = /^t[1-4]s[1-4]$/;
const PROGRESS_KEY = /^([a-z0-9]+):(t[1-4]s[1-4])$/;

/** 进度表的键：同一 Section 号在各册里都会出现，必须带上书号。 */
export function sectionProgressKey(bookId: string, sectionId: string): string {
  return `${bookId}:${sectionId}`;
}

/**
 * 旧数据只有 Section 号（如 t1s1）。那些记录都是剑 20 的，读出来时补上书号。
 * 认不出的键返回 null，调用方丢掉，避免写进原型或串册。
 */
export function canonicalSectionKey(raw: string): string | null {
  if (BLOCKED_KEYS.has(raw)) return null;
  const composite = PROGRESS_KEY.exec(raw);
  if (composite?.[1] && composite[2]) return `${composite[1]}:${composite[2]}`;
  if (SECTION_ID.test(raw)) return sectionProgressKey(DEFAULT_BOOK_ID, raw);
  return null;
}

export interface KeyValueStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export function emptySectionProgress(): SectionProgress {
  return {
    currentIndex: 0,
    inputs: {},
    firstResults: {},
    retryResults: {},
    revealed: [],
    completedAt: null,
  };
}

export function emptyProgress(): ProgressStore {
  return { lastSectionId: null, sections: {} };
}

function browserStorage(): KeyValueStorage | null {
  try {
    if (typeof localStorage === "undefined") return null;
    return localStorage;
  } catch {
    return null;
  }
}

export function loadProgress(storage?: KeyValueStorage): LoadProgressResult {
  const target = storage ?? browserStorage();
  if (target === null) {
    return { store: emptyProgress(), discardedSectionIds: [], reset: true };
  }
  let raw: string | null;
  try {
    raw = target.getItem(PROGRESS_STORAGE_KEY);
  } catch {
    return { store: emptyProgress(), discardedSectionIds: [], reset: true };
  }
  if (raw === null) return { store: emptyProgress(), discardedSectionIds: [], reset: false };
  try {
    return sanitizeStore(JSON.parse(raw) as unknown);
  } catch {
    return { store: emptyProgress(), discardedSectionIds: [], reset: true };
  }
}

export function saveProgress(store: ProgressStore, storage?: KeyValueStorage): boolean {
  const target = storage ?? browserStorage();
  if (target === null) return false;
  try {
    target.setItem(PROGRESS_STORAGE_KEY, JSON.stringify(store));
    return true;
  } catch {
    return false;
  }
}

export function saveSectionProgress(
  sectionKey: string,
  progress: SectionProgress,
  storage?: KeyValueStorage,
): boolean {
  const key = canonicalSectionKey(sectionKey);
  const target = storage ?? browserStorage();
  if (key === null || target === null) return false;
  const latest = loadProgress(target).store;
  return saveProgress(
    {
      lastSectionId: key,
      sections: { ...latest.sections, [key]: progress },
    },
    target,
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isErrorType(value: unknown): value is ErrorType {
  return ERROR_TYPES.some((item) => item === value);
}

function isJudgeResult(value: unknown): value is JudgeResult {
  if (!isRecord(value) || typeof value.correct !== "boolean") return false;
  if (value.correct) return value.errorType === null;
  return isErrorType(value.errorType);
}

function parseStringRecord(value: unknown): Record<string, string> | null {
  if (!isRecord(value)) return null;
  const record: Record<string, string> = {};
  for (const [key, item] of Object.entries(value)) {
    if (BLOCKED_KEYS.has(key) || typeof item !== "string") return null;
    record[key] = item;
  }
  return record;
}

function parseAttempt(value: unknown): BlankAttempt | null {
  if (!isRecord(value) || typeof value.input !== "string" || !isJudgeResult(value.result)) return null;
  return { input: value.input, result: value.result };
}

function parseAttempts(value: unknown): Record<string, BlankAttempt> | null {
  if (!isRecord(value)) return null;
  const attempts: Record<string, BlankAttempt> = {};
  for (const [key, item] of Object.entries(value)) {
    if (BLOCKED_KEYS.has(key)) return null;
    const attempt = parseAttempt(item);
    if (!attempt) return null;
    attempts[key] = attempt;
  }
  return attempts;
}

function parseRevealed(value: unknown): number[] | null {
  if (!Array.isArray(value)) return null;
  const revealed: number[] = [];
  for (const item of value) {
    if (typeof item !== "number" || !Number.isInteger(item) || item < 0) return null;
    revealed.push(item);
  }
  return revealed;
}

function parseSection(value: unknown): SectionProgress | null {
  if (!isRecord(value)) return null;
  if (typeof value.currentIndex !== "number" || !Number.isInteger(value.currentIndex) || value.currentIndex < 0) {
    return null;
  }
  const inputs = parseStringRecord(value.inputs);
  const firstResults = parseAttempts(value.firstResults);
  const retryResults = parseAttempts(value.retryResults);
  const revealed = parseRevealed(value.revealed);
  if (!inputs || !firstResults || !retryResults || !revealed) return null;
  if (!(value.completedAt === null || typeof value.completedAt === "string")) return null;
  return {
    currentIndex: value.currentIndex,
    inputs,
    firstResults,
    retryResults,
    revealed,
    completedAt: value.completedAt,
  };
}

interface ProgressCandidate {
  explicit: boolean;
  value: unknown;
}

function sanitizeStore(value: unknown): LoadProgressResult {
  if (!isRecord(value) || !isRecord(value.sections)) {
    return { store: emptyProgress(), discardedSectionIds: [], reset: true };
  }
  const groups = new Map<string, ProgressCandidate[]>();
  const discardedSectionIds: string[] = [];
  for (const [raw, section] of Object.entries(value.sections)) {
    const key = canonicalSectionKey(raw);
    if (key === null) {
      discardedSectionIds.push(raw);
      continue;
    }
    const list = groups.get(key) ?? [];
    list.push({ explicit: raw === key, value: section });
    groups.set(key, list);
  }
  const sections: Record<string, SectionProgress> = {};
  for (const [key, candidates] of groups) {
    const ordered = [...candidates].sort((left, right) => Number(right.explicit) - Number(left.explicit));
    let parsed: SectionProgress | null = null;
    for (const candidate of ordered) {
      parsed = parseSection(candidate.value);
      if (parsed) break;
    }
    if (parsed) sections[key] = parsed;
    else discardedSectionIds.push(key);
  }
  const lastKey = typeof value.lastSectionId === "string" ? canonicalSectionKey(value.lastSectionId) : null;
  const lastSectionId = lastKey !== null && Object.hasOwn(sections, lastKey) ? lastKey : null;
  return { store: { lastSectionId, sections }, discardedSectionIds, reset: false };
}
