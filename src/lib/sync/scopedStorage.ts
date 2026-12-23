import {
  ACCOUNT_STORAGE_PREFIX,
  LEARNING_PREFERENCES_STORAGE_KEY,
  LISTENING_TIME_STORAGE_KEY,
  NOTEBOOK_LINKS_STORAGE_KEY,
  NOTEBOOK_STORAGE_KEY,
  PAPER_ACTIVITY_STORAGE_KEY,
  PROGRESS_STORAGE_KEY,
  SHADOWING_STORAGE_KEY,
  SYNC_CONFLICTS_STORAGE_KEY,
  SYNC_DIRTY_STORAGE_KEY,
  SYNC_IMPORTED_GUEST_HASH_KEY,
  SYNC_META_STORAGE_KEY,
  SYNC_REVISION_STORAGE_KEY,
  SYNC_WRITE_SEQ_KEY,
} from "../../config";
import {
  emptyLearningPreferences,
  getLearningPreferences,
  hasCustomLearningPreferences,
  parseLearningPreferences,
  saveLearningPreferences,
  type LearningPreferences,
} from "../preferences";
import {
  emptyNotebook,
  emptyNotebookLinks,
  loadNotebook,
  loadNotebookLinks,
  parseNotebook,
  parseNotebookLinks,
  saveNotebook,
  saveNotebookLinks,
  type NotebookLinksStore,
  type NotebookStore,
} from "../notebook";
import {
  emptyPaperActivityStore,
  readPaperActivityStore,
  writePaperActivityStore,
  type PaperActivityStore,
} from "../papers/storage";
import { emptyProgress, loadProgress, saveProgress, type KeyValueStorage, type ProgressStore } from "../storage";
import { parseShadowingStore } from "../shadowing";
import { hasListeningTimeData, parseListeningTimeStore } from "../listeningTime";
import { linkDeletionKey, type SyncConflict } from "./merge";
import {
  emptySyncMeta,
  sanitizeSyncMeta,
  SYNC_STORAGE_KEYS,
  type LearningSnapshot,
  type LearningSyncMeta,
} from "./snapshot";

export type LearningScope = "guest" | string;

type ChangeListener = (info: { scope: LearningScope; key: string }) => void;

const listeners = new Set<ChangeListener>();
let activeScope: LearningScope = "guest";
let scopeGeneration = 1;
let applyingRemoteDepth = 0;

function rawLocalStorage(): Storage | null {
  try {
    if (typeof window === "undefined") return null;
    return window.localStorage ?? null;
  } catch {
    return null;
  }
}

export function scopedStorageKey(scope: LearningScope, baseKey: string): string {
  return scope === "guest" ? baseKey : `${ACCOUNT_STORAGE_PREFIX}${scope}:${baseKey}`;
}

export function getActiveScope(): LearningScope {
  return activeScope;
}

export function getScopeGeneration(): number {
  return scopeGeneration;
}

export function getScopeWriteSeq(
  scope: LearningScope = activeScope,
  storage: Storage | null = rawLocalStorage(),
): number {
  if (!storage) return 0;
  const raw = storage.getItem(scopedStorageKey(scope, SYNC_WRITE_SEQ_KEY));
  const parsed = raw ? Number(raw) : 0;
  return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : 0;
}

function bumpScopeWriteSeq(scope: LearningScope, storage: Storage): number {
  const next = getScopeWriteSeq(scope, storage) + 1;
  try {
    storage.setItem(scopedStorageKey(scope, SYNC_WRITE_SEQ_KEY), String(next));
  } catch {
    // ignore
  }
  return next;
}

export function setActiveScope(nextScope: LearningScope): number {
  if (activeScope !== nextScope) {
    activeScope = nextScope;
    scopeGeneration += 1;
  }
  return scopeGeneration;
}

export function subscribeLearningChanges(listener: ChangeListener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function runWithoutSyncTracking<T>(fn: () => T): T {
  applyingRemoteDepth += 1;
  try {
    return fn();
  } finally {
    applyingRemoteDepth -= 1;
  }
}

function safeParseJson(raw: string | null): unknown {
  if (!raw) return null;
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    return null;
  }
}

export function readScopeMeta(scope: LearningScope, storage: Storage | null = rawLocalStorage()): LearningSyncMeta {
  if (!storage) return emptySyncMeta();
  const parsed = safeParseJson(storage.getItem(scopedStorageKey(scope, SYNC_META_STORAGE_KEY)));
  return sanitizeSyncMeta(parsed);
}

