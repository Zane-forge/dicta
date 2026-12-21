import { SHADOWING_STORAGE_KEY } from "../../config";
import type { KeyValueStorage } from "../storage";
import { getLearningStorage } from "../sync/scopedStorage";
import { emptyShadowingStore, parseShadowingStore, recordShadowingAttempt } from "./storage";
import type { ShadowingGrade, ShadowingStore } from "./types";

export function loadShadowingStore(storage: KeyValueStorage | null = getLearningStorage()): ShadowingStore {
  if (!storage) return emptyShadowingStore();
  try {
    const raw = storage.getItem(SHADOWING_STORAGE_KEY);
    if (!raw) return emptyShadowingStore();
    const parsed = parseShadowingStore(JSON.parse(raw) as unknown);
    return parsed ?? emptyShadowingStore();
  } catch {
    return emptyShadowingStore();
  }
}

export function saveShadowingStore(
  store: ShadowingStore,
  storage: KeyValueStorage | null = getLearningStorage(),
): boolean {
  if (!storage) return false;
  try {
    storage.setItem(SHADOWING_STORAGE_KEY, JSON.stringify(store));
    return true;
  } catch {
    return false;
  }
}

export function saveShadowingResult(
  sectionKey: string,
  sentenceIndex: number,
  grade: ShadowingGrade,
  score: number,
  storage: KeyValueStorage | null = getLearningStorage(),
): ShadowingStore {
  const current = loadShadowingStore(storage);
  const next = recordShadowingAttempt(current, sectionKey, sentenceIndex, grade, score, new Date().toISOString());
  saveShadowingStore(next, storage);
  return next;
}
