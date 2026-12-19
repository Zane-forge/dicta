import { SYNC_DEBOUNCE_MS } from "../../config";
import { copy } from "../../copy";
import { fetchCloudSnapshot, pushCloudSnapshot } from "../auth/api";
import { ApiError } from "../auth/types";
import { mergeLearningSnapshots, type SyncConflict } from "./merge";
import {
  captureRawScopeEntries,
  clearGuestLearningDataIfUnchanged,
  getAccountRevision,
  getActiveScope,
  getScopeGeneration,
  getScopeWriteSeq,
  isAccountDirty,
  readAccountConflicts,
  readScopeSnapshot,
  setAccountDirty,
  setAccountRevision,
  writeAccountConflicts,
  writeScopeSnapshot,
  type CapturedRawEntries,
} from "./scopedStorage";
import type { LearningSnapshot } from "./snapshot";

export type SyncStatus = "idle" | "syncing" | "synced" | "offline" | "error";

export interface SyncStateSnapshot {
  status: SyncStatus;
  lastSyncedAt: string | null;
  lastError: string | null;
  conflicts: SyncConflict[];
}

function mergeConflictEntries(
  existing: SyncConflict,
  incoming: SyncConflict,
  preserveOriginalRemote: boolean,
): SyncConflict {
  if (!preserveOriginalRemote) return incoming;
  if (existing.kind === "dictation_section" && incoming.kind === "dictation_section") {
    return {
      ...incoming,
      id: existing.id,
      remoteProgress: existing.remoteProgress,
      remoteSummary: existing.remoteSummary,
      remoteUpdatedAt: existing.remoteUpdatedAt,
    };
  }
  if (existing.kind === "paper_draft" && incoming.kind === "paper_draft") {
    return {
      ...incoming,
      id: existing.id,
      remoteDraft: existing.remoteDraft,
      remoteSummary: existing.remoteSummary,
      remoteUpdatedAt: existing.remoteUpdatedAt,
    };
  }
  return incoming;
}

export class LearningSyncEngine {
  private debounceTimer: number | null = null;
  private inflightController: AbortController | null = null;
  private syncingPromise: Promise<boolean> | null = null;
  private onStateChange: (state: SyncStateSnapshot) => void;
  private onDataUpdated: () => void;
  private onSessionExpired: () => void;
  private onAccountMismatch: () => void;
  private state: SyncStateSnapshot = {
    status: "idle",
    lastSyncedAt: null,
    lastError: null,
    conflicts: [],
  };

  constructor(callbacks: {
    onStateChange: (state: SyncStateSnapshot) => void;
    onDataUpdated: () => void;
    onSessionExpired: () => void;
    onAccountMismatch?: () => void;
  }) {
    this.onStateChange = callbacks.onStateChange;
    this.onDataUpdated = callbacks.onDataUpdated;
    this.onSessionExpired = callbacks.onSessionExpired;
    this.onAccountMismatch = callbacks.onAccountMismatch ?? callbacks.onSessionExpired;
  }

  private setState(patch: Partial<SyncStateSnapshot>) {
    this.state = { ...this.state, ...patch };
    this.onStateChange(this.state);
  }

  resetForScopeChange(userId: string | null) {
    if (this.debounceTimer !== null) {
      window.clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
    }
    if (this.inflightController) {
      this.inflightController.abort();
      this.inflightController = null;
    }
    this.syncingPromise = null;
    const conflicts = userId ? readAccountConflicts(userId) : [];
    this.setState({
      status: "idle",
      lastSyncedAt: null,
      lastError: null,
      conflicts,
    });
  }

  scheduleDebouncedSync() {
    const scope = getActiveScope();
    if (scope === "guest") return;
    if (this.debounceTimer !== null) {
      window.clearTimeout(this.debounceTimer);
    }
    this.debounceTimer = window.setTimeout(() => {
      this.debounceTimer = null;
      void this.syncNow();
    }, SYNC_DEBOUNCE_MS);
  }

  private isSameSession(expectedUserId: string, expectedGen: number): boolean {
    return getActiveScope() === expectedUserId && getScopeGeneration() === expectedGen;
  }

  private appendConflicts(
    userId: string,
    incoming: readonly SyncConflict[],
    preserveOriginalRemote = false,
  ): SyncConflict[] {
    if (incoming.length === 0) return readAccountConflicts(userId);
    const existing = readAccountConflicts(userId);
    const map = new Map<string, SyncConflict>();
    for (const item of existing) map.set(`${item.kind}:${item.key}`, item);
    for (const item of incoming) {
      const k = `${item.kind}:${item.key}`;
      const prev = map.get(k);
      map.set(k, prev ? mergeConflictEntries(prev, item, preserveOriginalRemote) : item);
    }
    const next = [...map.values()];
    writeAccountConflicts(userId, next);
    return next;
  }