export function writeScopeMeta(
  scope: LearningScope,
  meta: LearningSyncMeta,
  storage: Storage | null = rawLocalStorage(),
): void {
  if (!storage) return;
  try {
    storage.setItem(scopedStorageKey(scope, SYNC_META_STORAGE_KEY), JSON.stringify(meta));
  } catch {
    // 忽略存储配额异常，保持业务继续
  }
}

function recordProgressDiff(
  meta: LearningSyncMeta,
  prevStore: ProgressStore,
  nextStore: ProgressStore,
  epochs: Record<string, number>,
  nowIso: string,
): void {
  for (const [key, nextSection] of Object.entries(nextStore.sections)) {
    const prevSection = prevStore.sections[key];
    if (!prevSection || JSON.stringify(prevSection) !== JSON.stringify(nextSection)) {
      const prevMeta = meta.sections[key];
      const currentEpoch = Math.max(epochs[key] ?? 0, prevMeta?.epoch ?? 0);
      meta.sections[key] = {
        updatedAt: nowIso,
        epoch: currentEpoch,
        ...(prevMeta?.resetAt ? { resetAt: prevMeta.resetAt } : {}),
      };
    }
  }
  for (const key of Object.keys(prevStore.sections)) {
    if (!(key in nextStore.sections)) {
      const prevMeta = meta.sections[key];
      const currentEpoch = Math.max(epochs[key] ?? 0, prevMeta?.epoch ?? 0);
      meta.sections[key] = { updatedAt: nowIso, resetAt: nowIso, epoch: currentEpoch };
    }
  }
}

function recordNotebookDiff(
  meta: LearningSyncMeta,
  prevStore: NotebookStore,
  nextStore: NotebookStore,
  nowIso: string,
): void {
  const nextIds = new Set(nextStore.entries.map((item) => item.id));
  for (const prevEntry of prevStore.entries) {
    if (!nextIds.has(prevEntry.id)) {
      meta.removedNotebookIds[prevEntry.id] = nowIso;
    }
  }
  for (const id of nextIds) {
    if (id in meta.removedNotebookIds) {
      delete meta.removedNotebookIds[id];
    }
  }
}

function recordLinksDiff(
  meta: LearningSyncMeta,
  prevStore: NotebookLinksStore,
  nextStore: NotebookLinksStore,
  nowIso: string,
): void {
  const trackList = (
    kind: "word" | "sentence" | "savedQuestion" | "redo",
    prevItems: readonly { id: string }[],
    nextItems: readonly { id: string }[],
  ) => {
    const nextIds = new Set(nextItems.map((item) => item.id));
    for (const item of prevItems) {
      if (!nextIds.has(item.id)) {
        meta.removedLinkKeys[linkDeletionKey(kind, item.id)] = nowIso;
      }
    }
    for (const id of nextIds) {
      const delKey = linkDeletionKey(kind, id);
      if (delKey in meta.removedLinkKeys) {
        delete meta.removedLinkKeys[delKey];
      }
    }
  };

  trackList("word", prevStore.words, nextStore.words);
  trackList("sentence", prevStore.sentences, nextStore.sentences);
  trackList("savedQuestion", prevStore.savedQuestions, nextStore.savedQuestions);
  trackList("redo", prevStore.redos, nextStore.redos);

  const prevRemoved = new Set(prevStore.removedPaperAttempts);
  const nextRemoved = new Set(nextStore.removedPaperAttempts);
  for (const id of nextRemoved) {
    if (!prevRemoved.has(id)) {
      meta.removedAttemptTombstones[id] = nowIso;
      delete meta.restoredAttemptTombstones[id];
    }
  }
  for (const id of prevRemoved) {
    if (!nextRemoved.has(id)) {
      meta.restoredAttemptTombstones[id] = nowIso;
    }
  }
}

function recordPaperDiff(
  meta: LearningSyncMeta,
  prevStore: PaperActivityStore,
  nextStore: PaperActivityStore,
  nowIso: string,
): void {
  for (const groupId of Object.keys(prevStore.drafts)) {
    if (!(groupId in nextStore.drafts)) {
      meta.clearedDrafts[groupId] = nowIso;
    }
  }
  for (const [groupId, draft] of Object.entries(nextStore.drafts)) {
    const clearedAt = meta.clearedDrafts[groupId];
    if (clearedAt && Date.parse(draft.updatedAt) > Date.parse(clearedAt)) {
      delete meta.clearedDrafts[groupId];
    }
  }
}

