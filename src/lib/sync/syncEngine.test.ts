import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "../auth/types";
import { emptyProgress, emptySectionProgress, saveSectionProgress } from "../storage";
import {
  createScopedStorage,
  getAccountRevision,
  isAccountDirty,
  readScopeSnapshot,
  setAccountRevision,
  setActiveScope,
  writeScopeSnapshot,
} from "./scopedStorage";
import { emptyLearningSnapshot } from "./snapshot";
import { LearningSyncEngine } from "./syncEngine";

const apiMocks = vi.hoisted(() => ({
  fetchCloudSnapshot: vi.fn(),
  pushCloudSnapshot: vi.fn(),
}));

vi.mock("../auth/api", () => ({
  fetchCloudSnapshot: apiMocks.fetchCloudSnapshot,
  pushCloudSnapshot: apiMocks.pushCloudSnapshot,
}));

function installWindowStorage(): Storage {
  const map = new Map<string, string>();
  const storage: Storage = {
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
  Object.defineProperty(globalThis, "window", {
    value: {
      localStorage: storage,
      setTimeout: globalThis.setTimeout.bind(globalThis),
      clearTimeout: globalThis.clearTimeout.bind(globalThis),
    },
    configurable: true,
    writable: true,
  });
  Object.defineProperty(globalThis, "navigator", {
    value: { onLine: true },
    configurable: true,
    writable: true,
  });
  return storage;
}

describe("LearningSyncEngine", () => {
  let raw: Storage;

  beforeEach(() => {
    raw = installWindowStorage();
    setActiveScope("guest");
    apiMocks.fetchCloudSnapshot.mockReset();
    apiMocks.pushCloudSnapshot.mockReset();
  });

  afterEach(() => {
    Reflect.deleteProperty(globalThis, "window");
    Reflect.deleteProperty(globalThis, "navigator");
  });

  it("ignores late responses after switching from account A to account B", async () => {
    let resolveFetch!: (val: unknown) => void;
    apiMocks.fetchCloudSnapshot.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveFetch = resolve;
        }),
    );

    const onDataUpdated = vi.fn();
    const engine = new LearningSyncEngine({
      onStateChange: () => {},
      onDataUpdated,
      onSessionExpired: () => {},
    });

    setActiveScope("user-a");
    const syncPromise = engine.syncNow();

    setActiveScope("user-b");
    engine.resetForScopeChange("user-b");

    const remoteA = emptyLearningSnapshot();
    remoteA.progress = {
      lastSectionId: "cam20:t1s1",
      sections: { "cam20:t1s1": { ...emptySectionProgress(), currentIndex: 8 } },
    };
    resolveFetch({ revision: 3, snapshot: remoteA, updatedAt: "2026-12-16T10:00:00.000Z" });

    const ok = await syncPromise;
    expect(ok).toBe(false);
    expect(readScopeSnapshot("user-b", raw).progress).toEqual(emptyProgress());
    expect(onDataUpdated).not.toHaveBeenCalled();
  });

  it("preserves original guest data if cloud import fails, and clears only after success", async () => {
    const guestStorage = createScopedStorage(() => "guest", raw);
    saveSectionProgress("cam20:t1s1", { ...emptySectionProgress(), currentIndex: 4 }, guestStorage);

    const engine = new LearningSyncEngine({
      onStateChange: () => {},
      onDataUpdated: () => {},
      onSessionExpired: () => {},
    });

    setActiveScope("user-a");
    apiMocks.fetchCloudSnapshot.mockResolvedValueOnce({
      revision: 0,
      snapshot: emptyLearningSnapshot(),
      updatedAt: null,
    });
    apiMocks.pushCloudSnapshot.mockRejectedValueOnce(
      new ApiError(0, { code: "NETWORK_ERROR", message: "offline" }),
    );

    const failed = await engine.importGuestSnapshot();
    expect(failed).toEqual({ ok: false, clearedGuest: false });
    expect(readScopeSnapshot("guest", raw).progress.sections["cam20:t1s1"]?.currentIndex).toBe(4);

    apiMocks.fetchCloudSnapshot.mockResolvedValueOnce({
      revision: 0,
      snapshot: emptyLearningSnapshot(),
      updatedAt: null,
    });
    apiMocks.pushCloudSnapshot.mockImplementationOnce(async (_rev, snap) => ({
      revision: 1,
      snapshot: snap,
      updatedAt: "2026-12-16T10:01:00.000Z",
    }));

    const succeeded = await engine.importGuestSnapshot();
    expect(succeeded).toEqual({ ok: true, clearedGuest: true });
    expect(readScopeSnapshot("guest", raw).progress).toEqual(emptyProgress());
    expect(readScopeSnapshot("user-a", raw).progress.sections["cam20:t1s1"]?.currentIndex).toBe(4);
    expect(getAccountRevision("user-a", raw)).toBe(1);
    expect(isAccountDirty("user-a", raw)).toBe(false);
  });

  it("keeps newly added guest records if another tab writes while guest import is in flight", async () => {
    const guestStorage = createScopedStorage(() => "guest", raw);
    saveSectionProgress("cam20:t1s1", { ...emptySectionProgress(), currentIndex: 4 }, guestStorage);

    setActiveScope("user-a");
    apiMocks.fetchCloudSnapshot.mockResolvedValueOnce({
      userId: "user-a",
      revision: 0,
      snapshot: emptyLearningSnapshot(),
      updatedAt: null,
    });
    apiMocks.pushCloudSnapshot.mockImplementationOnce(async (_rev, snap) => {
      saveSectionProgress("cam20:t1s2", { ...emptySectionProgress(), currentIndex: 2 }, guestStorage);
      return { userId: "user-a", revision: 1, snapshot: snap, updatedAt: "2026-12-16T10:01:00.000Z" };
    });

    const engine = new LearningSyncEngine({
      onStateChange: () => {},
      onDataUpdated: () => {},
      onSessionExpired: () => {},
    });

    const result = await engine.importGuestSnapshot();
    expect(result).toEqual({ ok: true, clearedGuest: false });
    expect(readScopeSnapshot("guest", raw).progress.sections["cam20:t1s2"]?.currentIndex).toBe(2);
  });

  it("merges remote records into local cache even when user writes during in-flight push", async () => {
    setActiveScope("user-a");
    const scoped = createScopedStorage(() => "user-a", raw);
    saveSectionProgress("cam20:t1s1", { ...emptySectionProgress(), currentIndex: 1 }, scoped);
    setAccountRevision("user-a", 1, raw);

    const remoteSnap = emptyLearningSnapshot();
    remoteSnap.progress = {
      lastSectionId: "cam20:t1s2",
      sections: { "cam20:t1s2": { ...emptySectionProgress(), currentIndex: 6 } },
    };
    remoteSnap.meta.sections["cam20:t1s2"] = { updatedAt: "2026-12-16T10:01:00.000Z" };

    apiMocks.pushCloudSnapshot
      .mockRejectedValueOnce(
        new ApiError(
          409,
          { code: "SYNC_REVISION_CONFLICT", message: "conflict" },
          { revision: 2, snapshot: remoteSnap },
        ),
      )
      .mockImplementationOnce(async (rev, snap) => {
        // 模拟上传飞在半路期间本机又有一次新写入
        saveSectionProgress("cam20:t1s1", { ...emptySectionProgress(), currentIndex: 3 }, scoped);
        return { userId: "user-a", revision: rev + 1, snapshot: snap, updatedAt: "2026-12-16T10:02:00.000Z" };
      });

    const engine = new LearningSyncEngine({
      onStateChange: () => {},
      onDataUpdated: () => {},
      onSessionExpired: () => {},
    });

    const ok = await engine.syncNow();
    expect(ok).toBe(true);
    expect(isAccountDirty("user-a", raw)).toBe(true);
    const localAfter = readScopeSnapshot("user-a", raw);
    expect(localAfter.progress.sections["cam20:t1s1"]?.currentIndex).toBe(3);
    expect(localAfter.progress.sections["cam20:t1s2"]?.currentIndex).toBe(6);
  });

  it("notifies account mismatch when server detects cross-tab cookie switch", async () => {
    setActiveScope("user-a");
    apiMocks.fetchCloudSnapshot.mockRejectedValueOnce(
      new ApiError(409, { code: "ACCOUNT_MISMATCH", message: "switched" }),
    );
    const onMismatch = vi.fn();
    const engine = new LearningSyncEngine({
      onStateChange: () => {},
      onDataUpdated: () => {},
      onSessionExpired: () => {},
      onAccountMismatch: onMismatch,
    });

    const ok = await engine.syncNow();
    expect(ok).toBe(false);
    expect(onMismatch).toHaveBeenCalledTimes(1);
  });

  it("does not advance revision if writing remote snapshot to localStorage fails", async () => {
    setActiveScope("user-a");
    const remoteSnap = emptyLearningSnapshot();
    remoteSnap.progress = {
      lastSectionId: "cam20:t1s1",
      sections: { "cam20:t1s1": { ...emptySectionProgress(), currentIndex: 4 } },
    };
    apiMocks.fetchCloudSnapshot.mockResolvedValueOnce({
      userId: "user-a",
      revision: 5,
      snapshot: remoteSnap,
      updatedAt: "2026-12-16T10:00:00.000Z",
    });

    const originalSetItem = raw.setItem.bind(raw);
    vi.spyOn(raw, "setItem").mockImplementation((key, value) => {
      if (key.includes("ielts-cam20-progress-v1")) {
        throw new Error("QuotaExceededError");
      }
      originalSetItem(key, value);
    });

    let lastStatus = "";
    const engine = new LearningSyncEngine({
      onStateChange: (s) => {
        lastStatus = s.status;
      },
      onDataUpdated: () => {},
      onSessionExpired: () => {},
    });

    const ok = await engine.syncNow();
    expect(ok).toBe(false);
    expect(getAccountRevision("user-a", raw)).toBe(0);
    expect(lastStatus).toBe("error");
  });

  it("preserves original remote conflict version when user edits again during conflict push", async () => {
    setActiveScope("user-a");
    const scoped = createScopedStorage(() => "user-a", raw);
    saveSectionProgress("cam20:t1s1", { ...emptySectionProgress(), inputs: { "t1s1-b001": "A" } }, scoped);
    setAccountRevision("user-a", 1, raw);

    const remoteSnap = emptyLearningSnapshot();
    remoteSnap.progress = {
      lastSectionId: "cam20:t1s1",
      sections: { "cam20:t1s1": { ...emptySectionProgress(), inputs: { "t1s1-b001": "B" } } },
    };
    remoteSnap.meta.sections["cam20:t1s1"] = { updatedAt: "2026-12-16T09:50:00.000Z" };

    apiMocks.pushCloudSnapshot
      .mockRejectedValueOnce(
        new ApiError(
          409,
          { code: "SYNC_REVISION_CONFLICT", message: "conflict" },
          { revision: 2, snapshot: remoteSnap },
        ),
      )
      .mockImplementationOnce(async (rev, snap) => {
        saveSectionProgress("cam20:t1s1", { ...emptySectionProgress(), inputs: { "t1s1-b001": "C" } }, scoped);
        return { userId: "user-a", revision: rev + 1, snapshot: snap, updatedAt: "2026-12-16T10:02:00.000Z" };
      });

    let capturedConflicts: unknown[] = [];
    const engine = new LearningSyncEngine({
      onStateChange: (s) => {
        capturedConflicts = s.conflicts;
      },
      onDataUpdated: () => {},
      onSessionExpired: () => {},
    });

    const ok = await engine.syncNow();
    expect(ok).toBe(true);
    expect(capturedConflicts).toHaveLength(1);
    const conflict = capturedConflicts[0] as { remoteProgress?: { inputs?: Record<string, string> }; localProgress?: { inputs?: Record<string, string> } };
    expect(conflict.remoteProgress?.inputs?.["t1s1-b001"]).toBe("B");
    expect(conflict.localProgress?.inputs?.["t1s1-b001"]).toBe("C");
  });

  it("retries with merged snapshot on 409 revision conflict", async () => {
    setActiveScope("user-a");
    const localSnap = emptyLearningSnapshot();
    localSnap.progress = {
      lastSectionId: "cam20:t1s1",
      sections: { "cam20:t1s1": { ...emptySectionProgress(), currentIndex: 2 } },
    };
    localSnap.meta.sections["cam20:t1s1"] = { updatedAt: "2026-12-16T10:00:00.000Z" };
    writeScopeSnapshot("user-a", localSnap, raw);
    setAccountRevision("user-a", 1, raw);

    const remoteSnap = emptyLearningSnapshot();
    remoteSnap.progress = {
      lastSectionId: "cam20:t1s2",
      sections: { "cam20:t1s2": { ...emptySectionProgress(), currentIndex: 5 } },
    };
    remoteSnap.meta.sections["cam20:t1s2"] = { updatedAt: "2026-12-16T10:01:00.000Z" };

    // simulate local dirty write
    const scoped = createScopedStorage(() => "user-a", raw);
    saveSectionProgress("cam20:t1s1", { ...emptySectionProgress(), currentIndex: 3 }, scoped);

    apiMocks.pushCloudSnapshot
      .mockRejectedValueOnce(
        new ApiError(
          409,
          { code: "SYNC_REVISION_CONFLICT", message: "conflict" },
          { revision: 2, snapshot: remoteSnap },
        ),
      )
      .mockImplementationOnce(async (rev, snap) => ({
        revision: rev + 1,
        snapshot: snap,
        updatedAt: "2026-12-16T10:02:00.000Z",
      }));

    const engine = new LearningSyncEngine({
      onStateChange: () => {},
      onDataUpdated: () => {},
      onSessionExpired: () => {},
    });

    const ok = await engine.syncNow();
    expect(ok).toBe(true);
    expect(getAccountRevision("user-a", raw)).toBe(3);
    const merged = readScopeSnapshot("user-a", raw);
    expect(merged.progress.sections["cam20:t1s1"]?.currentIndex).toBe(3);
    expect(merged.progress.sections["cam20:t1s2"]?.currentIndex).toBe(5);
  });
});
