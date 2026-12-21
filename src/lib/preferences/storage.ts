import { LEARNING_PREFERENCES_STORAGE_KEY } from "../../config";
import type { KeyValueStorage } from "../storage";
import { parsePaperSetId } from "./paperSets";
import {
  ASSISTANT_CHARACTERS,
  ASSISTANT_FREQUENCIES,
  INTEREST_TOPICS,
  PLANNING_MODES,
  type AssistantCharacter,
  type AssistantFrequency,
  type InterestTopic,
  type LearningPreferences,
  type LearningPreferencesPatch,
  type PlanningMode,
  type ReservedPaperSyncMeta,
} from "./types";

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const ISO_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/;

function browserStorage(): KeyValueStorage | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isValidCalendarDate(value: string): boolean {
  if (!DATE_RE.test(value)) return false;
  const [y, m, d] = value.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

function isValidIso(value: unknown): value is string {
  return typeof value === "string" && ISO_RE.test(value) && !Number.isNaN(Date.parse(value));
}

function isPlanningMode(value: unknown): value is PlanningMode {
  return typeof value === "string" && (PLANNING_MODES as readonly string[]).includes(value);
}

function isInterestTopic(value: unknown): value is InterestTopic {
  return typeof value === "string" && (INTEREST_TOPICS as readonly string[]).includes(value);
}

function isAssistantFrequency(value: unknown): value is AssistantFrequency {
  return typeof value === "string" && (ASSISTANT_FREQUENCIES as readonly string[]).includes(value);
}

function isAssistantCharacter(value: unknown): value is AssistantCharacter {
  return typeof value === "string" && (ASSISTANT_CHARACTERS as readonly string[]).includes(value);
}

function normalizeTopics(raw: unknown): InterestTopic[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<InterestTopic>();
  for (const item of raw) {
    if (isInterestTopic(item)) seen.add(item);
  }
  return INTEREST_TOPICS.filter((topic) => seen.has(topic));
}

function normalizeReservedPaperIds(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (typeof item !== "string") continue;
    const trimmed = item.trim();
    if (!parsePaperSetId(trimmed)) continue;
    seen.add(trimmed);
  }
  return [...seen].sort();
}

export function emptyLearningPreferences(updatedAt = ""): LearningPreferences {
  return {
    ieltsExamDate: null,
    planningMode: "guided",
    interestTopics: [],
    assistantFrequency: "normal",
    assistantCharacter: "juanjuan",
    reservedPaperIds: [],
    updatedAt,
  };
}

export function hasCustomLearningPreferences(prefs: LearningPreferences): boolean {
  return (
    prefs.ieltsExamDate !== null ||
    prefs.planningMode !== "guided" ||
    prefs.interestTopics.length > 0 ||
    prefs.assistantFrequency !== "normal" ||
    prefs.assistantCharacter !== "juanjuan" ||
    prefs.reservedPaperIds.length > 0 ||
    prefs.updatedAt.length > 0
  );
}

export function parseLearningPreferences(value: unknown): LearningPreferences | null {
  if (!isRecord(value)) return null;

  let ieltsExamDate: string | null = null;
  if (value.ieltsExamDate !== undefined && value.ieltsExamDate !== null) {
    if (typeof value.ieltsExamDate !== "string" || !isValidCalendarDate(value.ieltsExamDate)) {
      return null;
    }
    ieltsExamDate = value.ieltsExamDate;
  }

  const planningMode: PlanningMode =
    value.planningMode === undefined
      ? "guided"
      : isPlanningMode(value.planningMode)
        ? value.planningMode
        : "guided";

  const assistantFrequency: AssistantFrequency =
    value.assistantFrequency === undefined
      ? "normal"
      : isAssistantFrequency(value.assistantFrequency)
        ? value.assistantFrequency
        : "normal";

  const assistantCharacter: AssistantCharacter =
    value.assistantCharacter === undefined
      ? "juanjuan"
      : isAssistantCharacter(value.assistantCharacter)
        ? value.assistantCharacter
        : "juanjuan";

  const interestTopics = normalizeTopics(value.interestTopics);
  const reservedPaperIds = normalizeReservedPaperIds(value.reservedPaperIds);
  const updatedAt = isValidIso(value.updatedAt) ? value.updatedAt : "";

  return {
    ieltsExamDate,
    planningMode,
    interestTopics,
    assistantFrequency,
    assistantCharacter,
    reservedPaperIds,
    updatedAt,
  };
}

export function getLearningPreferences(
  storage: KeyValueStorage | null = browserStorage(),
): LearningPreferences {
  if (!storage) return emptyLearningPreferences();
  try {
    const raw = storage.getItem(LEARNING_PREFERENCES_STORAGE_KEY);
    if (!raw) return emptyLearningPreferences();
    const parsed = parseLearningPreferences(JSON.parse(raw) as unknown);
    return parsed ?? emptyLearningPreferences();
  } catch {
    return emptyLearningPreferences();
  }
}

