import { VISUAL_GLASS_INTRO_KEY, VISUAL_MODE_STORAGE_KEY } from "../config";

export type VisualMode = "rich" | "minimal";

export interface VisualModeStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export interface GlassIntroMemory {
  introduced: boolean;
}

const GLASS_INTRO_VALUE = "1";

const runtimeIntro: GlassIntroMemory = { introduced: false };

function browserStorage(): VisualModeStorage | null {
  try {
    if (typeof localStorage === "undefined") return null;
    return localStorage;
  } catch {
    return null;
  }
}

export function isVisualMode(value: string | null): value is VisualMode {
  return value === "rich" || value === "minimal";
}

function introRecorded(storage: VisualModeStorage): boolean {
  return storage.getItem(VISUAL_GLASS_INTRO_KEY) === GLASS_INTRO_VALUE;
}

/**
 * 有效的 rich / minimal 原样保留。缺失、非法或读失败时用默认。
 * 升级前只存过琉璃、还没有体验记录的人，这一版按新用户从默认开始，且不记成已体验。
 */
export function readVisualMode(storage: VisualModeStorage | null = browserStorage()): VisualMode {
  if (storage === null) return "minimal";
  try {
    const raw = storage.getItem(VISUAL_MODE_STORAGE_KEY);
    if (raw === "rich" && !introRecorded(storage)) {
      writeVisualMode("minimal", storage);
      return "minimal";
    }
    return isVisualMode(raw) ? raw : "minimal";
  } catch {
    return "minimal";
  }
}

export function writeVisualMode(mode: VisualMode, storage: VisualModeStorage | null = browserStorage()): void {
  if (storage === null) return;
  try {
    storage.setItem(VISUAL_MODE_STORAGE_KEY, mode);
  } catch {
    /* 偏好写不进去时仍允许本次会话内切换。 */
  }
}

/** 同步写到文档根上，样式在同一帧生效，不必等 React 提交。 */
export function applyVisualMode(mode: VisualMode): void {
  if (typeof document === "undefined") return;
  document.documentElement.dataset.visual = mode;
}

/** 角标和首次提示只认这一份记录。升级前保存的琉璃不算体验过。 */
export function peekGlassIntroduced(
  storage: VisualModeStorage | null = browserStorage(),
  memory: GlassIntroMemory = runtimeIntro,
): boolean {
  if (memory.introduced) return true;
  if (storage === null) return false;
  try {
    return introRecorded(storage);
  } catch {
    return false;
  }
}

export function markGlassIntroduced(
  storage: VisualModeStorage | null = browserStorage(),
  memory: GlassIntroMemory = runtimeIntro,
): void {
  memory.introduced = true;
  if (storage === null) return;
  try {
    storage.setItem(VISUAL_GLASS_INTRO_KEY, GLASS_INTRO_VALUE);
  } catch {
    /* 写不进去时靠本次运行的内存标记，避免重复提示。 */
  }
}

/** 内存里已经体验过、存储里还没有标记时补写一次。没有标记就保持未体验。 */
export function ensureGlassIntroduced(
  storage: VisualModeStorage | null = browserStorage(),
  memory: GlassIntroMemory = runtimeIntro,
): boolean {
  const seen = peekGlassIntroduced(storage, memory);
  if (seen) markGlassIntroduced(storage, memory);
  return seen;
}

/** 用户主动选择。只有第一次切到琉璃时 firstRich 为真，调用方据此提示一次。 */
export function commitVisualMode(
  next: VisualMode,
  storage: VisualModeStorage | null = browserStorage(),
  memory: GlassIntroMemory = runtimeIntro,
): { firstRich: boolean } {
  const introduced = ensureGlassIntroduced(storage, memory);
  writeVisualMode(next, storage);
  const firstRich = next === "rich" && !introduced;
  if (firstRich) markGlassIntroduced(storage, memory);
  return { firstRich };
}
