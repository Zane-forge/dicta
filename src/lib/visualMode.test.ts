import { describe, expect, it } from "vitest";
import { VISUAL_GLASS_INTRO_KEY, VISUAL_MODE_STORAGE_KEY } from "../config";
import {
  commitVisualMode,
  ensureGlassIntroduced,
  peekGlassIntroduced,
  readVisualMode,
  writeVisualMode,
  type GlassIntroMemory,
  type VisualModeStorage,
} from "./visualMode";

function memory(): VisualModeStorage {
  const map = new Map<string, string>();
  return {
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => {
      map.set(key, value);
    },
  };
}

function intro(): GlassIntroMemory {
  return { introduced: false };
}

function broken(): VisualModeStorage {
  return {
    getItem: () => {
      throw new Error("denied");
    },
    setItem: () => {
      throw new Error("denied");
    },
  };
}

describe("visual mode preference", () => {
  it("缺省为默认模式", () => {
    expect(readVisualMode(memory())).toBe("minimal");
  });

  it("这一版记过体验之后才保留琉璃", () => {
    const store = memory();
    store.setItem(VISUAL_MODE_STORAGE_KEY, "minimal");
    expect(readVisualMode(store)).toBe("minimal");
    store.setItem(VISUAL_MODE_STORAGE_KEY, "rich");
    store.setItem(VISUAL_GLASS_INTRO_KEY, "1");
    expect(readVisualMode(store)).toBe("rich");
    expect(store.getItem(VISUAL_MODE_STORAGE_KEY)).toBe("rich");
    writeVisualMode("minimal", store);
    expect(readVisualMode(store)).toBe("minimal");
  });

  it("非法值回退到默认", () => {
    const store = memory();
    for (const bad of ["MINIMAL", "rich ", "", "glass", "default"]) {
      store.setItem(VISUAL_MODE_STORAGE_KEY, bad);
      expect(readVisualMode(store)).toBe("minimal");
    }
  });

  it("存储不可用时回退到默认", () => {
    expect(readVisualMode(broken())).toBe("minimal");
    expect(() => writeVisualMode("rich", broken())).not.toThrow();
    expect(readVisualMode(null)).toBe("minimal");
  });
});

describe("glass intro", () => {
  it("没有记录时，第一次主动开启才记下", () => {
    const store = memory();
    const seen = intro();
    expect(peekGlassIntroduced(store, seen)).toBe(false);
    expect(commitVisualMode("minimal", store, seen)).toEqual({ firstRich: false });
    expect(store.getItem(VISUAL_GLASS_INTRO_KEY)).toBeNull();
    expect(commitVisualMode("rich", store, seen)).toEqual({ firstRich: true });
    expect(store.getItem(VISUAL_GLASS_INTRO_KEY)).toBe("1");
    expect(readVisualMode(store)).toBe("rich");
    expect(commitVisualMode("minimal", store, seen)).toEqual({ firstRich: false });
    expect(commitVisualMode("rich", store, seen)).toEqual({ firstRich: false });
  });

  it("只保存过默认且没有体验记录时仍算未体验", () => {
    const store = memory();
    const seen = intro();
    store.setItem(VISUAL_MODE_STORAGE_KEY, "minimal");
    expect(readVisualMode(store)).toBe("minimal");
    expect(ensureGlassIntroduced(store, seen)).toBe(false);
    expect(store.getItem(VISUAL_GLASS_INTRO_KEY)).toBeNull();
    expect(seen.introduced).toBe(false);
  });

  it("升级前只保存过琉璃的人按新用户从默认开始", () => {
    const store = memory();
    const seen = intro();
    store.setItem(VISUAL_MODE_STORAGE_KEY, "rich");
    expect(peekGlassIntroduced(store, seen)).toBe(false);
    expect(ensureGlassIntroduced(store, seen)).toBe(false);
    expect(store.getItem(VISUAL_GLASS_INTRO_KEY)).toBeNull();
    expect(readVisualMode(store)).toBe("minimal");
    expect(store.getItem(VISUAL_MODE_STORAGE_KEY)).toBe("minimal");
    expect(seen.introduced).toBe(false);
    expect(commitVisualMode("rich", store, seen)).toEqual({ firstRich: true });
    expect(readVisualMode(store)).toBe("rich");
  });

  it("上一版自动写下的体验记录不算数", () => {
    const store = memory();
    const seen = intro();
    store.setItem(VISUAL_MODE_STORAGE_KEY, "rich");
    store.setItem("dicta-visual-glass-intro-v1", "1");
    expect(peekGlassIntroduced(store, seen)).toBe(false);
    expect(readVisualMode(store)).toBe("minimal");
    expect(store.getItem(VISUAL_GLASS_INTRO_KEY)).toBeNull();
    expect(commitVisualMode("rich", store, seen)).toEqual({ firstRich: true });
  });

  it("已有体验标记时再次开启不是首次", () => {
    const store = memory();
    const seen = intro();
    store.setItem(VISUAL_MODE_STORAGE_KEY, "minimal");
    store.setItem(VISUAL_GLASS_INTRO_KEY, "1");
    expect(peekGlassIntroduced(store, seen)).toBe(true);
    expect(commitVisualMode("rich", store, seen)).toEqual({ firstRich: false });
  });

  it("存储不可用时同一次运行只记一次", () => {
    const seen = intro();
    expect(peekGlassIntroduced(null, seen)).toBe(false);
    expect(commitVisualMode("rich", null, seen)).toEqual({ firstRich: true });
    expect(commitVisualMode("minimal", null, seen)).toEqual({ firstRich: false });
    expect(commitVisualMode("rich", null, seen)).toEqual({ firstRich: false });

    const denied = intro();
    expect(readVisualMode(broken())).toBe("minimal");
    expect(commitVisualMode("rich", broken(), denied)).toEqual({ firstRich: true });
    expect(denied.introduced).toBe(true);
    expect(commitVisualMode("minimal", broken(), denied)).toEqual({ firstRich: false });
    expect(commitVisualMode("rich", broken(), denied)).toEqual({ firstRich: false });
  });
});