  private failLocalWrite(conflicts?: SyncConflict[]): false {
    this.setState({
      status: "error",
      lastError: copy.syncLocalWriteFailed,
      ...(conflicts ? { conflicts } : {}),
    });
    return false;
  }

  async syncNow(extraSnapshot?: LearningSnapshot): Promise<boolean> {
    const scope = getActiveScope();
    if (scope === "guest") return false;
    const userId = scope;
    const gen = getScopeGeneration();

    if (this.debounceTimer !== null) {
      window.clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
    }

    if (this.syncingPromise) {
      if (!extraSnapshot) return this.syncingPromise;
      await this.syncingPromise.catch(() => false);
      if (!this.isSameSession(userId, gen)) return false;
    }

    const run = this.executeSync(userId, gen, extraSnapshot);
    this.syncingPromise = run;
    try {
      return await run;
    } finally {
      if (this.syncingPromise === run) {
        this.syncingPromise = null;
      }
    }
  }

  private async executeSync(
    userId: string,
    gen: number,
    extraSnapshot?: LearningSnapshot,
  ): Promise<boolean> {
    if (!this.isSameSession(userId, gen)) return false;

    const controller = new AbortController();
    this.inflightController = controller;
    this.setState({ status: "syncing", lastError: null });

    try {
      const dirty = isAccountDirty(userId);
      const localRev = getAccountRevision(userId);
      const capturedSeq = getScopeWriteSeq(userId);
      let workingLocal = readScopeSnapshot(userId);
      let workingConflicts: SyncConflict[] = [];

      if (extraSnapshot) {
        const mergedExtra = mergeLearningSnapshots(workingLocal, extraSnapshot);
        workingLocal = mergedExtra.snapshot;
        workingConflicts.push(...mergedExtra.conflicts);
      }

      if (!dirty && !extraSnapshot) {
        const remote = await fetchCloudSnapshot(userId, controller.signal);
        if (!this.isSameSession(userId, gen)) return false;
        if (remote.userId && remote.userId !== userId) {
          this.onAccountMismatch();
          return false;
        }
        if (getScopeWriteSeq(userId) !== capturedSeq) {
          if (remote.revision > localRev || localRev === 0) {
            const latestLocal = readScopeSnapshot(userId);
            const merged = mergeLearningSnapshots(latestLocal, remote.snapshot);
            if (!writeScopeSnapshot(userId, merged.snapshot)) {
              return this.failLocalWrite();
            }
            const allConflicts = this.appendConflicts(userId, merged.conflicts);
            setAccountRevision(userId, remote.revision);
            setAccountDirty(userId, true);
            this.setState({ conflicts: allConflicts });
            this.onDataUpdated();
          }
          this.scheduleDebouncedSync();
          return false;
        }

        if (remote.revision > localRev || localRev === 0) {
          const merged = mergeLearningSnapshots(workingLocal, remote.snapshot);
          if (!writeScopeSnapshot(userId, merged.snapshot)) {
            return this.failLocalWrite();
          }
          const allConflicts = this.appendConflicts(userId, merged.conflicts);
          setAccountRevision(userId, remote.revision);
          this.setState({
            status: "synced",
            lastSyncedAt: new Date().toISOString(),
            lastError: null,
            conflicts: allConflicts,
          });
          this.onDataUpdated();
        } else {
          this.setState({
            status: "synced",
            lastSyncedAt: new Date().toISOString(),
            lastError: null,
          });
        }
        return true;
      }

      let baseRev = localRev;
      if (baseRev === 0) {
        const remote = await fetchCloudSnapshot(userId, controller.signal);
        if (!this.isSameSession(userId, gen)) return false;
        if (remote.userId && remote.userId !== userId) {
          this.onAccountMismatch();
          return false;
        }
        baseRev = remote.revision;
        if (remote.revision > 0) {
          const merged = mergeLearningSnapshots(workingLocal, remote.snapshot);
          workingLocal = merged.snapshot;
          workingConflicts.push(...merged.conflicts);
        }
      }

      let pushed;
      try {
        pushed = await pushCloudSnapshot(baseRev, workingLocal, userId, controller.signal);
      } catch (err) {
        if (!this.isSameSession(userId, gen)) return false;
        if (err instanceof ApiError && err.code === "SYNC_REVISION_CONFLICT" && err.conflictData) {
          const merged = mergeLearningSnapshots(workingLocal, err.conflictData.snapshot);
          workingLocal = merged.snapshot;
          workingConflicts.push(...merged.conflicts);
          pushed = await pushCloudSnapshot(err.conflictData.revision, workingLocal, userId, controller.signal);
        } else {
          throw err;
        }
      }

      if (!this.isSameSession(userId, gen)) return false;
      if (pushed.userId && pushed.userId !== userId) {
        this.onAccountMismatch();
        return false;
      }

      if (getScopeWriteSeq(userId) === capturedSeq) {
        if (!writeScopeSnapshot(userId, pushed.snapshot)) {
          return this.failLocalWrite();
        }
        const allConflicts = this.appendConflicts(userId, workingConflicts);
        setAccountRevision(userId, pushed.revision);
        setAccountDirty(userId, false);
        this.setState({
          status: "synced",
          lastSyncedAt: new Date().toISOString(),
          lastError: null,
          conflicts: allConflicts,
        });
        this.onDataUpdated();
      } else {
        // 请求飞在半路期间有新写入（含同浏览器其他标签页）：先把远端冲突记录与合并结果保存下来
        const latestLocal = readScopeSnapshot(userId);
        const remerged = mergeLearningSnapshots(latestLocal, pushed.snapshot);
        if (!writeScopeSnapshot(userId, remerged.snapshot)) {
          return this.failLocalWrite();
        }
        this.appendConflicts(userId, workingConflicts, false);
        const allConflicts = this.appendConflicts(userId, remerged.conflicts, true);
        setAccountRevision(userId, pushed.revision);
        setAccountDirty(userId, true);
        this.setState({
          status: "syncing",
          lastError: null,
          conflicts: allConflicts,
        });
        this.onDataUpdated();
        this.scheduleDebouncedSync();
      }
      return true;
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") {
        return false;
      }
      if (!this.isSameSession(userId, gen)) return false;
      if (error instanceof ApiError && error.code === "ACCOUNT_MISMATCH") {
        this.onAccountMismatch();
        return false;
      }
      if (error instanceof ApiError && error.status === 401) {
        this.onSessionExpired();
        return false;
      }
      if (error instanceof ApiError && error.status === 413) {
        this.setState({
          status: "error",
          lastError: copy.syncPayloadTooLarge,
        });
        return false;
      }
      const offline =
        (typeof navigator !== "undefined" && !navigator.onLine) ||
        (error instanceof ApiError && error.code === "NETWORK_ERROR");
      this.setState({
        status: offline ? "offline" : "error",
        lastError: error instanceof Error ? error.message : "同步失败，将稍后重试",
      });
      return false;
    } finally {
      if (this.inflightController === controller) {
        this.inflightController = null;
      }
    }
  }

  async importGuestSnapshot(
    providedSnapshot?: LearningSnapshot,
    providedCapturedRaw?: CapturedRawEntries,
  ): Promise<{ ok: boolean; clearedGuest: boolean }> {
    const scope = getActiveScope();
    if (scope === "guest") return { ok: false, clearedGuest: false };
    const guestSnapshot = providedSnapshot ?? readScopeSnapshot("guest");
    const capturedRaw = providedCapturedRaw ?? captureRawScopeEntries("guest");
    const ok = await this.syncNow(guestSnapshot);
    if (!ok || getActiveScope() !== scope) {
      return { ok: false, clearedGuest: false };
    }
    const clearedGuest = clearGuestLearningDataIfUnchanged(capturedRaw);
    return { ok: true, clearedGuest };
  }

  resolveConflict(conflictId: string, choice: "local" | "remote"): void {
    const scope = getActiveScope();
    if (scope === "guest") return;
    const conflicts = readAccountConflicts(scope);
    const target = conflicts.find((item) => item.id === conflictId);
    if (!target) return;

    const snapshot = readScopeSnapshot(scope);
    const nowIso = new Date().toISOString();
    if (target.kind === "dictation_section") {
      const chosen = choice === "local" ? target.localProgress : target.remoteProgress;
      snapshot.progress.sections[target.key] = chosen;
      snapshot.progress.lastSectionId = target.key;
      const prevMeta = snapshot.meta.sections[target.key];
      const targetEpoch = Math.max(snapshot.notebook.epochs[target.key] ?? 0, prevMeta?.epoch ?? 0);
      snapshot.meta.sections[target.key] = {
        updatedAt: nowIso,
        ...(prevMeta?.resetAt ? { resetAt: prevMeta.resetAt } : {}),
        ...(targetEpoch > 0 ? { epoch: targetEpoch } : {}),
      };
    } else {
      const chosen = choice === "local" ? target.localDraft : target.remoteDraft;
      snapshot.paperActivity.drafts[target.key] = { ...chosen, updatedAt: nowIso };
      delete snapshot.meta.clearedDrafts[target.key];
    }

    if (!writeScopeSnapshot(scope, snapshot)) {
      this.failLocalWrite();
      return;
    }
    const remaining = conflicts.filter((item) => item.id !== conflictId);
    writeAccountConflicts(scope, remaining);
    setAccountDirty(scope, true);
    this.setState({ conflicts: remaining });
    this.onDataUpdated();
    void this.syncNow();
  }
}
