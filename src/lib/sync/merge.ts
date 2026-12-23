import type { NotebookEntry, NotebookLinksStore, NotebookStore } from "../notebook";
import type { PaperActivityStore, PaperAttemptRecord, PaperDraftRecord } from "../papers/storage";
import type { BlankAttempt, SectionProgress } from "../storage";
import {
  emptyLearningPreferences,
  mergeLearningPreferences,
  mergeReservedPaperMeta,
} from "../preferences";
import { emptyShadowingStore, mergeShadowingStores } from "../shadowing";
import {
  emptyListeningTimeStore,
  hasListeningTimeData,
  mergeListeningTimeStores,
} from "../listeningTime";
import { emptyLearningSnapshot, type LearningSnapshot, type LearningSyncMeta, type SectionSyncMeta } from "./snapshot";

export type SyncConflict =
  | {
      id: string;
      kind: "dictation_section";
      key: string;
      detectedAt: string;
      localUpdatedAt: string;
      remoteUpdatedAt: string;
      localProgress: SectionProgress;
      remoteProgress: SectionProgress;
      localSummary: string;
      remoteSummary: string;
    }
  | {
      id: string;
      kind: "paper_draft";
      key: string;
      detectedAt: string;
      localUpdatedAt: string;
      remoteUpdatedAt: string;
      localDraft: PaperDraftRecord;
      remoteDraft: PaperDraftRecord;
      localSummary: string;
      remoteSummary: string;
    };

export interface MergeSnapshotsResult {
  snapshot: LearningSnapshot;
  conflicts: SyncConflict[];
}

function compareIso(a: string | undefined, b: string | undefined): number {
  const ta = a ? Date.parse(a) : Number.NaN;
  const tb = b ? Date.parse(b) : Number.NaN;
  const validA = !Number.isNaN(ta);
  const validB = !Number.isNaN(tb);
  if (!validA && !validB) return 0;
  if (!validA) return -1;
  if (!validB) return 1;
  if (ta === tb) return (a ?? "").localeCompare(b ?? "");
  return ta - tb;
}

function maxIso(a: string | undefined, b: string | undefined): string | undefined {
  if (!a) return b;
  if (!b) return a;
  return compareIso(a, b) >= 0 ? a : b;
}

function mergeIsoMap(a: Record<string, string>, b: Record<string, string>): Record<string, string> {
  const merged: Record<string, string> = { ...a };
  for (const [key, value] of Object.entries(b)) {
    const existing = merged[key];
    if (!existing || compareIso(value, existing) > 0) {
      merged[key] = value;
    }
  }
  return merged;
}

function attemptEquals(a: BlankAttempt, b: BlankAttempt): boolean {
  return (
    a.input === b.input &&
    a.result.correct === b.result.correct &&
    a.result.errorType === b.result.errorType
  );
}

function sectionSummary(progress: SectionProgress): string {
  const firstCount = Object.keys(progress.firstResults).length;
  const doneText = progress.completedAt ? "已完成" : `第 ${progress.currentIndex + 1} 句`;
  return `${doneText} · 已提交 ${firstCount} 空`;
}

