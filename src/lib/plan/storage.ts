import { PLAN_DAILY_STATE_STORAGE_KEY, PLAN_PREFERENCE_STORAGE_KEY } from "../../config";
import type { VisualModeStorage } from "../visualMode";
import type { PlanDailyState, PlanMode, PlanTaskId } from "./types";

const VALID_TASK_IDS = new Set<PlanTaskId>(["review_words", "daily_material", "replay_real"]);

function browserStorage(): VisualModeStorage | null {
  try {
    if (typeof localStorage === "undefined") return null;
    return localStorage;
  } catch {
    return null;
  }
}

export function isPlanMode(value: unknown): value is PlanMode {
  return value === "auto" || value === "manual";
}

export function readPlanMode(storage: VisualModeStorage | null = browserStorage()): PlanMode {
  if (!storage) return "auto";
  try {
    const raw = storage.getItem(PLAN_PREFERENCE_STORAGE_KEY);
    return isPlanMode(raw) ? raw : "auto";
  } catch {
    return "auto";
  }
}

export function writePlanMode(mode: PlanMode, storage: VisualModeStorage | null = browserStorage()): void {
  if (!storage) return;
  try {
    storage.setItem(PLAN_PREFERENCE_STORAGE_KEY, mode);
  } catch {
    /* ignore storage errors */
  }
}

export function emptyPlanDailyState(day: string): PlanDailyState {
  return {
    day,
    skippedIds: [],
    completedIds: [],
    replayOffset: 0,
  };
}

function parseTaskIdList(value: unknown): PlanTaskId[] {
  if (!Array.isArray(value)) return [];
  const out: PlanTaskId[] = [];
  for (const item of value) {
    if (typeof item === "string" && VALID_TASK_IDS.has(item as PlanTaskId) && !out.includes(item as PlanTaskId)) {
      out.push(item as PlanTaskId);
    }
  }
  return out;
}

export function readPlanDailyState(
  day: string,
  storage: VisualModeStorage | null = browserStorage(),
): PlanDailyState {
  if (!storage) return emptyPlanDailyState(day);
  try {
    const raw = storage.getItem(PLAN_DAILY_STATE_STORAGE_KEY);
    if (!raw) return emptyPlanDailyState(day);
    const parsed = JSON.parse(raw) as Partial<PlanDailyState> | null;
    if (!parsed || typeof parsed !== "object" || parsed.day !== day) {
      return emptyPlanDailyState(day);
    }
    const offset =
      typeof parsed.replayOffset === "number" && Number.isInteger(parsed.replayOffset) && parsed.replayOffset >= 0
        ? parsed.replayOffset
        : 0;
    return {
      day,
      skippedIds: parseTaskIdList(parsed.skippedIds),
      completedIds: parseTaskIdList(parsed.completedIds),
      replayOffset: offset,
    };
  } catch {
    return emptyPlanDailyState(day);
  }
}

export function writePlanDailyState(
  state: PlanDailyState,
  storage: VisualModeStorage | null = browserStorage(),
): void {
  if (!storage) return;
  try {
    storage.setItem(PLAN_DAILY_STATE_STORAGE_KEY, JSON.stringify(state));
  } catch {
    /* ignore storage errors */
  }
}
