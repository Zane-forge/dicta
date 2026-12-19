import { APPEARANCE_STORAGE_KEY } from "../config";
import type { VisualModeStorage } from "./visualMode";

export type Appearance = "light" | "dark";

function browserStorage(): VisualModeStorage | null {
  try {
    if (typeof localStorage === "undefined") return null;
    return localStorage;
  } catch {
    return null;
  }
}

export function isAppearance(value: string | null): value is Appearance {
  return value === "light" || value === "dark";
}

/** 读不到或值不认识时保持日间，不跟随系统。 */
export function readAppearance(storage: VisualModeStorage | null = browserStorage()): Appearance {
  if (storage === null) return "light";
  try {
    const raw = storage.getItem(APPEARANCE_STORAGE_KEY);
    return isAppearance(raw) ? raw : "light";
  } catch {
    return "light";
  }
}

export function writeAppearance(appearance: Appearance, storage: VisualModeStorage | null = browserStorage()): void {
  if (storage === null) return;
  try {
    storage.setItem(APPEARANCE_STORAGE_KEY, appearance);
  } catch {
    /* 偏好写不进去时仍允许本次会话内切换。 */
  }
}

/**
 * 写到 data-theme：液态玻璃引擎已监听这个属性并重采样颜色，
 * 不必改渲染器，也不必重挂页面。
 */
export function applyAppearance(appearance: Appearance): void {
  if (typeof document === "undefined") return;
  document.documentElement.dataset.theme = appearance;
}