function mergeSectionProgress(
  sectionKey: string,
  localSec: SectionProgress | undefined,
  remoteSec: SectionProgress | undefined,
  localMeta: SectionSyncMeta | undefined,
  remoteMeta: SectionSyncMeta | undefined,
  targetEpoch: number,
  nowIso: string,
): {
  progress?: SectionProgress;
  meta?: SectionSyncMeta;
  conflict?: SyncConflict;
} {
  const latestResetAt = maxIso(localMeta?.resetAt, remoteMeta?.resetAt);
  const localUpdatedAt = localMeta?.updatedAt ?? localSec?.completedAt ?? undefined;
  const remoteUpdatedAt = remoteMeta?.updatedAt ?? remoteSec?.completedAt ?? undefined;
  const localEpoch = localMeta?.epoch ?? 0;
  const remoteEpoch = remoteMeta?.epoch ?? 0;

  const localInvalidated = Boolean(
    localSec &&
      (localEpoch < targetEpoch ||
        (latestResetAt && (!localUpdatedAt || compareIso(latestResetAt, localUpdatedAt) > 0))),
  );
  const remoteInvalidated = Boolean(
    remoteSec &&
      (remoteEpoch < targetEpoch ||
        (latestResetAt && (!remoteUpdatedAt || compareIso(latestResetAt, remoteUpdatedAt) > 0))),
  );

  const validLocal = localInvalidated ? undefined : localSec;
  const validRemote = remoteInvalidated ? undefined : remoteSec;

  const mergedUpdatedAt = maxIso(
    validLocal ? localUpdatedAt : undefined,
    validRemote ? remoteUpdatedAt : undefined,
  );
  const nextMeta: SectionSyncMeta | undefined =
    mergedUpdatedAt || latestResetAt || targetEpoch > 0
      ? {
          updatedAt: mergedUpdatedAt ?? latestResetAt ?? nowIso,
          ...(latestResetAt ? { resetAt: latestResetAt } : {}),
          ...(targetEpoch > 0 ? { epoch: targetEpoch } : {}),
        }
      : undefined;

  if (!validLocal && !validRemote) {
    return { meta: nextMeta };
  }
  if (validLocal && !validRemote) {
    return { progress: validLocal, meta: nextMeta };
  }
  if (!validLocal && validRemote) {
    return { progress: validRemote, meta: nextMeta };
  }

  const left = validLocal!;
  const right = validRemote!;
  const preferLocal = compareIso(localUpdatedAt, remoteUpdatedAt) >= 0;
  const primary = preferLocal ? left : right;
  const secondary = preferLocal ? right : left;

  let hasConflict = false;
  for (const [blankId, leftAttempt] of Object.entries(left.firstResults)) {
    const rightAttempt = right.firstResults[blankId];
    if (rightAttempt && !attemptEquals(leftAttempt, rightAttempt)) {
      hasConflict = true;
      break;
    }
  }

  if (!hasConflict) {
    const inputKeys = new Set([...Object.keys(left.inputs), ...Object.keys(right.inputs)]);
    for (const blankId of inputKeys) {
      const leftInput = (left.inputs[blankId] ?? "").trim();
      const rightInput = (right.inputs[blankId] ?? "").trim();
      if (leftInput && rightInput && leftInput !== rightInput) {
        hasConflict = true;
        break;
      }
      const leftFirst = left.firstResults[blankId]?.input.trim() ?? "";
      const rightFirst = right.firstResults[blankId]?.input.trim() ?? "";
      if ((leftInput && rightFirst && leftInput !== rightFirst) || (rightInput && leftFirst && rightInput !== leftFirst)) {
        hasConflict = true;
        break;
      }
    }
  }

  const mergedFirstResults: Record<string, BlankAttempt> = {
    ...secondary.firstResults,
    ...primary.firstResults,
  };
  const mergedRetryResults: Record<string, BlankAttempt> = {
    ...secondary.retryResults,
    ...primary.retryResults,
  };
  const mergedInputs: Record<string, string> = {
    ...secondary.inputs,
    ...primary.inputs,
  };
  const mergedRevealed = [...new Set([...left.revealed, ...right.revealed])].sort((a, b) => a - b);
  const mergedCompletedAt = maxIso(left.completedAt ?? undefined, right.completedAt ?? undefined) ?? null;

  const conflict: SyncConflict | undefined = hasConflict
    ? {
        id: `dictation:${sectionKey}:${nowIso}`,
        kind: "dictation_section",
        key: sectionKey,
        detectedAt: nowIso,
        localUpdatedAt: localUpdatedAt ?? nowIso,
        remoteUpdatedAt: remoteUpdatedAt ?? nowIso,
        localProgress: left,
        remoteProgress: right,
        localSummary: sectionSummary(left),
        remoteSummary: sectionSummary(right),
      }
    : undefined;

  return {
    progress: {
      currentIndex: primary.currentIndex,
      inputs: mergedInputs,
      firstResults: mergedFirstResults,
      retryResults: mergedRetryResults,
      revealed: mergedRevealed,
      completedAt: mergedCompletedAt,
    },
    meta: nextMeta,
    conflict,
  };
}

