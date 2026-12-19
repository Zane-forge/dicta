import { FONT_PREFERENCE_STORAGE_KEY } from "../config";
import type { VisualModeStorage } from "./visualMode";

export type EnglishFontId = "ibm-plex-sans" | "inter" | "plus-jakarta-sans";
export type ChineseFontId = "noto-sans-sc" | "noto-serif-sc" | "lxgw-wenkai";

export type FontPreference = {
  en: EnglishFontId;
  zh: ChineseFontId;
};

export const DEFAULT_FONT_PREFERENCE: FontPreference = {
  en: "ibm-plex-sans",
  zh: "noto-sans-sc",
};

export type FontOption<T extends string> = {
  id: T;
  label: string;
  hint: string;
  previewFamily: string;
};

export const ENGLISH_FONT_OPTIONS: readonly FontOption<EnglishFontId>[] = [
  {
    id: "ibm-plex-sans",
    label: "IBM Plex Sans",
    hint: "默认",
    previewFamily: '"IBM Plex Sans", sans-serif',
  },
  {
    id: "inter",
    label: "Inter",
    hint: "极简",
    previewFamily: '"Inter", sans-serif',
  },
  {
    id: "plus-jakarta-sans",
    label: "Plus Jakarta Sans",
    hint: "柔和",
    previewFamily: '"Plus Jakarta Sans", sans-serif',
  },
];

export const CHINESE_FONT_OPTIONS: readonly FontOption<ChineseFontId>[] = [
  {
    id: "noto-sans-sc",
    label: "思源黑体",
    hint: "默认",
    previewFamily: '"Noto Sans SC", sans-serif',
  },
  {
    id: "noto-serif-sc",
    label: "思源宋体",
    hint: "衬线",
    previewFamily: '"Noto Serif SC", serif',
  },
  {
    id: "lxgw-wenkai",
    label: "霞鹜文楷",
    hint: "手写",
    previewFamily: '"LXGW WenKai TC", serif',
  },
];

function browserStorage(): VisualModeStorage | null {
  try {
    if (typeof localStorage === "undefined") return null;
    return localStorage;
  } catch {
    return null;
  }
}

export function isEnglishFontId(value: unknown): value is EnglishFontId {
  return value === "ibm-plex-sans" || value === "inter" || value === "plus-jakarta-sans";
}

export function isChineseFontId(value: unknown): value is ChineseFontId {
  return value === "noto-sans-sc" || value === "noto-serif-sc" || value === "lxgw-wenkai";
}

export function isDefaultFontPreference(pref: FontPreference): boolean {
  return pref.en === DEFAULT_FONT_PREFERENCE.en && pref.zh === DEFAULT_FONT_PREFERENCE.zh;
}

/** 读不到或内容损坏时回退到全站默认方案 C。 */
export function readFontPreference(storage: VisualModeStorage | null = browserStorage()): FontPreference {
  if (storage === null) return { ...DEFAULT_FONT_PREFERENCE };
  try {
    const raw = storage.getItem(FONT_PREFERENCE_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_FONT_PREFERENCE };
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null) return { ...DEFAULT_FONT_PREFERENCE };
    const record = parsed as Record<string, unknown>;
    return {
      en: isEnglishFontId(record.en) ? record.en : DEFAULT_FONT_PREFERENCE.en,
      zh: isChineseFontId(record.zh) ? record.zh : DEFAULT_FONT_PREFERENCE.zh,
    };
  } catch {
    return { ...DEFAULT_FONT_PREFERENCE };
  }
}

export function writeFontPreference(
  pref: FontPreference,
  storage: VisualModeStorage | null = browserStorage(),
): void {
  if (storage === null) return;
  try {
    storage.setItem(FONT_PREFERENCE_STORAGE_KEY, JSON.stringify(pref));
  } catch {
    /* 偏好写不进去时仍允许本次会话内切换。 */
  }
}

const loadedOptionalFonts = new Set<string>();

/** 按需动态加载非默认开源字体，避免拖慢首屏加载。 */
export function ensureFontAssetsLoaded(pref: FontPreference): void {
  if (pref.en === "inter" && !loadedOptionalFonts.has("inter")) {
    loadedOptionalFonts.add("inter");
    void Promise.all([
      import("@fontsource/inter/400.css"),
      import("@fontsource/inter/500.css"),
      import("@fontsource/inter/600.css"),
      import("@fontsource/inter/700.css"),
    ]);
  }
  if (pref.en === "plus-jakarta-sans" && !loadedOptionalFonts.has("plus-jakarta-sans")) {
    loadedOptionalFonts.add("plus-jakarta-sans");
    void Promise.all([
      import("@fontsource/plus-jakarta-sans/400.css"),
      import("@fontsource/plus-jakarta-sans/500.css"),
      import("@fontsource/plus-jakarta-sans/600.css"),
      import("@fontsource/plus-jakarta-sans/700.css"),
    ]);
  }
  if (pref.zh === "noto-serif-sc" && !loadedOptionalFonts.has("noto-serif-sc")) {
    loadedOptionalFonts.add("noto-serif-sc");
    void Promise.all([
      import("@fontsource/noto-serif-sc/400.css"),
      import("@fontsource/noto-serif-sc/500.css"),
      import("@fontsource/noto-serif-sc/700.css"),
    ]);
  }
  if (pref.zh === "lxgw-wenkai" && !loadedOptionalFonts.has("lxgw-wenkai")) {
    loadedOptionalFonts.add("lxgw-wenkai");
    void Promise.all([
      import("@fontsource/lxgw-wenkai-tc/400.css"),
      import("@fontsource/lxgw-wenkai-tc/700.css"),
    ]);
  }
}

/** 写到 html 的 data-font-en / data-font-zh，由 tokens.css 无刷新切换全站字体。 */
export function applyFontPreference(pref: FontPreference): void {
  ensureFontAssetsLoaded(pref);
  if (typeof document === "undefined") return;
  document.documentElement.dataset.fontEn = pref.en;
  document.documentElement.dataset.fontZh = pref.zh;
}
