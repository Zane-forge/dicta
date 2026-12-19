import { describe, expect, it } from "vitest";
import { APPEARANCE_STORAGE_KEY, FONT_PREFERENCE_STORAGE_KEY } from "../config";
import { readAppearance, writeAppearance } from "./appearance";
import {
  DEFAULT_FONT_PREFERENCE,
  isDefaultFontPreference,
  readFontPreference,
  writeFontPreference,
} from "./fontPreference";
import type { VisualModeStorage } from "./visualMode";

function memory(): VisualModeStorage {
  const map = new Map<string, string>();
  return {
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => {
      map.set(key, value);
    },
  };
}

describe("font preference", () => {
  it("缺省为方案 C（IBM Plex Sans + 思源黑体）", () => {
    const pref = readFontPreference(memory());
    expect(pref).toEqual(DEFAULT_FONT_PREFERENCE);
    expect(isDefaultFontPreference(pref)).toBe(true);
  });

  it("支持独立读写中英文字体，并过滤非法值", () => {
    const store = memory();
    store.setItem(FONT_PREFERENCE_STORAGE_KEY, JSON.stringify({ en: "inter", zh: "unknown" }));
    expect(readFontPreference(store)).toEqual({ en: "inter", zh: "noto-sans-sc" });

    writeFontPreference({ en: "plus-jakarta-sans", zh: "lxgw-wenkai" }, store);
    expect(readFontPreference(store)).toEqual({ en: "plus-jakarta-sans", zh: "lxgw-wenkai" });
    expect(isDefaultFontPreference(readFontPreference(store))).toBe(false);
  });

  it("JSON 损坏或存储不可用时安全回退默认方案", () => {
    const store = memory();
    store.setItem(FONT_PREFERENCE_STORAGE_KEY, "{broken");
    expect(readFontPreference(store)).toEqual(DEFAULT_FONT_PREFERENCE);

    const broken: VisualModeStorage = {
      getItem: () => {
        throw new Error("denied");
      },
      setItem: () => {
        throw new Error("denied");
      },
    };
    expect(readFontPreference(broken)).toEqual(DEFAULT_FONT_PREFERENCE);
    expect(() => writeFontPreference({ en: "inter", zh: "noto-serif-sc" }, broken)).not.toThrow();
    expect(readFontPreference(null)).toEqual(DEFAULT_FONT_PREFERENCE);
  });

  it("与日夜间主题偏好分键，互不覆盖", () => {
    const store = memory();
    writeAppearance("dark", store);
    writeFontPreference({ en: "inter", zh: "lxgw-wenkai" }, store);
    expect(readAppearance(store)).toBe("dark");
    expect(readFontPreference(store)).toEqual({ en: "inter", zh: "lxgw-wenkai" });
    expect(store.getItem(APPEARANCE_STORAGE_KEY)).toBe("dark");
  });
});
