import {
  LEARNING_PREFERENCES_STORAGE_KEY,
  LISTENING_TIME_STORAGE_KEY,
  NOTEBOOK_LINKS_STORAGE_KEY,
  NOTEBOOK_STORAGE_KEY,
  PAPER_ACTIVITY_STORAGE_KEY,
  PROGRESS_STORAGE_KEY,
  SHADOWING_STORAGE_KEY,
} from "../../config";
import {
  hasListeningTimeData,
  parseListeningTimeStore,
  type ListeningTimeStore,
} from "../listeningTime";
import {
  emptyLearningPreferences,
  hasCustomLearningPreferences,
  parseLearningPreferences,
  parsePaperSetId,
  type LearningPreferences,
  type ReservedPaperSyncMeta,
} from "../preferences";
import { parseShadowingStore, type ShadowingStore } from "../shadowing";
import {
  emptyNotebook,
  emptyNotebookLinks,
  parseNotebook,
  parseNotebookLinks,
  type NotebookLinksStore,
  type NotebookStore,
} from "../notebook";
import { emptyPaperActivityStore, readPaperActivityStore, type PaperActivityStore } from "../papers/storage";
import { emptyProgress, loadProgress, type ProgressStore } from "../storage";

export interface SectionSyncMeta {
  updatedAt: string;
  resetAt?: string;
  epoch?: number;
}

export interface LearningSyncMeta {
  sections: Record<string, SectionSyncMeta>;
  removedNotebookIds: Record<string, string>;
  removedLinkKeys: Record<string, string>;
  removedAttemptTombstones: Record<string, string>;
  restoredAttemptTombstones: Record<string, string>;
  clearedDrafts: Record<string, string>;
  reservedPapers?: Record<string, ReservedPaperSyncMeta>;
}

export interface LearningSnapshot {
  version: 2;
  progress: ProgressStore;
  notebook: NotebookStore;
  notebookLinks: NotebookLinksStore;
  paperActivity: PaperActivityStore;
  shadowing?: ShadowingStore;
  listeningTime?: ListeningTimeStore;
  preferences?: LearningPreferences;
  meta: LearningSyncMeta;
}

export interface GuestImportSummary {
  hasData: boolean;
  dictationSections: number;
  notebookEntries: number;
  paperItems: number;
  paperDrafts: number;
  paperAttempts: number;
}

const BLOCKED_KEYS = new Set(["__proto__", "constructor", "prototype"]);
const ISO_LIKE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isIsoString(value: unknown): value is string {
  return typeof value === "string" && ISO_LIKE.test(value) && !Number.isNaN(Date.parse(value));
}

export function emptySyncMeta(): LearningSyncMeta {
  return {
    sections: {},
    removedNotebookIds: {},
    removedLinkKeys: {},
    removedAttemptTombstones: {},
    restoredAttemptTombstones: {},
    clearedDrafts: {},
  };
}

export function emptyLearningSnapshot(): LearningSnapshot {
  return {
    version: 2,
    progress: emptyProgress(),
    notebook: emptyNotebook(),
    notebookLinks: emptyNotebookLinks(),
    paperActivity: emptyPaperActivityStore(),
    preferences: emptyLearningPreferences(),
    meta: emptySyncMeta(),
  };
}

function parseIsoMap(value: unknown): Record<string, string> {
  if (!isRecord(value)) return {};
  const result: Record<string, string> = {};
  for (const [key, item] of Object.entries(value)) {
    if (BLOCKED_KEYS.has(key) || !key || !isIsoString(item)) continue;
    result[key] = item;
  }
  return result;
}

function parseSectionsMeta(value: unknown): Record<string, SectionSyncMeta> {
  if (!isRecord(value)) return {};
  const result: Record<string, SectionSyncMeta> = {};
  for (const [key, item] of Object.entries(value)) {
    if (BLOCKED_KEYS.has(key) || !key || !isRecord(item)) continue;
    if (!isIsoString(item.updatedAt)) continue;
    const epoch =
      typeof item.epoch === "number" && Number.isInteger(item.epoch) && item.epoch >= 0
        ? item.epoch
        : undefined;
    result[key] = {
      updatedAt: item.updatedAt,
      ...(isIsoString(item.resetAt) ? { resetAt: item.resetAt } : {}),
      ...(epoch !== undefined ? { epoch } : {}),
    };
  }
  return result;
}

function parseReservedPapersMeta(value: unknown): Record<string, ReservedPaperSyncMeta> | undefined {
  if (!isRecord(value)) return undefined;
  const result: Record<string, ReservedPaperSyncMeta> = {};
  for (const [key, item] of Object.entries(value)) {
    if (BLOCKED_KEYS.has(key) || !key || !parsePaperSetId(key) || !isRecord(item)) continue;
    if (typeof item.reserved !== "boolean" || !isIsoString(item.updatedAt)) continue;
    result[key] = { reserved: item.reserved, updatedAt: item.updatedAt };
  }
  return Object.keys(result).length > 0 ? result : undefined;
}

