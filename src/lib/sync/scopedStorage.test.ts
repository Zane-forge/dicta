import { beforeEach, describe, expect, it, vi } from "vitest";
import { emptyNotebook, putSavedWord, removeEntry } from "../notebook";
import { emptyProgress, emptySectionProgress, loadProgress, saveSectionProgress } from "../storage";
import {
  clearGuestLearningData,
  createScopedStorage,
  getActiveScope,
  isAccountDirty,
  readScopeMeta,
  readScopeSnapshot,
  setActiveScope,
} from "./scopedStorage";
import { emptyLearningSnapshot } from "./snapshot";

function makeMemoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear() {
      map.clear();
    },
    getItem(key: string) {
      return map.get(key) ?? null;
    },
    key(index: number) {
      return [...map.keys()][index] ?? null;
    },
    removeItem(key: string) {
      map.delete(key);
    },
    setItem(key: string, value: string) {
      map.set(key, value);
    },
  };
}

describe("scopedStorage account isolation & mutation tracking", () => {
  beforeEach(() => {
    setActiveScope("guest");
  });

  it("isolates guest, account A, and account B caches completely", () => {
    const raw = makeMemoryStorage();
    let scope = "guest";
    const scoped = createScopedStorage(() => scope, raw);

    saveSectionProgress(
      "cam20:t1s1",
      { ...emptySectionProgress(), currentIndex: 2 },
      scoped,
    );

    scope = "user-a";
    saveSectionProgress(
      "cam20:t1s1",
      { ...emptySectionProgress(), currentIndex: 7 },
      scoped,
    );

    scope = "user-b";
    expect(loadProgress(scoped).store).toEqual(emptyProgress());

    scope = "guest";
    expect(loadProgress(scoped).store.sections["cam20:t1s1"]?.currentIndex).toBe(2);

    scope = "user-a";
    expect(loadProgress(scoped).store.sections["cam20:t1s1"]?.currentIndex).toBe(7);
    expect(isAccountDirty("user-a", raw)).toBe(true);
    expect(isAccountDirty("user-b", raw)).toBe(false);
  });

  it("records resetAt when a section is deleted from progress store", () => {
    const raw = makeMemoryStorage();
    const scoped = createScopedStorage(() => "user-a", raw);
    saveSectionProgress("cam20:t1s1", { ...emptySectionProgress(), currentIndex: 3 }, scoped);
    scoped.setItem("ielts-cam20-progress-v1", JSON.stringify(emptyProgress()));

    const meta = readScopeMeta("user-a", raw);
    expect(meta.sections["cam20:t1s1"]?.resetAt).toBeDefined();
  });

  it("records removedNotebookIds when an entry is deleted", () => {
    const raw = makeMemoryStorage();
    const scoped = createScopedStorage(() => "user-a", raw);
    const saved = putSavedWord(
      emptyNotebook(),
      {
        bookId: "cam20",
        sectionId: "t1s1",
        sentenceIndex: 0,
        blankId: "t1s1-b001",
        answer: "park",
        input: "park",
        epoch: 0,
        createdAt: "2026-12-16T08:00:00.000Z",
      },
      true,
    );
    scoped.setItem("dicta-notebook-v1", JSON.stringify(saved));
    const entryId = saved.entries[0]!.id;
    const removed = removeEntry(saved, entryId);
    scoped.setItem("dicta-notebook-v1", JSON.stringify(removed.store));

    const meta = readScopeMeta("user-a", raw);
    expect(meta.removedNotebookIds[entryId]).toBeDefined();
  });

  it("clearGuestLearningData only clears guest keys and keeps account keys intact", () => {
    const raw = makeMemoryStorage();
    const guestScoped = createScopedStorage(() => "guest", raw);
    const userScoped = createScopedStorage(() => "user-a", raw);
    saveSectionProgress("cam20:t1s1", { ...emptySectionProgress(), currentIndex: 1 }, guestScoped);
    saveSectionProgress("cam20:t1s1", { ...emptySectionProgress(), currentIndex: 9 }, userScoped);

    clearGuestLearningData(raw);
    expect(readScopeSnapshot("guest", raw)).toEqual(emptyLearningSnapshot());
    expect(readScopeSnapshot("user-a", raw).progress.sections["cam20:t1s1"]?.currentIndex).toBe(9);
  });

  it("exposes active scope safely", () => {
    setActiveScope("user-x");
    expect(getActiveScope()).toBe("user-x");
    setActiveScope("guest");
    expect(getActiveScope()).toBe("guest");
    vi.restoreAllMocks();
  });
});
