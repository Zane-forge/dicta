import { useCallback, useState } from "react";
import type { Section } from "../../content/types";
import {
  epochOf,
  hasEntry,
  loadNotebook,
  putSavedWord,
  putSentence,
  recordWrongs,
  saveNotebook,
  sentenceEntryId,
  savedWordId,
  undoSubmission,
  type NotebookStore,
} from "../../lib/notebook";
import { getLearningStorage } from "../../lib/sync/scopedStorage";
import type { PracticeMode, SessionState } from "../practice/session";
import type { PracticeView } from "../practice/view";
import { captureWrongDrafts } from "./capture";

export function usePracticeNotebook(bookId: string, section: Section, view: PracticeView, mode: PracticeMode) {
  const [store, setStore] = useState<NotebookStore>(() => loadNotebook(getLearningStorage()));
  const [hint, setHint] = useState<{
    sentenceIndex: number;
    submissionId: string;
    count: number;
    token: number;
  } | null>(null);
  const [failure, setFailure] = useState<number | null>(null);
  const [picked, setPicked] = useState<{ sentenceIndex: number; ids: string[] }>({ sentenceIndex: -1, ids: [] });
  const sentenceIndex = view.sentence?.index ?? -1;

  const write = useCallback(
    (recipe: (current: NotebookStore) => NotebookStore): boolean => {
      try {
        const storage = getLearningStorage();
        const current = loadNotebook(storage);
        const next = recipe(current);
        if (next === current) {
          setStore(current);
          return true;
        }
        if (!saveNotebook(next, storage)) {
          setFailure(sentenceIndex);
          return false;
        }
        setStore(next);
        setFailure(null);
        return true;
      } catch {
        setFailure(sentenceIndex);
        return false;
      }
    },
    [sentenceIndex],
  );

  const capture = useCallback(
    (before: SessionState, after: SessionState) => {
      try {
        const storage = getLearningStorage();
        const current = loadNotebook(storage);
        const drafts = captureWrongDrafts({
          before,
          after,
          section,
          mode,
          bookId,
          store: current,
          now: new Date().toISOString(),
        });
        if (drafts.length === 0) return;
        const recorded = recordWrongs(current, drafts);
        if (recorded.added.length === 0) return;
        if (!saveNotebook(recorded.store, storage)) {
          setFailure(before.progress.currentIndex);
          return;
        }
        setStore(recorded.store);
        setFailure(null);
        const submissionId = drafts[0]?.submissionId;
        if (!submissionId) return;
        setHint({
          sentenceIndex: before.progress.currentIndex,
          submissionId,
          count: recorded.added.length,
          token: Date.now(),
        });
      } catch {
        setFailure(before.progress.currentIndex);
      }
    },
    [bookId, mode, section],
  );

  const undoHint = useCallback(() => {
    if (!hint) return;
    const ok = write((current) => undoSubmission(current, hint.submissionId));
    if (ok) setHint(null);
  }, [hint, write]);

  const toggleSentence = useCallback(() => {
    if (!view.sentence) return false;
    const index = view.sentence.index;
    const turnOn = !hasEntry(loadNotebook(getLearningStorage()), sentenceEntryId(bookId, section.id, index));
    return write((current) =>
      putSentence(
        current,
        {
          bookId,
          sectionId: section.id,
          sentenceIndex: index,
          epoch: epochOf(current, bookId, section.id),
          createdAt: new Date().toISOString(),
        },
        turnOn,
      ),
    );
  }, [bookId, section.id, view.sentence, write]);

  const targets = mode === "blind" ? [] : view.blanks.filter((item) => item.attempt?.result.correct === true);
  const activePicked = picked.sentenceIndex === sentenceIndex ? picked.ids : [];
  const chosen = targets.length > 1 ? targets.filter((item) => activePicked.includes(item.blank.id)) : targets;
  const allChosenSaved =
    chosen.length > 0 && chosen.every((item) => hasEntry(store, savedWordId(bookId, section.id, item.blank.id)));

  function togglePick(blankId: string) {
    setPicked((current) => {
      const ids = current.sentenceIndex === sentenceIndex ? current.ids : [];
      const next = ids.includes(blankId) ? ids.filter((id) => id !== blankId) : [...ids, blankId];
      return { sentenceIndex, ids: next };
    });
  }

  function commitFavorite(): boolean {
    if (chosen.length === 0) return false;
    const turnOn = !allChosenSaved;
    const createdAt = new Date().toISOString();
    return write((current) => {
      let next = current;
      for (const item of chosen) {
        next = putSavedWord(
          next,
          {
            bookId,
            sectionId: section.id,
            sentenceIndex,
            blankId: item.blank.id,
            answer: item.blank.answer,
            input: item.attempt?.input ?? item.value,
            epoch: epochOf(next, bookId, section.id),
            createdAt,
          },
          turnOn,
        );
      }
      return next;
    });
  }

  const sentenceSaved = view.sentence ? hasEntry(store, sentenceEntryId(bookId, section.id, view.sentence.index)) : false;

  return {
    sentenceSaved,
    toggleSentence,
    capture,
    hint: hint && hint.sentenceIndex === sentenceIndex ? hint : null,
    failure: failure === sentenceIndex,
    undoHint,
    favorite:
      targets.length === 0
        ? null
        : {
            multi: targets.length > 1,
            picked: new Set(activePicked),
            togglePick,
            saved: allChosenSaved,
            disabled: targets.length > 1 && chosen.length === 0,
            resetKey: `${sentenceIndex}:${activePicked.join(",")}`,
            commit: commitFavorite,
          },
  };
}