function singleKeyBox(raw: string | null, key: string): KeyValueStorage {
  return {
    getItem: (requestedKey: string) => (requestedKey === key ? raw : null),
    setItem: () => {},
  };
}

function recordPreferencesDiff(
  meta: LearningSyncMeta,
  prevPrefs: LearningPreferences,
  nextPrefs: LearningPreferences,
  nowIso: string,
): void {
  const prevSet = new Set(prevPrefs.reservedPaperIds);
  const nextSet = new Set(nextPrefs.reservedPaperIds);
  const ts = nextPrefs.updatedAt || nowIso;
  const reservedPapers = { ...(meta.reservedPapers ?? {}) };
  let changed = false;

  for (const id of nextSet) {
    if (!prevSet.has(id)) {
      reservedPapers[id] = { reserved: true, updatedAt: ts };
      changed = true;
    }
  }
  for (const id of prevSet) {
    if (!nextSet.has(id)) {
      reservedPapers[id] = { reserved: false, updatedAt: ts };
      changed = true;
    }
  }
  if (changed) {
    meta.reservedPapers = reservedPapers;
  }
}

function recordMetaForWrite(
  scope: LearningScope,
  key: string,
  prevRaw: string | null,
  nextRaw: string,
  storage: Storage,
): void {
  const nowIso = new Date().toISOString();
  const meta = readScopeMeta(scope, storage);

  if (key === PROGRESS_STORAGE_KEY) {
    const prev = prevRaw ? loadProgress(singleKeyBox(prevRaw, key)).store : emptyProgress();
    const next = loadProgress(singleKeyBox(nextRaw, key)).store;
    const notebookRaw = storage.getItem(scopedStorageKey(scope, NOTEBOOK_STORAGE_KEY));
    const notebookEpochs = (parseNotebook(safeParseJson(notebookRaw)) ?? emptyNotebook()).epochs;
    recordProgressDiff(meta, prev, next, notebookEpochs, nowIso);
  } else if (key === NOTEBOOK_STORAGE_KEY) {
    const prev = parseNotebook(safeParseJson(prevRaw)) ?? emptyNotebook();
    const next = parseNotebook(safeParseJson(nextRaw)) ?? emptyNotebook();
    recordNotebookDiff(meta, prev, next, nowIso);
  } else if (key === NOTEBOOK_LINKS_STORAGE_KEY) {
    const prev = parseNotebookLinks(safeParseJson(prevRaw)) ?? emptyNotebookLinks();
    const next = parseNotebookLinks(safeParseJson(nextRaw)) ?? emptyNotebookLinks();
    recordLinksDiff(meta, prev, next, nowIso);
  } else if (key === PAPER_ACTIVITY_STORAGE_KEY) {
    const prev = prevRaw ? readPaperActivityStore(singleKeyBox(prevRaw, key)) : emptyPaperActivityStore();
    const next = readPaperActivityStore(singleKeyBox(nextRaw, key));
    recordPaperDiff(meta, prev, next, nowIso);
  } else if (key === LEARNING_PREFERENCES_STORAGE_KEY) {
    const prev = parseLearningPreferences(safeParseJson(prevRaw)) ?? emptyLearningPreferences();
    const next = parseLearningPreferences(safeParseJson(nextRaw)) ?? emptyLearningPreferences();
    recordPreferencesDiff(meta, prev, next, nowIso);
  }

  writeScopeMeta(scope, meta, storage);
}

export function createScopedStorage(
  scopeResolver: () => LearningScope = getActiveScope,
  storage: Storage | null = rawLocalStorage(),
): KeyValueStorage {
  return {
    getItem(key: string): string | null {
      if (!storage) return null;
      return storage.getItem(scopedStorageKey(scopeResolver(), key));
    },
    setItem(key: string, value: string): void {
      if (!storage) return;
      const scope = scopeResolver();
      const targetKey = scopedStorageKey(scope, key);
      const prevRaw = storage.getItem(targetKey);
      storage.setItem(targetKey, value);

      const isSyncKey = (SYNC_STORAGE_KEYS as readonly string[]).includes(key);
      if (isSyncKey && applyingRemoteDepth === 0) {
        bumpScopeWriteSeq(scope, storage);
        recordMetaForWrite(scope, key, prevRaw, value, storage);
        if (scope !== "guest") {
          setAccountDirty(scope, true, storage);
        }
        for (const listener of listeners) {
          listener({ scope, key });
        }
      }
    },
  };
}