function mergeNotebook(
  local: NotebookStore,
  remote: NotebookStore,
  removedIds: Record<string, string>,
): NotebookStore {
  const epochs: Record<string, number> = { ...local.epochs };
  for (const [key, value] of Object.entries(remote.epochs)) {
    epochs[key] = Math.max(epochs[key] ?? 0, value);
  }

  const byId = new Map<string, NotebookEntry>();
  for (const entry of [...local.entries, ...remote.entries]) {
    const removedAt = removedIds[entry.id];
    if (removedAt && compareIso(removedAt, entry.createdAt) >= 0) continue;
    const prev = byId.get(entry.id);
    if (!prev || compareIso(entry.createdAt, prev.createdAt) > 0) {
      byId.set(entry.id, entry);
    }
  }

  const entries = [...byId.values()].sort(
    (a, b) => compareIso(a.createdAt, b.createdAt) || a.id.localeCompare(b.id),
  );
  return { version: 1, epochs, entries };
}

export function linkDeletionKey(kind: "word" | "sentence" | "savedQuestion" | "redo", id: string): string {
  return `${kind}:${id}`;
}

function mergeByIdWithTombstones<T extends { id: string; createdAt: string }>(
  kind: "word" | "sentence" | "savedQuestion" | "redo",
  localItems: readonly T[],
  remoteItems: readonly T[],
  removedLinkKeys: Record<string, string>,
): T[] {
  const byId = new Map<string, T>();
  for (const item of [...localItems, ...remoteItems]) {
    const delKey = linkDeletionKey(kind, item.id);
    const removedAt = removedLinkKeys[delKey];
    if (removedAt && compareIso(removedAt, item.createdAt) >= 0) continue;
    const prev = byId.get(item.id);
    if (!prev || compareIso(item.createdAt, prev.createdAt) > 0) {
      byId.set(item.id, item);
    }
  }
  return [...byId.values()].sort(
    (a, b) => compareIso(a.createdAt, b.createdAt) || a.id.localeCompare(b.id),
  );
}

function mergeNotebookLinks(
  local: NotebookLinksStore,
  remote: NotebookLinksStore,
  meta: LearningSyncMeta,
): NotebookLinksStore {
  const words = mergeByIdWithTombstones("word", local.words, remote.words, meta.removedLinkKeys);
  const sentences = mergeByIdWithTombstones("sentence", local.sentences, remote.sentences, meta.removedLinkKeys);
  const savedQuestions = mergeByIdWithTombstones(
    "savedQuestion",
    local.savedQuestions,
    remote.savedQuestions,
    meta.removedLinkKeys,
  );
  const redos = mergeByIdWithTombstones("redo", local.redos, remote.redos, meta.removedLinkKeys);

  const attemptSet = new Set([...local.removedPaperAttempts, ...remote.removedPaperAttempts]);
  for (const [id, removedAt] of Object.entries(meta.removedAttemptTombstones)) {
    const restoredAt = meta.restoredAttemptTombstones[id];
    if (!restoredAt || compareIso(removedAt, restoredAt) >= 0) {
      attemptSet.add(id);
    }
  }
  for (const [id, restoredAt] of Object.entries(meta.restoredAttemptTombstones)) {
    const removedAt = meta.removedAttemptTombstones[id];
    if (!removedAt || compareIso(restoredAt, removedAt) > 0) {
      attemptSet.delete(id);
    }
  }

  return {
    version: 1,
    words,
    sentences,
    savedQuestions,
    removedPaperAttempts: [...attemptSet].sort(),
    redos,
  };
}

function draftSummary(draft: PaperDraftRecord): string {
  return `已填 ${draft.filled}/${draft.total} 题`;
}

