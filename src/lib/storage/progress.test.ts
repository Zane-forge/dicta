import { describe, expect, it } from "vitest";
import { PROGRESS_STORAGE_KEY } from "../../config";
import { emptySectionProgress, loadProgress, saveProgress, saveSectionProgress, type KeyValueStorage } from "./progress";
import type { ProgressStore, SectionProgress } from "./types";

function memoryStorage(initial?: string): KeyValueStorage & { snapshot(): string | null } {
  const data = new Map<string, string>();
  if (initial !== undefined) data.set(PROGRESS_STORAGE_KEY, initial);
  return {
    getItem(key) {
      return data.get(key) ?? null;
    },
    setItem(key, value) {
      data.set(key, value);
    },
    snapshot() {
      return data.get(PROGRESS_STORAGE_KEY) ?? null;
    },
  };
}

function section(overrides: Partial<SectionProgress> = {}): SectionProgress {
  return { ...emptySectionProgress(), ...overrides };
}

describe("loadProgress", () => {
  it("没有记录时返回空进度，不算损坏", () => {
    expect(loadProgress(memoryStorage())).toEqual({
      store: { lastSectionId: null, sections: {} },
      discardedSectionIds: [],
      reset: false,
    });
  });

  it("JSON 损坏或读失败时整份回退", () => {
    expect(loadProgress(memoryStorage("{")).reset).toBe(true);
    const throwing: KeyValueStorage = {
      getItem() {
        throw new Error("blocked");
      },
      setItem() {},
    };
    expect(loadProgress(throwing)).toEqual({
      store: { lastSectionId: null, sections: {} },
      discardedSectionIds: [],
      reset: true,
    });
  });

  it("坏掉的 Section 丢掉，完好的留下", () => {
    const raw = JSON.stringify({
      lastSectionId: "t1s1",
      sections: {
        t1s1: { currentIndex: "nope" },
        t1s2: section({ currentIndex: 3, inputs: { "t1s2-b001": "park" } }),
      },
    });
    const loaded = loadProgress(memoryStorage(raw));
    expect(loaded.reset).toBe(false);
    expect(loaded.discardedSectionIds).toEqual(["cam20:t1s1"]);
    expect(loaded.store.lastSectionId).toBeNull();
    expect(loaded.store.sections["cam20:t1s2"]?.currentIndex).toBe(3);
    expect(loaded.store.sections["cam20:t1s1"]).toBeUndefined();
  });

  it("对错标记和错因不一致时丢掉该 Section", () => {
    const raw = JSON.stringify({
      lastSectionId: null,
      sections: {
        t1s1: section({
          firstResults: {
            "t1s1-b001": { input: "tower", result: { correct: true, errorType: "spelling" } },
          },
        }),
      },
    });
    const loaded = loadProgress(memoryStorage(raw));
    expect(loaded.discardedSectionIds).toEqual(["cam20:t1s1"]);
    expect(loaded.store.sections).toEqual({});
  });
});

describe("saveProgress", () => {
  it("写入后再读出同一份进度", () => {
    const storage = memoryStorage();
    const store: ProgressStore = {
      lastSectionId: "cam20:t1s1",
      sections: {
        "cam20:t1s1": section({
          currentIndex: 2,
          inputs: { "t1s1-b001": "Take Up" },
          firstResults: {
            "t1s1-b001": { input: "Take Up", result: { correct: true, errorType: null } },
          },
          revealed: [0],
          completedAt: "2026-12-10T12:00:00.000Z",
        }),
      },
    };
    expect(saveProgress(store, storage)).toBe(true);
    expect(loadProgress(storage).store).toEqual(store);
  });

  it("写入失败时返回 false，不抛错", () => {
    const storage: KeyValueStorage = {
      getItem() {
        return null;
      },
      setItem() {
        throw new Error("quota");
      },
    };
    expect(saveProgress({ lastSectionId: null, sections: {} }, storage)).toBe(false);
  });

  it("saveSectionProgress 只合并当前篇，不覆盖另一标签页已写入的其他篇", () => {
    const storage = memoryStorage();
    const s1 = section({ currentIndex: 3, inputs: { "t1s1-b001": "fish" } });
    const s2 = section({ currentIndex: 1, inputs: { "t1s2-b001": "pottery" } });
    expect(saveSectionProgress("cam20:t1s1", s1, storage)).toBe(true);
    expect(saveSectionProgress("cam20:t1s2", s2, storage)).toBe(true);
    const loaded = loadProgress(storage).store;
    expect(loaded.sections["cam20:t1s1"]).toEqual(s1);
    expect(loaded.sections["cam20:t1s2"]).toEqual(s2);
    expect(loaded.lastSectionId).toBe("cam20:t1s2");
  });

  it("cam19:t1s1 与 cam20:t1s1 互不覆盖", () => {
    const storage = memoryStorage();
    const cam20 = section({ currentIndex: 3, inputs: { "t1s1-b001": "fish" } });
    const cam19 = section({ currentIndex: 1, inputs: { "t1s1-b001": "park" } });
    expect(saveSectionProgress("cam20:t1s1", cam20, storage)).toBe(true);
    expect(saveSectionProgress("cam19:t1s1", cam19, storage)).toBe(true);
    const loaded = loadProgress(storage).store;
    expect(loaded.sections["cam20:t1s1"]).toEqual(cam20);
    expect(loaded.sections["cam19:t1s1"]).toEqual(cam19);
    expect(loaded.lastSectionId).toBe("cam19:t1s1");
  });

  it("旧版裸键读取时归到 cam20，已有 cam20 键优先于裸键", () => {
    const legacy = JSON.stringify({
      lastSectionId: "t1s2",
      sections: {
        t1s1: section({ currentIndex: 4 }),
        t1s2: section({ currentIndex: 1 }),
      },
    });
    const migrated = loadProgress(memoryStorage(legacy)).store;
    expect(migrated.lastSectionId).toBe("cam20:t1s2");
    expect(migrated.sections["cam20:t1s1"]?.currentIndex).toBe(4);
    expect(migrated.sections["cam20:t1s2"]?.currentIndex).toBe(1);
    expect(migrated.sections.t1s1).toBeUndefined();

    const both = JSON.stringify({
      lastSectionId: "t1s1",
      sections: {
        t1s1: section({ currentIndex: 1 }),
        "cam20:t1s1": section({ currentIndex: 8 }),
      },
    });
    const kept = loadProgress(memoryStorage(both)).store;
    expect(kept.sections["cam20:t1s1"]?.currentIndex).toBe(8);
    expect(kept.lastSectionId).toBe("cam20:t1s1");
    expect(Object.keys(kept.sections)).toEqual(["cam20:t1s1"]);
  });

  it("localStorage 访问被禁用（抛出 SecurityError）时不崩溃", () => {
    const original = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
    Object.defineProperty(globalThis, "localStorage", {
      configurable: true,
      get() {
        throw new Error("SecurityError");
      },
    });
    try {
      expect(loadProgress().reset).toBe(true);
      expect(saveProgress({ lastSectionId: null, sections: {} })).toBe(false);
      expect(saveSectionProgress("t1s1", section())).toBe(false);
    } finally {
      if (original) Object.defineProperty(globalThis, "localStorage", original);
      else Reflect.deleteProperty(globalThis, "localStorage");
    }
  });
});
