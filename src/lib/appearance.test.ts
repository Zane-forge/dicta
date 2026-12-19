import { describe, expect, it } from "vitest";
import { APPEARANCE_STORAGE_KEY, VISUAL_MODE_STORAGE_KEY } from "../config";
import { readAppearance, writeAppearance } from "./appearance";
import { readVisualMode, writeVisualMode, type VisualModeStorage } from "./visualMode";

function memory(): VisualModeStorage {
  const map = new Map<string, string>();
  return {
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => {
      map.set(key, value);
    },
  };
}

describe("appearance preference", () => {
  it("缺省为日间", () => {
    expect(readAppearance(memory())).toBe("light");
  });

  it("只接受 light 与 dark", () => {
    const store = memory();
    store.setItem(APPEARANCE_STORAGE_KEY, "DARK");
    expect(readAppearance(store)).toBe("light");
    writeAppearance("dark", store);
    expect(readAppearance(store)).toBe("dark");
    writeAppearance("light", store);
    expect(readAppearance(store)).toBe("light");
  });

  it("与材质偏好分键，互不覆盖", () => {
    const store = memory();
    writeAppearance("dark", store);
    writeVisualMode("minimal", store);
    expect(readAppearance(store)).toBe("dark");
    expect(readVisualMode(store)).toBe("minimal");
    expect(store.getItem(APPEARANCE_STORAGE_KEY)).toBe("dark");
    expect(store.getItem(VISUAL_MODE_STORAGE_KEY)).toBe("minimal");
  });

  it("存储不可用时回退到日间", () => {
    const broken: VisualModeStorage = {
      getItem: () => {
        throw new Error("denied");
      },
      setItem: () => {
        throw new Error("denied");
      },
    };
    expect(readAppearance(broken)).toBe("light");
    expect(() => writeAppearance("dark", broken)).not.toThrow();
    expect(readAppearance(null)).toBe("light");
  });
});