function mergePaperActivity(
  local: PaperActivityStore,
  remote: PaperActivityStore,
  clearedDrafts: Record<string, string>,
  nowIso: string,
): { activity: PaperActivityStore; conflicts: SyncConflict[] } {
  const attemptById = new Map<string, PaperAttemptRecord>();
  for (const attempt of [...local.attempts, ...remote.attempts]) {
    const existing = attemptById.get(attempt.id);
    if (!existing) {
      attemptById.set(attempt.id, attempt);
    } else if (attempt.stamped && (!existing.stamped ||
      (attempt.stampedAt && (!existing.stampedAt || compareIso(attempt.stampedAt, existing.stampedAt) < 0)))) {
      attemptById.set(attempt.id, { ...existing, stamped: true, stampedAt: attempt.stampedAt });
    }
  }
  const attempts = [...attemptById.values()].sort(
    (a, b) => compareIso(a.submittedAt, b.submittedAt) || a.id.localeCompare(b.id),
  );

  const latestAttemptByGroup = new Map<string, string>();
  for (const attempt of attempts) {
    const prev = latestAttemptByGroup.get(attempt.groupId);
    if (!prev || compareIso(attempt.submittedAt, prev) > 0) {
      latestAttemptByGroup.set(attempt.groupId, attempt.submittedAt);
    }
  }

  const groupIds = new Set([...Object.keys(local.drafts), ...Object.keys(remote.drafts)]);
  const drafts: Record<string, PaperDraftRecord> = {};
  const conflicts: SyncConflict[] = [];

  for (const groupId of groupIds) {
    const clearTime = maxIso(clearedDrafts[groupId], latestAttemptByGroup.get(groupId));
    const localDraft = local.drafts[groupId];
    const remoteDraft = remote.drafts[groupId];

    const validLocal =
      localDraft && (!clearTime || compareIso(localDraft.updatedAt, clearTime) > 0) ? localDraft : undefined;
    const validRemote =
      remoteDraft && (!clearTime || compareIso(remoteDraft.updatedAt, clearTime) > 0) ? remoteDraft : undefined;

    if (!validLocal && !validRemote) continue;
    if (validLocal && !validRemote) {
      drafts[groupId] = validLocal;
      continue;
    }
    if (!validLocal && validRemote) {
      drafts[groupId] = validRemote;
      continue;
    }

    const left = validLocal!;
    const right = validRemote!;
    const preferLocal = compareIso(left.updatedAt, right.updatedAt) >= 0;
    const primary = preferLocal ? left : right;

    let hasAnswerConflict = false;
    const questionKeys = new Set([...Object.keys(left.answers), ...Object.keys(right.answers)]);
    for (const qKey of questionKeys) {
      const a = (left.answers[qKey] ?? "").trim();
      const b = (right.answers[qKey] ?? "").trim();
      if (a && b && a !== b) {
        hasAnswerConflict = true;
        break;
      }
    }

    if (hasAnswerConflict) {
      drafts[groupId] = primary;
      conflicts.push({
        id: `paper:${groupId}:${nowIso}`,
        kind: "paper_draft",
        key: groupId,
        detectedAt: nowIso,
        localUpdatedAt: left.updatedAt,
        remoteUpdatedAt: right.updatedAt,
        localDraft: left,
        remoteDraft: right,
        localSummary: draftSummary(left),
        remoteSummary: draftSummary(right),
      });
    } else {
      const mergedAnswers: Record<string, string> = { ...right.answers, ...left.answers };
      if (!preferLocal) {
        Object.assign(mergedAnswers, right.answers);
      }
      const filled = Object.values(mergedAnswers).filter((v) => v.trim().length > 0).length;
      drafts[groupId] = {
        groupId,
        answers: mergedAnswers,
        audioTime: Math.max(left.audioTime, right.audioTime),
        filled,
        total: Math.max(left.total, right.total),
        updatedAt: maxIso(left.updatedAt, right.updatedAt) ?? nowIso,
      };
    }
  }

  return { activity: { version: 1, drafts, attempts }, conflicts };
}

