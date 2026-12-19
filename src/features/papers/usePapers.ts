import { useEffect, useMemo, useState } from "react";
import { useOptionalAuthSync } from "../../components/AuthSyncProvider";
import { examOfBookId, type ExamId } from "../../lib/exam";
import { continuePoint, correctPaperBrowse, testsIn, withBookDefault } from "../../lib/papers/browse";
import { loadPaperBundle } from "../../lib/papers/load";
import { paperBrowseEqual, readPaperBrowse, writePaperBrowse } from "../../lib/papers/preference";
import { buildPaperScreen, type PaperScreen } from "../../lib/papers/screen";
import type {
  PaperActivity,
  PaperBrowseMode,
  PaperBrowsePreference,
  PaperDataSource,
  QuestionGroup,
  QuestionKind,
} from "../../lib/papers/types";

type LoadState =
  | { status: "loading" }
  | { status: "error" }
  | { status: "ready"; groups: readonly QuestionGroup[]; activity: PaperActivity };

function applyPreference(
  preference: PaperBrowsePreference,
  groups: readonly QuestionGroup[],
  activity: PaperActivity,
): PaperBrowsePreference {
  const corrected = correctPaperBrowse(preference, groups);
  if (corrected.mode !== "book") return corrected;
  return withBookDefault(corrected, groups, continuePoint(groups, activity));
}

export function usePapers(
  source: PaperDataSource,
  exam: ExamId = "ielts",
): {
  status: LoadState["status"];
  retry: () => void;
  preference: PaperBrowsePreference;
  screen: PaperScreen | null;
  locate: (groupId: string) => QuestionGroup | null;
  setMode: (mode: PaperBrowseMode) => void;
  setKind: (kind: QuestionKind) => void;
  setPart: (part: number | "all") => void;
  setBook: (bookId: string) => void;
  setTest: (test: number) => void;
  setBookPage: (page: number) => void;
} {
  const dataVersion = useOptionalAuthSync()?.dataVersion ?? 0;
  const [preference, setPreference] = useState(() => readPaperBrowse(undefined, exam));
  const [load, setLoad] = useState<LoadState>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    setPreference(readPaperBrowse(undefined, exam));
  }, [exam]);

  useEffect(() => {
    let live = true;
    setLoad({ status: "loading" });
    void loadPaperBundle(source).then((result) => {
      if (!live) return;
      setLoad(result.ok ? { status: "ready", groups: result.groups, activity: result.activity } : { status: "error" });
    });
    return () => {
      live = false;
    };
  }, [source, attempt, dataVersion]);

  const scopedGroups = useMemo(() => {
    if (load.status !== "ready") return [];
    return load.groups.filter((group) => examOfBookId(group.bookId, group.exam) === exam);
  }, [load, exam]);

  useEffect(() => {
    if (load.status !== "ready") return;
    setPreference((current) => {
      const next = applyPreference(current, scopedGroups, load.activity);
      if (paperBrowseEqual(next, current)) return current;
      writePaperBrowse(next, undefined, exam);
      return next;
    });
  }, [load, scopedGroups, exam]);

  const screen = useMemo(() => {
    if (load.status !== "ready") return null;
    return buildPaperScreen(scopedGroups, load.activity, preference, { now: new Date(), exam });
  }, [load, scopedGroups, preference, exam]);

  function commit(next: PaperBrowsePreference) {
    const corrected = load.status === "ready" ? applyPreference(next, scopedGroups, load.activity) : next;
    setPreference(corrected);
    writePaperBrowse(corrected, undefined, exam);
  }

  return {
    status: load.status,
    retry: () => setAttempt((value) => value + 1),
    preference,
    screen,
    locate: (groupId) => scopedGroups.find((group) => group.id === groupId) ?? null,
    setMode: (mode) => commit({ ...preference, mode }),
    setKind: (kind) => commit({ ...preference, type: { ...preference.type, kind } }),
    setPart: (part) => commit({ ...preference, type: { ...preference.type, part } }),
    setBook: (bookId) => {
      const tests = load.status === "ready" ? testsIn(scopedGroups, bookId) : [];
      commit({ ...preference, book: { bookId, test: tests[0] ?? null, page: 1 } });
    },
    setTest: (test) => {
      const tests = load.status === "ready" && preference.book.bookId ? testsIn(scopedGroups, preference.book.bookId) : [];
      commit({
        ...preference,
        book: { ...preference.book, test, page: Math.max(1, tests.indexOf(test) + 1) },
      });
    },
    setBookPage: (page) => {
      if (load.status !== "ready" || !preference.book.bookId) return;
      const test = testsIn(scopedGroups, preference.book.bookId)[page - 1];
      if (test === undefined) return;
      commit({ ...preference, book: { bookId: preference.book.bookId, test, page } });
    },
  };
}