export function saveLearningPreferences(
  prefs: LearningPreferences,
  storage: KeyValueStorage | null = browserStorage(),
): boolean {
  if (!storage) return false;
  try {
    const normalized: LearningPreferences = {
      ieltsExamDate:
        prefs.ieltsExamDate && isValidCalendarDate(prefs.ieltsExamDate)
          ? prefs.ieltsExamDate
          : null,
      planningMode: isPlanningMode(prefs.planningMode) ? prefs.planningMode : "guided",
      interestTopics: normalizeTopics(prefs.interestTopics),
      assistantFrequency: isAssistantFrequency(prefs.assistantFrequency)
        ? prefs.assistantFrequency
        : "normal",
      assistantCharacter: isAssistantCharacter(prefs.assistantCharacter)
        ? prefs.assistantCharacter
        : "juanjuan",
      reservedPaperIds: normalizeReservedPaperIds(prefs.reservedPaperIds),
      updatedAt: isValidIso(prefs.updatedAt) ? prefs.updatedAt : new Date().toISOString(),
    };
    storage.setItem(LEARNING_PREFERENCES_STORAGE_KEY, JSON.stringify(normalized));
    return true;
  } catch {
    return false;
  }
}

export function updateLearningPreferences(
  patch: LearningPreferencesPatch,
  storage: KeyValueStorage | null = browserStorage(),
  nowIso: string = new Date().toISOString(),
): { ok: boolean; preferences: LearningPreferences } {
  const current = getLearningPreferences(storage);
  const next: LearningPreferences = {
    ieltsExamDate: patch.ieltsExamDate !== undefined ? patch.ieltsExamDate : current.ieltsExamDate,
    planningMode: patch.planningMode !== undefined ? patch.planningMode : current.planningMode,
    interestTopics:
      patch.interestTopics !== undefined
        ? normalizeTopics(patch.interestTopics)
        : current.interestTopics,
    assistantFrequency:
      patch.assistantFrequency !== undefined
        ? patch.assistantFrequency
        : current.assistantFrequency,
    assistantCharacter:
      patch.assistantCharacter !== undefined
        ? patch.assistantCharacter
        : current.assistantCharacter,
    reservedPaperIds:
      patch.reservedPaperIds !== undefined
        ? normalizeReservedPaperIds(patch.reservedPaperIds)
        : current.reservedPaperIds,
    updatedAt: nowIso,
  };
  const ok = saveLearningPreferences(next, storage);
  return { ok, preferences: ok ? next : current };
}

export function removePaperReservation(
  paperSetId: string,
  storage: KeyValueStorage | null = browserStorage(),
  nowIso: string = new Date().toISOString(),
): { ok: boolean; preferences: LearningPreferences } {
  const current = getLearningPreferences(storage);
  if (!current.reservedPaperIds.includes(paperSetId)) {
    return { ok: true, preferences: current };
  }
  const nextIds = current.reservedPaperIds.filter((id) => id !== paperSetId);
  return updateLearningPreferences({ reservedPaperIds: nextIds }, storage, nowIso);
}

function compareIso(a: string | undefined, b: string | undefined): number {
  const ta = a ? Date.parse(a) : Number.NaN;
  const tb = b ? Date.parse(b) : Number.NaN;
  const validA = !Number.isNaN(ta);
  const validB = !Number.isNaN(tb);
  if (!validA && !validB) return 0;
  if (!validA) return -1;
  if (!validB) return 1;
  if (ta === tb) return (a ?? "").localeCompare(b ?? "");
  return ta - tb;
}

export function mergeReservedPaperMeta(
  local: Record<string, ReservedPaperSyncMeta>,
  remote: Record<string, ReservedPaperSyncMeta>,
): Record<string, ReservedPaperSyncMeta> {
  const merged: Record<string, ReservedPaperSyncMeta> = { ...local };
  for (const [id, remoteEntry] of Object.entries(remote)) {
    const localEntry = merged[id];
    if (!localEntry || compareIso(remoteEntry.updatedAt, localEntry.updatedAt) > 0) {
      merged[id] = remoteEntry;
    }
  }
  return merged;
}

export function mergeLearningPreferences(
  local: LearningPreferences,
  remote: LearningPreferences,
  mergedReservedMeta: Record<string, ReservedPaperSyncMeta>,
): LearningPreferences {
  const preferLocalScalar = compareIso(local.updatedAt, remote.updatedAt) >= 0;
  const primary = preferLocalScalar ? local : remote;

  const allPaperIds = new Set<string>([
    ...local.reservedPaperIds,
    ...remote.reservedPaperIds,
    ...Object.keys(mergedReservedMeta),
  ]);

  const localSet = new Set(local.reservedPaperIds);
  const remoteSet = new Set(remote.reservedPaperIds);
  const mergedReservedIds: string[] = [];

  for (const id of allPaperIds) {
    if (!parsePaperSetId(id)) continue;
    const meta = mergedReservedMeta[id];
    if (meta) {
      if (meta.reserved) mergedReservedIds.push(id);
    } else if (local.updatedAt || remote.updatedAt) {
      // 无单套时间戳记录时，回退到整体更新时间较新的一侧
      const inPrimary = preferLocalScalar ? localSet.has(id) : remoteSet.has(id);
      if (inPrimary) mergedReservedIds.push(id);
    } else if (localSet.has(id) || remoteSet.has(id)) {
      mergedReservedIds.push(id);
    }
  }

  let latestUpdatedAt = primary.updatedAt;
  for (const entry of Object.values(mergedReservedMeta)) {
    if (compareIso(entry.updatedAt, latestUpdatedAt) > 0) {
      latestUpdatedAt = entry.updatedAt;
    }
  }

  return {
    ieltsExamDate: primary.ieltsExamDate,
    planningMode: primary.planningMode,
    interestTopics: [...primary.interestTopics],
    assistantFrequency: primary.assistantFrequency,
    assistantCharacter: primary.assistantCharacter,
    reservedPaperIds: mergedReservedIds.sort(),
    updatedAt: latestUpdatedAt,
  };
}