const activeStorageInstance = createScopedStorage();

export function getLearningStorage(): KeyValueStorage {
  return activeStorageInstance;
}

export function readScopeSnapshot(
  scope: LearningScope,
  storage: Storage | null = rawLocalStorage(),
): LearningSnapshot {
  const scoped = createScopedStorage(() => scope, storage);
  const rawShadowing = safeParseJson(scoped.getItem(SHADOWING_STORAGE_KEY));
  const parsedShadowing = rawShadowing ? parseShadowingStore(rawShadowing) : null;
  const hasShadowing = parsedShadowing && Object.keys(parsedShadowing.sections).length > 0;

  const rawListening = safeParseJson(scoped.getItem(LISTENING_TIME_STORAGE_KEY));
  const parsedListening = rawListening ? parseListeningTimeStore(rawListening) : null;
  const hasListening = hasListeningTimeData(parsedListening ?? undefined);

  return {
    version: 2,
    progress: loadProgress(scoped).store,
    notebook: loadNotebook(scoped),
    notebookLinks: loadNotebookLinks(scoped),
    paperActivity: readPaperActivityStore(scoped),
    ...(hasShadowing ? { shadowing: parsedShadowing } : {}),
    ...(hasListening && parsedListening ? { listeningTime: parsedListening } : {}),
    preferences: getLearningPreferences(scoped),
    meta: readScopeMeta(scope, storage),
  };
}

export function writeScopeSnapshot(
  scope: LearningScope,
  snapshot: LearningSnapshot,
  storage: Storage | null = rawLocalStorage(),
): boolean {
  if (!storage) return false;
  const scoped = createScopedStorage(() => scope, storage);
  return runWithoutSyncTracking(() => {
    const ok1 = saveProgress(snapshot.progress, scoped);
    const ok2 = saveNotebook(snapshot.notebook, scoped);
    const ok3 = saveNotebookLinks(snapshot.notebookLinks, scoped);
    const ok4 = writePaperActivityStore(snapshot.paperActivity, scoped);
    let ok5 = true;
    try {
      if (snapshot.shadowing && Object.keys(snapshot.shadowing.sections).length > 0) {
        scoped.setItem(SHADOWING_STORAGE_KEY, JSON.stringify(snapshot.shadowing));
      } else {
        storage.removeItem(scopedStorageKey(scope, SHADOWING_STORAGE_KEY));
      }
    } catch {
      ok5 = false;
    }
    let ok6 = true;
    try {
      if (snapshot.preferences && hasCustomLearningPreferences(snapshot.preferences)) {
        ok6 = saveLearningPreferences(snapshot.preferences, scoped);
      } else {
        storage.removeItem(scopedStorageKey(scope, LEARNING_PREFERENCES_STORAGE_KEY));
      }
    } catch {
      ok6 = false;
    }
    let ok7 = true;
    try {
      if (hasListeningTimeData(snapshot.listeningTime)) {
        scoped.setItem(LISTENING_TIME_STORAGE_KEY, JSON.stringify(snapshot.listeningTime));
      } else {
        storage.removeItem(scopedStorageKey(scope, LISTENING_TIME_STORAGE_KEY));
      }
    } catch {
      ok7 = false;
    }
    writeScopeMeta(scope, snapshot.meta, storage);
    return ok1 && ok2 && ok3 && ok4 && ok5 && ok6 && ok7;
  });
}

export type CapturedRawEntries = Record<string, string | null>;

export function captureRawScopeEntries(
  scope: LearningScope = "guest",
  storage: Storage | null = rawLocalStorage(),
): CapturedRawEntries {
  const captured: CapturedRawEntries = {};
  const keys = [...SYNC_STORAGE_KEYS, SYNC_META_STORAGE_KEY];
  for (const key of keys) {
    captured[key] = storage ? storage.getItem(scopedStorageKey(scope, key)) : null;
  }
  return captured;
}

