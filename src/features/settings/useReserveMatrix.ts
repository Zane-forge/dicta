import { useEffect, useMemo, useState } from "react";
import { useOptionalAuthSync } from "../../components/AuthSyncProvider";
import { SHADOWING_STORAGE_KEY } from "../../config";
import { loadBookIndex, loadBooksCatalog } from "../../content/loader";
import type { BookCatalogEntry, ContentIndex } from "../../content/types";
import type { ExamId } from "../../lib/exam";
import { readPaperActivityStore } from "../../lib/papers/storage";
import {
  buildPaperSetRowsFromCatalog,
  getHeardPaperSetIds,
  getUnheardPaperSetCount,
  type PaperSetBookRow,
} from "../../lib/preferences";
import { parseShadowingStore } from "../../lib/shadowing";
import { loadProgress } from "../../lib/storage";
import { getLearningStorage } from "../../lib/sync/scopedStorage";

interface LoadedEntry {
  entry: BookCatalogEntry;
  index: ContentIndex;
}

export interface ReserveMatrixState {
  status: "loading" | "ready" | "error";
  rows: PaperSetBookRow[];
  heardSetIds: Set<string>;
  unheardCount: number;
}

export function useReserveMatrix(exam: ExamId, active: boolean): ReserveMatrixState {
  const auth = useOptionalAuthSync();
  const dataVersion = auth?.dataVersion ?? 0;
  const scopeKey = auth?.scopeKey ?? "guest";
  const [books, setBooks] = useState<LoadedEntry[] | null>(null);
  const [error, setError] = useState(false);

  useEffect(() => {
    if (!active || books !== null) return;
    let cancelled = false;
    setError(false);
    loadBooksCatalog()
      .then(async (catalog) => {
        const loaded: LoadedEntry[] = [];
        for (const entry of catalog.books) {
          loaded.push({ entry, index: await loadBookIndex(entry) });
        }
        if (!cancelled) setBooks(loaded);
      })
      .catch(() => {
        if (!cancelled) setError(true);
      });
    return () => {
      cancelled = true;
    };
  }, [active, books]);

  return useMemo<ReserveMatrixState>(() => {
    if (error) {
      return { status: "error", rows: [], heardSetIds: new Set(), unheardCount: 0 };
    }
    if (!books) {
      return { status: "loading", rows: [], heardSetIds: new Set(), unheardCount: 0 };
    }
    void dataVersion;
    void scopeKey;

    const rows = buildPaperSetRowsFromCatalog(exam, books);
    const allSets = rows.flatMap((row) => row.sets);
    const storage = getLearningStorage();
    const progress = loadProgress(storage).store;
    const paperActivity = readPaperActivityStore(storage);
    let shadowing;
    try {
      const rawShadow = storage.getItem(SHADOWING_STORAGE_KEY);
      if (rawShadow) {
        shadowing = parseShadowingStore(JSON.parse(rawShadow) as unknown) ?? undefined;
      }
    } catch {
      shadowing = undefined;
    }

    const heardSetIds = getHeardPaperSetIds(exam, progress, paperActivity, { shadowing });
    const unheardCount = getUnheardPaperSetCount(exam, allSets, progress, paperActivity, { shadowing });
    return { status: "ready", rows, heardSetIds, unheardCount };
  }, [books, error, exam, dataVersion, scopeKey]);
}
