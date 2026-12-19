import { useCallback, useEffect, useMemo, useState } from "react";
import { useOptionalAuthSync } from "../../components/AuthSyncProvider";
import { loadSection } from "../../content/loader";
import type { Section } from "../../content/types";
import {
  loadNotebook,
  loadNotebookLinks,
  recordNotebookRedo,
  removeEntry,
  removeNotebookRedo,
  removePaperAttemptRecord,
  removePaperSentenceLink,
  removePaperWordLink,
  removeSavedPaperQuestion,
  restoreEntry,
  restoreLinkAction,
  saveNotebook,
  saveNotebookLinks,
  type NotebookEntry,
  type NotebookLinksStore,
  type NotebookRedoRecord,
  type NotebookSourceData,
  type NotebookStore,
  type RemoveAction,
  type UndoableLinkAction,
} from "../../lib/notebook";
import { loadPaperGroupDetail, type PaperGroupDetail } from "../../lib/papers/content";
import { readPaperActivityStore, type PaperActivityStore } from "../../lib/papers/storage";
import { getLearningStorage } from "../../lib/sync/scopedStorage";

export type PendingUndo =
  | { storage: "notebook"; entry: NotebookEntry }
  | { storage: "links"; action: UndoableLinkAction };

export function useNotebookData() {
  const dataVersion = useOptionalAuthSync()?.dataVersion ?? 0;
  const [notebook, setNotebook] = useState<NotebookStore>(() => loadNotebook(getLearningStorage()));
  const [links, setLinks] = useState<NotebookLinksStore>(() => loadNotebookLinks(getLearningStorage()));
  const [activity, setActivity] = useState<PaperActivityStore>(() => readPaperActivityStore(getLearningStorage()));
  const [sections, setSections] = useState<ReadonlyMap<string, Section>>(new Map());
  const [papers, setPapers] = useState<ReadonlyMap<string, PaperGroupDetail>>(new Map());
  const [loading, setLoading] = useState(true);

  const sectionKeys = useMemo(() => {
    const keys = new Set<string>();
    for (const entry of notebook.entries) keys.add(`${entry.bookId}:${entry.sectionId}`);
    for (const link of links.words) keys.add(`${link.bookId}:t${link.test}s${link.part}`);
    for (const link of links.sentences) keys.add(`${link.bookId}:t${link.test}s${link.part}`);
    return [...keys].sort().join("|");
  }, [notebook.entries, links.words, links.sentences]);

  const paperKeys = useMemo(() => {
    const keys = new Set<string>();
    for (const link of links.words) keys.add(link.groupId);
    for (const link of links.sentences) keys.add(link.groupId);
    for (const saved of links.savedQuestions) keys.add(saved.groupId);
    for (const attempt of activity.attempts) keys.add(attempt.groupId);
    return [...keys].sort().join("|");
  }, [links.words, links.sentences, links.savedQuestions, activity.attempts]);

  useEffect(() => {
    let cancelled = false;
    const secList = sectionKeys ? sectionKeys.split("|") : [];
    const paperList = paperKeys ? paperKeys.split("|") : [];
    if (secList.length === 0 && paperList.length === 0) {
      setSections(new Map());
      setPapers(new Map());
      setLoading(false);
      return;
    }
    setLoading(true);
    Promise.all([
      Promise.all(
        secList.map(async (pair) => {
          const [bookId, sectionId] = pair.split(":");
          if (!bookId || !sectionId) return null;
          try {
            return [pair, await loadSection(bookId, sectionId)] as const;
          } catch {
            return null;
          }
        }),
      ),
      Promise.all(
        paperList.map(async (groupId) => {
          try {
            return [groupId, await loadPaperGroupDetail(groupId)] as const;
          } catch {
            return null;
          }
        }),
      ),
    ]).then(([loadedSections, loadedPapers]) => {
      if (cancelled) return;
      const nextSections = new Map<string, Section>();
      for (const item of loadedSections) {
        if (item) nextSections.set(item[0], item[1]);
      }
      const nextPapers = new Map<string, PaperGroupDetail>();
      for (const item of loadedPapers) {
        if (item) nextPapers.set(item[0], item[1]);
      }
      setSections(nextSections);
      setPapers(nextPapers);
      setLoading(false);
    });
    return () => {
      cancelled = true;
    };
  }, [sectionKeys, paperKeys]);

  const refresh = useCallback(() => {
    const storage = getLearningStorage();
    setNotebook(loadNotebook(storage));
    setLinks(loadNotebookLinks(storage));
    setActivity(readPaperActivityStore(storage));
  }, []);

  useEffect(() => {
    refresh();
  }, [dataVersion, refresh]);

  const sources = useMemo<NotebookSourceData>(() => ({ sections, papers }), [sections, papers]);

  const applyRemove = useCallback((action: RemoveAction): { ok: boolean; undo: PendingUndo | null } => {
    const storage = getLearningStorage();
    if (action.kind === "intensiveEntry") {
      const result = removeEntry(loadNotebook(storage), action.entryId);
      if (!result.removed) return { ok: true, undo: null };
      if (!saveNotebook(result.store, storage)) return { ok: false, undo: null };
      setNotebook(result.store);
      return { ok: true, undo: { storage: "notebook", entry: result.removed } };
    }
    const current = loadNotebookLinks(storage);
    const res =
      action.kind === "paperWord"
        ? removePaperWordLink(current, action.linkId)
        : action.kind === "paperSentence"
          ? removePaperSentenceLink(current, action.linkId)
          : action.kind === "savedQuestion"
            ? removeSavedPaperQuestion(current, action.questionKey)
            : action.kind === "paperAttempt"
              ? removePaperAttemptRecord(current, action.tombstoneId)
              : removeNotebookRedo(current, action.redoId);
    if (!res.undo) return { ok: true, undo: null };
    if (!saveNotebookLinks(res.store, storage)) return { ok: false, undo: null };
    setLinks(res.store);
    return { ok: true, undo: { storage: "links", action: res.undo } };
  }, []);

  const applyUndo = useCallback((pending: PendingUndo): boolean => {
    const storage = getLearningStorage();
    if (pending.storage === "notebook") {
      const next = restoreEntry(loadNotebook(storage), pending.entry);
      if (!saveNotebook(next, storage)) return false;
      setNotebook(next);
      return true;
    }
    const next = restoreLinkAction(loadNotebookLinks(storage), pending.action);
    if (!saveNotebookLinks(next, storage)) return false;
    setLinks(next);
    return true;
  }, []);

  const saveRedo = useCallback((redo: NotebookRedoRecord): boolean => {
    const storage = getLearningStorage();
    const next = recordNotebookRedo(loadNotebookLinks(storage), redo);
    if (!saveNotebookLinks(next, storage)) return false;
    setLinks(next);
    return true;
  }, []);

  return { notebook, links, activity, sources, loading, refresh, applyRemove, applyUndo, saveRedo };
}