export function clearGuestLearningDataIfUnchanged(
  captured: CapturedRawEntries,
  storage: Storage | null = rawLocalStorage(),
): boolean {
  if (!storage) return false;
  let allCleared = true;
  for (const key of [...SYNC_STORAGE_KEYS, SYNC_META_STORAGE_KEY]) {
    const fullKey = scopedStorageKey("guest", key);
    const current = storage.getItem(fullKey);
    if (current !== (captured[key] ?? null)) {
      allCleared = false;
      continue;
    }
    if (current !== null) {
      storage.removeItem(fullKey);
    }
  }
  return allCleared;
}

export function clearGuestLearningData(storage: Storage | null = rawLocalStorage()): void {
  if (!storage) return;
  for (const key of [...SYNC_STORAGE_KEYS, SYNC_META_STORAGE_KEY]) {
    storage.removeItem(scopedStorageKey("guest", key));
  }
}

export function getAccountRevision(userId: string, storage: Storage | null = rawLocalStorage()): number {
  if (!storage) return 0;
  const raw = storage.getItem(scopedStorageKey(userId, SYNC_REVISION_STORAGE_KEY));
  const parsed = raw ? Number(raw) : 0;
  return Number.isInteger(parsed) && parsed >= 0 ? parsed : 0;
}

export function setAccountRevision(
  userId: string,
  revision: number,
  storage: Storage | null = rawLocalStorage(),
): void {
  if (!storage) return;
  try {
    storage.setItem(scopedStorageKey(userId, SYNC_REVISION_STORAGE_KEY), String(revision));
  } catch {
    // ignore
  }
}

export function isAccountDirty(userId: string, storage: Storage | null = rawLocalStorage()): boolean {
  if (!storage) return false;
  return storage.getItem(scopedStorageKey(userId, SYNC_DIRTY_STORAGE_KEY)) === "1";
}

export function setAccountDirty(
  userId: string,
  dirty: boolean,
  storage: Storage | null = rawLocalStorage(),
): void {
  if (!storage) return;
  try {
    const key = scopedStorageKey(userId, SYNC_DIRTY_STORAGE_KEY);
    if (dirty) storage.setItem(key, "1");
    else storage.removeItem(key);
  } catch {
    // ignore
  }
}

export function readAccountConflicts(userId: string, storage: Storage | null = rawLocalStorage()): SyncConflict[] {
  if (!storage) return [];
  const parsed = safeParseJson(storage.getItem(scopedStorageKey(userId, SYNC_CONFLICTS_STORAGE_KEY)));
  return Array.isArray(parsed) ? (parsed as SyncConflict[]) : [];
}

export function writeAccountConflicts(
  userId: string,
  conflicts: readonly SyncConflict[],
  storage: Storage | null = rawLocalStorage(),
): void {
  if (!storage) return;
  try {
    const key = scopedStorageKey(userId, SYNC_CONFLICTS_STORAGE_KEY);
    if (conflicts.length === 0) storage.removeItem(key);
    else storage.setItem(key, JSON.stringify(conflicts));
  } catch {
    // ignore
  }
}

export function getImportedGuestHash(userId: string, storage: Storage | null = rawLocalStorage()): string | null {
  if (!storage) return null;
  return storage.getItem(scopedStorageKey(userId, SYNC_IMPORTED_GUEST_HASH_KEY));
}

export function setImportedGuestHash(
  userId: string,
  hash: string | null,
  storage: Storage | null = rawLocalStorage(),
): void {
  if (!storage) return;
  try {
    const key = scopedStorageKey(userId, SYNC_IMPORTED_GUEST_HASH_KEY);
    if (!hash) storage.removeItem(key);
    else storage.setItem(key, hash);
  } catch {
    // ignore
  }
}

export function computeSnapshotFingerprint(snapshot: LearningSnapshot): string {
  const payload = JSON.stringify({
    progress: snapshot.progress,
    notebook: snapshot.notebook,
    notebookLinks: snapshot.notebookLinks,
    paperActivity: snapshot.paperActivity,
    ...(snapshot.shadowing ? { shadowing: snapshot.shadowing } : {}),
    ...(snapshot.preferences && hasCustomLearningPreferences(snapshot.preferences)
      ? { preferences: snapshot.preferences }
      : {}),
  });
  let hash = 2166136261;
  for (let i = 0; i < payload.length; i += 1) {
    hash ^= payload.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return `${payload.length}:${(hash >>> 0).toString(16)}`;
}
