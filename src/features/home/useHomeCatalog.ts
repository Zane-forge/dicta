import { useEffect, useMemo, useState } from "react";
import { useOptionalAuthSync } from "../../components/AuthSyncProvider";
import { loadBookIndex, loadBooksCatalog } from "../../content/loader";
import { examOfBookId, type ExamId } from "../../lib/exam";
import { emptyProgress, loadProgress, type LoadProgressResult } from "../../lib/storage";
import { getLearningStorage } from "../../lib/sync/scopedStorage";
import { buildCatalog, type HomeCatalog, type LoadedBook } from "./sectionState";

export type HomeCatalogState =
  | { status: "loading" }
  | { status: "error" }
  | { status: "ready"; catalog: HomeCatalog };

type RawState =
  | { status: "loading" }
  | { status: "error" }
  | { status: "ready"; books: readonly LoadedBook[]; progress: LoadProgressResult };

function readProgress(): LoadProgressResult {
  try {
    return loadProgress(getLearningStorage());
  } catch {
    return { store: emptyProgress(), discardedSectionIds: [], reset: true };
  }
}

export function useHomeCatalog(exam: ExamId = "ielts"): HomeCatalogState {
  const auth = useOptionalAuthSync();
  const dataVersion = auth?.dataVersion ?? 0;
  const [raw, setRaw] = useState<RawState>({ status: "loading" });

  useEffect(() => {
    let cancelled = false;
    loadBooksCatalog()
      .then(async (catalog) => {
        const books: LoadedBook[] = [];
        for (const entry of catalog.books) {
          books.push({ entry, index: await loadBookIndex(entry) });
        }
        if (cancelled) return;
        setRaw({ status: "ready", books, progress: readProgress() });
      })
      .catch(() => {
        if (!cancelled) setRaw({ status: "error" });
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    setRaw((current) => {
      if (current.status !== "ready") return current;
      return { ...current, progress: readProgress() };
    });
  }, [dataVersion]);

  return useMemo<HomeCatalogState>(() => {
    if (raw.status !== "ready") return raw;
    const scoped = raw.books.filter((book) => examOfBookId(book.entry.id, book.entry.exam) === exam);
    return { status: "ready", catalog: buildCatalog(scoped, raw.progress) };
  }, [raw, exam]);
}
