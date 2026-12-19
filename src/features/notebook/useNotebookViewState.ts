import { useCallback, useEffect, useState } from "react";
import { NOTEBOOK_VIEW_STATE_KEY } from "../../config";
import type { NotebookTab, PaperKindFilter, SourceFilter } from "../../lib/notebook";

export interface TabViewState<F extends string> {
  filter: F;
  query: string;
  selectedId: string | null;
  scrollTop: number;
}

export interface NotebookViewState {
  tab: NotebookTab;
  word: TabViewState<SourceFilter>;
  sentence: TabViewState<SourceFilter>;
  paper: TabViewState<PaperKindFilter>;
}

const DEFAULT_STATE: NotebookViewState = {
  tab: "word",
  word: { filter: "all", query: "", selectedId: null, scrollTop: 0 },
  sentence: { filter: "all", query: "", selectedId: null, scrollTop: 0 },
  paper: { filter: "all", query: "", selectedId: null, scrollTop: 0 },
};

const SOURCE_FILTERS = new Set<SourceFilter>(["all", "intensive", "paper"]);
const PAPER_FILTERS = new Set<PaperKindFilter>(["all", "completion", "choice", "matching", "map"]);
const TABS = new Set<NotebookTab>(["word", "sentence", "paper"]);

function parseTabState<F extends string>(raw: unknown, allowed: Set<F>, fallback: TabViewState<F>): TabViewState<F> {
  if (typeof raw !== "object" || raw === null) return fallback;
  const rec = raw as Record<string, unknown>;
  const filter = typeof rec.filter === "string" && allowed.has(rec.filter as F) ? (rec.filter as F) : fallback.filter;
  const query = typeof rec.query === "string" ? rec.query : "";
  const selectedId = typeof rec.selectedId === "string" ? rec.selectedId : null;
  const scrollTop = typeof rec.scrollTop === "number" && Number.isFinite(rec.scrollTop) && rec.scrollTop >= 0 ? rec.scrollTop : 0;
  return { filter, query, selectedId, scrollTop };
}

function readViewState(): NotebookViewState {
  try {
    const raw = sessionStorage.getItem(NOTEBOOK_VIEW_STATE_KEY);
    if (!raw) return DEFAULT_STATE;
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const tab = typeof parsed.tab === "string" && TABS.has(parsed.tab as NotebookTab) ? (parsed.tab as NotebookTab) : "word";
    return {
      tab,
      word: parseTabState(parsed.word, SOURCE_FILTERS, DEFAULT_STATE.word),
      sentence: parseTabState(parsed.sentence, SOURCE_FILTERS, DEFAULT_STATE.sentence),
      paper: parseTabState(parsed.paper, PAPER_FILTERS, DEFAULT_STATE.paper),
    };
  } catch {
    return DEFAULT_STATE;
  }
}

export function useNotebookViewState() {
  const [state, setState] = useState<NotebookViewState>(() => readViewState());

  useEffect(() => {
    try {
      sessionStorage.setItem(NOTEBOOK_VIEW_STATE_KEY, JSON.stringify(state));
    } catch {
      // sessionStorage 不可用时仅在内存中保持状态
    }
  }, [state]);

  const setTab = useCallback((tab: NotebookTab) => {
    setState((prev) => (prev.tab === tab ? prev : { ...prev, tab }));
  }, []);

  const setFilter = useCallback((value: string) => {
    setState((prev) => {
      if (prev.tab === "paper") {
        const filter = PAPER_FILTERS.has(value as PaperKindFilter) ? (value as PaperKindFilter) : "all";
        return { ...prev, paper: { ...prev.paper, filter, scrollTop: 0 } };
      }
      const filter = SOURCE_FILTERS.has(value as SourceFilter) ? (value as SourceFilter) : "all";
      return { ...prev, [prev.tab]: { ...prev[prev.tab], filter, scrollTop: 0 } };
    });
  }, []);

  const setQuery = useCallback((query: string) => {
    setState((prev) => ({
      ...prev,
      [prev.tab]: { ...prev[prev.tab], query, scrollTop: 0 },
    }));
  }, []);

  const setSelectedId = useCallback((selectedId: string | null) => {
    setState((prev) => ({
      ...prev,
      [prev.tab]: { ...prev[prev.tab], selectedId },
    }));
  }, []);

  const setScrollTop = useCallback((scrollTop: number) => {
    setState((prev) => {
      const current = prev[prev.tab];
      if (Math.abs(current.scrollTop - scrollTop) < 2) return prev;
      return { ...prev, [prev.tab]: { ...current, scrollTop } };
    });
  }, []);

  return { state, setTab, setFilter, setQuery, setSelectedId, setScrollTop };
}