export function sanitizeSyncMeta(value: unknown): LearningSyncMeta {
  if (!isRecord(value)) return emptySyncMeta();
  const reservedPapers = parseReservedPapersMeta(value.reservedPapers);
  return {
    sections: parseSectionsMeta(value.sections),
    removedNotebookIds: parseIsoMap(value.removedNotebookIds),
    removedLinkKeys: parseIsoMap(value.removedLinkKeys),
    removedAttemptTombstones: parseIsoMap(value.removedAttemptTombstones),
    restoredAttemptTombstones: parseIsoMap(value.restoredAttemptTombstones),
    clearedDrafts: parseIsoMap(value.clearedDrafts),
    ...(reservedPapers ? { reservedPapers } : {}),
  };
}

function singleKeyStorage(key: string, value: unknown) {
  const serialized = JSON.stringify(value);
  return {
    getItem(requestedKey: string): string | null {
      return requestedKey === key ? serialized : null;
    },
    setItem(): void {},
  };
}

export function sanitizeLearningSnapshot(value: unknown): LearningSnapshot | null {
  if (!isRecord(value) || (value.version !== 1 && value.version !== 2)) return null;

  let progress = emptyProgress();
  if (value.progress !== undefined) {
    const parsed = loadProgress(singleKeyStorage(PROGRESS_STORAGE_KEY, value.progress));
    if (parsed.reset) return null;
    progress = parsed.store;
  }

  let notebook = emptyNotebook();
  if (value.notebook !== undefined) {
    const parsed = parseNotebook(value.notebook);
    if (!parsed) return null;
    notebook = parsed;
  }

  let notebookLinks = emptyNotebookLinks();
  if (value.notebookLinks !== undefined) {
    const parsed = parseNotebookLinks(value.notebookLinks);
    if (!parsed) return null;
    notebookLinks = parsed;
  }

  let paperActivity = emptyPaperActivityStore();
  if (value.paperActivity !== undefined) {
    if (!isRecord(value.paperActivity) || value.paperActivity.version !== 1) return null;
    paperActivity = readPaperActivityStore(singleKeyStorage(PAPER_ACTIVITY_STORAGE_KEY, value.paperActivity));
  }

  let shadowing: ShadowingStore | undefined;
  if (value.shadowing !== undefined) {
    const parsed = parseShadowingStore(value.shadowing);
    if (!parsed) return null;
    if (Object.keys(parsed.sections).length > 0) {
      shadowing = parsed;
    }
  }

  let listeningTime: ListeningTimeStore | undefined;
  if (value.listeningTime !== undefined) {
    const parsed = parseListeningTimeStore(value.listeningTime);
    if (!parsed) return null;
    if (hasListeningTimeData(parsed)) {
      listeningTime = parsed;
    }
  }

  let preferences = emptyLearningPreferences();
  if (value.preferences !== undefined) {
    const parsed = parseLearningPreferences(value.preferences);
    if (!parsed) return null;
    preferences = parsed;
  }

  const meta = sanitizeSyncMeta(value.meta);

  return {
    version: 2,
    progress,
    notebook,
    notebookLinks,
    paperActivity,
    ...(shadowing ? { shadowing } : {}),
    ...(listeningTime ? { listeningTime } : {}),
    preferences,
    meta,
  };
}

export function summarizeLearningData(snapshot: LearningSnapshot): GuestImportSummary {
  const dictationSections = Object.keys(snapshot.progress.sections).length;
  const notebookEntries = snapshot.notebook.entries.length;
  const paperItems =
    snapshot.notebookLinks.words.length +
    snapshot.notebookLinks.sentences.length +
    snapshot.notebookLinks.savedQuestions.length +
    snapshot.notebookLinks.redos.length;
  const paperDrafts = Object.keys(snapshot.paperActivity.drafts).length;
  const paperAttempts = snapshot.paperActivity.attempts.length;
  const shadowingSections = Object.keys(snapshot.shadowing?.sections ?? {}).length;
  const hasListening = hasListeningTimeData(snapshot.listeningTime);
  const hasPrefs = snapshot.preferences ? hasCustomLearningPreferences(snapshot.preferences) : false;
  const hasData =
    dictationSections > 0 ||
    notebookEntries > 0 ||
    paperItems > 0 ||
    paperDrafts > 0 ||
    paperAttempts > 0 ||
    shadowingSections > 0 ||
    hasListening ||
    hasPrefs ||
    Object.keys(snapshot.notebook.epochs).length > 0;
  return {
    hasData,
    dictationSections,
    notebookEntries,
    paperItems,
    paperDrafts,
    paperAttempts,
  };
}

export const SYNC_STORAGE_KEYS = [
  PROGRESS_STORAGE_KEY,
  NOTEBOOK_STORAGE_KEY,
  NOTEBOOK_LINKS_STORAGE_KEY,
  PAPER_ACTIVITY_STORAGE_KEY,
  SHADOWING_STORAGE_KEY,
  LISTENING_TIME_STORAGE_KEY,
  LEARNING_PREFERENCES_STORAGE_KEY,
] as const;
