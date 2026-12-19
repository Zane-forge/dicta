import { useEffect, useMemo, useState } from "react";
import { useOptionalAuthSync } from "../../components/AuthSyncProvider";
import { requestDailyCheckIn } from "../../lib/auth/api";
import type { DailyCheckInResponse } from "../../lib/auth/types";
import type { ExamId } from "../../lib/exam";
import { loadNotebook, loadNotebookLinks } from "../../lib/notebook";
import { loadPaperCatalog } from "../../lib/papers/content";
import { readPaperActivityStore } from "../../lib/papers/storage";
import type { QuestionGroup } from "../../lib/papers/types";
import { computeStats, type StatsRange, type StatsSnapshot } from "../../lib/stats";
import { loadProgress } from "../../lib/storage/progress";
import { getLearningStorage } from "../../lib/sync/scopedStorage";

export interface UseStatsDataResult {
  snapshot: StatsSnapshot;
  loading: boolean;
  catalogError: boolean;
}

export function useStatsData(exam: ExamId, range: StatsRange): UseStatsDataResult {
  const auth = useOptionalAuthSync();
  const dataVersion = auth?.dataVersion ?? 0;
  const userId = auth?.user?.id ?? null;

  const [catalog, setCatalog] = useState<readonly QuestionGroup[]>([]);
  const [catalogLoaded, setCatalogLoaded] = useState(false);
  const [catalogError, setCatalogError] = useState(false);
  const [cloudCheckIn, setCloudCheckIn] = useState<DailyCheckInResponse | null>(null);

  useEffect(() => {
    let cancelled = false;
    loadPaperCatalog()
      .then((groups) => {
        if (cancelled) return;
        setCatalog(groups);
        setCatalogError(false);
        setCatalogLoaded(true);
      })
      .catch(() => {
        if (cancelled) return;
        setCatalog([]);
        setCatalogError(true);
        setCatalogLoaded(true);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!userId) {
      setCloudCheckIn(null);
      return;
    }
    const controller = new AbortController();
    requestDailyCheckIn("GET", userId, controller.signal)
      .then((res) => {
        if (!controller.signal.aborted) setCloudCheckIn(res);
      })
      .catch(() => {
        if (!controller.signal.aborted) setCloudCheckIn(null);
      });
    return () => {
      controller.abort();
    };
  }, [userId, dataVersion]);

  const localStores = useMemo(() => {
    const storage = getLearningStorage();
    return {
      progress: loadProgress(storage).store,
      paperActivity: readPaperActivityStore(storage),
      notebook: loadNotebook(storage),
      links: loadNotebookLinks(storage),
    };
    // Re-read local stores whenever auth sync bumps dataVersion or account switches.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dataVersion, userId]);

  const snapshot = useMemo(
    () =>
      computeStats({
        exam,
        range,
        catalog,
        progress: localStores.progress,
        paperActivity: localStores.paperActivity,
        notebook: localStores.notebook,
        links: localStores.links,
        cloudCheckIn,
      }),
    [exam, range, catalog, localStores, cloudCheckIn],
  );

  return {
    snapshot,
    loading: !catalogLoaded,
    catalogError,
  };
}
