import { useEffect, useState } from "react";
import { loadBooksCatalog, loadSection } from "../../content/loader";
import type { Section } from "../../content/types";
import { emptyProgress, loadProgress, sectionProgressKey, type ProgressStore } from "../../lib/storage";
import { getLearningStorage } from "../../lib/sync/scopedStorage";

export type SectionSource =
  | { status: "loading" }
  | { status: "error" }
  | {
      status: "ready";
      bookId: string;
      bookTitle: string;
      section: Section;
      store: ProgressStore;
      notice: boolean;
    };

type InternalSectionSource = SectionSource & { syncKey: string | number };

export function useSectionSource(
  bookId: string | undefined,
  sectionId: string | undefined,
  syncKey: string | number = 0,
): SectionSource {
  const [source, setSource] = useState<InternalSectionSource>({ status: "loading", syncKey });

  useEffect(() => {
    if (!bookId || !sectionId) {
      setSource({ status: "error", syncKey });
      return;
    }
    let cancelled = false;
    setSource({ status: "loading", syncKey });
    const loaded = (() => {
      try {
        return loadProgress(getLearningStorage());
      } catch {
        return { store: emptyProgress(), discardedSectionIds: [] as string[], reset: true };
      }
    })();
    Promise.all([loadSection(bookId, sectionId), loadBooksCatalog()])
      .then(([section, catalog]) => {
        if (cancelled) return;
        const bookTitle = catalog.books.find((book) => book.id === bookId)?.title ?? bookId;
        const progressKey = sectionProgressKey(bookId, section.id);
        setSource({
          status: "ready",
          bookId,
          bookTitle,
          section,
          store: loaded.store,
          notice: loaded.reset || loaded.discardedSectionIds.includes(progressKey),
          syncKey,
        });
      })
      .catch(() => {
        if (!cancelled) setSource({ status: "error", syncKey });
      });
    return () => {
      cancelled = true;
    };
  }, [bookId, sectionId, syncKey]);

  // 切换账号或重练世代变化时，在 effect 跑完前同步返回 loading，避免用旧账号进度挂载新会话
  if (source.syncKey !== syncKey) {
    return { status: "loading" };
  }
  return source;
}
