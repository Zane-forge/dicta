import { LISTENING_TIME_STORAGE_KEY } from "../../config";
import { shanghaiDay } from "../calendar";
import type { KeyValueStorage } from "../storage/progress";
import { getLearningStorage } from "../sync/scopedStorage";

export interface ListeningTimeStore {
  version: 1;
  /** 北京时间自然日 YYYY-MM-DD -> 累计真实磨耳朵秒数（非负整数） */
  byDay: Record<string, number>;
}

const DAY_KEY_RE = /^\d{4}-\d{2}-\d{2}$/;
const MAX_SECONDS_PER_DAY = 24 * 60 * 60;

export function emptyListeningTimeStore(): ListeningTimeStore {
  return { version: 1, byDay: {} };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function clampDaySeconds(value: number): number {
  if (!Number.isFinite(value) || value <= 0) return 0;
  return Math.min(MAX_SECONDS_PER_DAY, Math.round(value));
}

export function parseListeningTimeStore(value: unknown): ListeningTimeStore | null {
  if (!isRecord(value) || value.version !== 1) return null;
  if (!isRecord(value.byDay)) return null;
  const byDay: Record<string, number> = {};
  for (const [dayKey, raw] of Object.entries(value.byDay)) {
    if (!DAY_KEY_RE.test(dayKey)) continue;
    if (typeof raw !== "number" || !Number.isFinite(raw) || raw <= 0) continue;
    const sec = clampDaySeconds(raw);
    if (sec > 0) byDay[dayKey] = sec;
  }
  return { version: 1, byDay };
}

export function loadListeningTimeStore(
  storage: KeyValueStorage | null = getLearningStorage(),
): ListeningTimeStore {
  if (!storage) return emptyListeningTimeStore();
  try {
    const raw = storage.getItem(LISTENING_TIME_STORAGE_KEY);
    if (!raw) return emptyListeningTimeStore();
    return parseListeningTimeStore(JSON.parse(raw)) ?? emptyListeningTimeStore();
  } catch {
    return emptyListeningTimeStore();
  }
}

export function saveListeningTimeStore(
  store: ListeningTimeStore,
  storage: KeyValueStorage | null = getLearningStorage(),
): boolean {
  if (!storage) return false;
  try {
    storage.setItem(LISTENING_TIME_STORAGE_KEY, JSON.stringify(store));
    return true;
  } catch {
    return false;
  }
}

export function addListeningSeconds(
  seconds: number,
  now: Date | number = Date.now(),
  storage: KeyValueStorage | null = getLearningStorage(),
): ListeningTimeStore {
  const delta = Math.floor(seconds);
  const current = loadListeningTimeStore(storage);
  if (!Number.isFinite(delta) || delta <= 0) return current;
  const dayKey = shanghaiDay(now);
  const nextVal = clampDaySeconds((current.byDay[dayKey] ?? 0) + delta);
  const next: ListeningTimeStore = {
    version: 1,
    byDay: {
      ...current.byDay,
      [dayKey]: nextVal,
    },
  };
  saveListeningTimeStore(next, storage);
  return next;
}

export function mergeListeningTimeStores(
  local: ListeningTimeStore,
  remote: ListeningTimeStore,
): ListeningTimeStore {
  const byDay: Record<string, number> = { ...local.byDay };
  for (const [dayKey, remoteSec] of Object.entries(remote.byDay)) {
    const localSec = byDay[dayKey] ?? 0;
    const merged = Math.max(localSec, clampDaySeconds(remoteSec));
    if (merged > 0) byDay[dayKey] = merged;
  }
  return { version: 1, byDay };
}

export function hasListeningTimeData(store: ListeningTimeStore | undefined): boolean {
  return Boolean(store && Object.keys(store.byDay).length > 0);
}