export function mergeLearningSnapshots(
  local: LearningSnapshot,
  remote: LearningSnapshot,
  nowIso: string = new Date().toISOString(),
): MergeSnapshotsResult {
  const mergedReservedPapers = mergeReservedPaperMeta(
    local.meta.reservedPapers ?? {},
    remote.meta.reservedPapers ?? {},
  );
  const mergedMeta: LearningSyncMeta = {
    sections: {},
    removedNotebookIds: mergeIsoMap(local.meta.removedNotebookIds, remote.meta.removedNotebookIds),
    removedLinkKeys: mergeIsoMap(local.meta.removedLinkKeys, remote.meta.removedLinkKeys),
    removedAttemptTombstones: mergeIsoMap(local.meta.removedAttemptTombstones, remote.meta.removedAttemptTombstones),
    restoredAttemptTombstones: mergeIsoMap(local.meta.restoredAttemptTombstones, remote.meta.restoredAttemptTombstones),
    clearedDrafts: mergeIsoMap(local.meta.clearedDrafts, remote.meta.clearedDrafts),
    ...(Object.keys(mergedReservedPapers).length > 0 ? { reservedPapers: mergedReservedPapers } : {}),
  };

  const notebook = mergeNotebook(local.notebook, remote.notebook, mergedMeta.removedNotebookIds);
  const notebookLinks = mergeNotebookLinks(local.notebookLinks, remote.notebookLinks, mergedMeta);
  const paperMerged = mergePaperActivity(local.paperActivity, remote.paperActivity, mergedMeta.clearedDrafts, nowIso);

  const sectionKeys = new Set([
    ...Object.keys(local.progress.sections),
    ...Object.keys(remote.progress.sections),
    ...Object.keys(local.meta.sections),
    ...Object.keys(remote.meta.sections),
  ]);

  const sections: Record<string, SectionProgress> = {};
  const conflicts: SyncConflict[] = [];
  let newestSectionKey: string | null = null;
  let newestSectionTime: string | undefined;

  for (const key of sectionKeys) {
    const targetEpoch = Math.max(
      notebook.epochs[key] ?? 0,
      local.meta.sections[key]?.epoch ?? 0,
      remote.meta.sections[key]?.epoch ?? 0,
    );
    const merged = mergeSectionProgress(
      key,
      local.progress.sections[key],
      remote.progress.sections[key],
      local.meta.sections[key],
      remote.meta.sections[key],
      targetEpoch,
      nowIso,
    );
    if (merged.meta) {
      mergedMeta.sections[key] = merged.meta;
    }
    if (merged.progress) {
      sections[key] = merged.progress;
      const t = merged.meta?.updatedAt;
      if (!newestSectionKey || (t && compareIso(t, newestSectionTime) > 0)) {
        newestSectionKey = key;
        newestSectionTime = t;
      }
    }
    if (merged.conflict) {
      conflicts.push(merged.conflict);
    }
  }

  const localLast = local.progress.lastSectionId;
  const remoteLast = remote.progress.lastSectionId;
  const localLastTime = localLast ? mergedMeta.sections[localLast]?.updatedAt : undefined;
  const remoteLastTime = remoteLast ? mergedMeta.sections[remoteLast]?.updatedAt : undefined;

  let lastSectionId: string | null = null;
  if (localLast && remoteLast) {
    const pickLocal = compareIso(localLastTime, remoteLastTime) >= 0;
    const candidate = pickLocal ? localLast : remoteLast;
    const fallback = pickLocal ? remoteLast : localLast;
    lastSectionId = candidate in sections ? candidate : fallback in sections ? fallback : newestSectionKey;
  } else {
    const candidate = localLast ?? remoteLast;
    lastSectionId = candidate && candidate in sections ? candidate : newestSectionKey;
  }

  conflicts.push(...paperMerged.conflicts);

  const mergedShadowing =
    local.shadowing || remote.shadowing
      ? mergeShadowingStores(
          local.shadowing ?? emptyShadowingStore(),
          remote.shadowing ?? emptyShadowingStore(),
        )
      : undefined;
  const hasShadowing = mergedShadowing && Object.keys(mergedShadowing.sections).length > 0;

  const mergedListeningTime =
    local.listeningTime || remote.listeningTime
      ? mergeListeningTimeStores(
          local.listeningTime ?? emptyListeningTimeStore(),
          remote.listeningTime ?? emptyListeningTimeStore(),
        )
      : undefined;
  const hasListeningTime = hasListeningTimeData(mergedListeningTime);

  const mergedPreferences = mergeLearningPreferences(
    local.preferences ?? emptyLearningPreferences(),
    remote.preferences ?? emptyLearningPreferences(),
    mergedReservedPapers,
  );

  const base = emptyLearningSnapshot();
  return {
    snapshot: {
      ...base,
      progress: { lastSectionId, sections },
      notebook,
      notebookLinks,
      paperActivity: paperMerged.activity,
      ...(hasShadowing ? { shadowing: mergedShadowing } : {}),
      ...(hasListeningTime ? { listeningTime: mergedListeningTime } : {}),
      preferences: mergedPreferences,
      meta: mergedMeta,
    },
    conflicts,
  };
}
