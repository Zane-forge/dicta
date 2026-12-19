import { PRACTICE_HISTORY_LIMIT } from "../../config";
import type { BookCatalogEntry, ContentIndex, SectionMeta } from "../../content/types";
import {
  sectionProgressKey,
  type LoadProgressResult,
  type ProgressStore,
  type SectionProgress,
} from "../../lib/storage";

export type CardState =
  | { kind: "missing" }
  | { kind: "new" }
  | { kind: "active"; current: number; total: number }
  | { kind: "done"; accuracy: number };

export interface HomeCard {
  id: string;
  bookId: string;
  bookTitle: string;
  /** 篇目标题（选题页展示用，避免再套一层 Section 文案） */
  title: string;
  test: number;
  section: number;
  state: CardState;
}

export interface HomeCatalog {
  books: BookGroup[];
  cards: HomeCard[];
  continueCard: HomeCard | null;
  lastSectionId: string | null;
  defaultExpandedBookId: string | null;
  progressNotice: boolean;
}

export interface BookGroup {
  id: string;
  title: string;
  cards: HomeCard[];
  done: number;
  total: number;
  percent: number;
}

/** 一本教材里的一套 Test，下面挂它实际有的 Section。数量来自目录，不假定固定套数。 */
export interface LibraryTest {
  test: number;
  sections: HomeCard[];
  done: number;
  total: number;
  active: number;
}

export interface BookProgressSummary {
  total: number;
  done: number;
  active: number;
  fresh: number;
  percent: number;
}

export interface LoadedBook {
  entry: BookCatalogEntry;
  index: ContentIndex;
}

export function accuracyPercent(blankCount: number, progress: SectionProgress): number {
  if (blankCount <= 0) return 0;
  const correct = Object.values(progress.firstResults).filter((attempt) => attempt.result.correct).length;
  return Math.min(100, Math.round((correct / blankCount) * 100));
}

/** x/y 用当前句（从 1 计）和句子总数，和练习页顶栏的句号同一套数。 */
export function cardState(meta: SectionMeta, progress: SectionProgress | undefined): CardState {
  if (!progress) return { kind: "new" };
  if (progress.completedAt !== null) {
    return { kind: "done", accuracy: accuracyPercent(meta.blankCount, progress) };
  }
  const total = meta.sentenceCount;
  const current = total === 0 ? 0 : Math.min(total, Math.max(1, progress.currentIndex + 1));
  return { kind: "active", current, total };
}

export function pickContinueId(store: ProgressStore, orderedIds: readonly string[]): string | null {
  const known = new Set(orderedIds);
  const active = (id: string): boolean => {
    if (!known.has(id)) return false;
    const progress = store.sections[id];
    return progress !== undefined && progress.completedAt === null;
  };
  if (store.lastSectionId && active(store.lastSectionId)) return store.lastSectionId;
  const stored = Object.keys(store.sections).filter(active);
  return stored[stored.length - 1] ?? null;
}

const MATRIX_RANK = { done: 0, active: 1, new: 2 } as const;

function isTracked(
  card: HomeCard,
): card is HomeCard & { state: Exclude<CardState, { kind: "missing" }> } {
  return card.state.kind !== "missing";
}

/** 已完成在前，方便状态变化时方块留在原位做颜色过渡；同状态内保持教材顺序。 */
export function progressMatrixCells(cards: readonly HomeCard[]): Array<"done" | "active" | "fresh"> {
  const ordered = cards.filter(isTracked).sort((a, b) => {
    const byStatus = MATRIX_RANK[a.state.kind] - MATRIX_RANK[b.state.kind];
    if (byStatus !== 0) return byStatus;
    return (
      a.bookTitle.localeCompare(b.bookTitle, "zh") ||
      a.test - b.test ||
      a.section - b.section ||
      a.id.localeCompare(b.id)
    );
  });
  return ordered.map((card) => {
    if (card.state.kind === "done") return "done";
    if (card.state.kind === "active") return "active";
    return "fresh";
  });
}

export function summarizeBookProgress(cards: readonly HomeCard[]): BookProgressSummary {
  const present = cards.filter((card) => card.state.kind !== "missing");
  const done = present.filter((card) => card.state.kind === "done").length;
  const active = present.filter((card) => card.state.kind === "active").length;
  const fresh = present.filter((card) => card.state.kind === "new").length;
  const total = present.length;
  return {
    total,
    done,
    active,
    fresh,
    percent: total === 0 ? 0 : Math.round((done / total) * 100),
  };
}

export function cardProgressKey(card: Pick<HomeCard, "bookId" | "id">): string {
  return sectionProgressKey(card.bookId, card.id);
}

/** 只展示有练习记录的 Section；优先 lastSectionId，其余按教材 / Test / Section 稳定排序；截断到近 N 条。 */
export function buildPracticeHistory(cards: readonly HomeCard[], lastSectionId: string | null): HomeCard[] {
  const records = cards.filter((card) => card.state.kind === "active" || card.state.kind === "done");
  const sorted = [...records].sort(
    (a, b) => a.bookTitle.localeCompare(b.bookTitle, "zh") || a.test - b.test || a.section - b.section,
  );
  const ordered = (() => {
    if (!lastSectionId) return sorted;
    const preferred = sorted.find((card) => cardProgressKey(card) === lastSectionId);
    if (!preferred) return sorted;
    return [preferred, ...sorted.filter((card) => cardProgressKey(card) !== lastSectionId)];
  })();
  return ordered.slice(0, PRACTICE_HISTORY_LIMIT);
}

/**
 * 按目录里的 test / section 字段分组：册 → Test → Section。
 * 只收录实际存在的练习，套数和篇数随题库数据变化。
 */
export function groupLibrary(cards: readonly HomeCard[]): LibraryTest[] {
  const present = cards.filter((card) => card.state.kind !== "missing" && card.id.length > 0);
  const groups = new Map<number, HomeCard[]>();
  for (const card of present) {
    const list = groups.get(card.test) ?? [];
    list.push(card);
    groups.set(card.test, list);
  }
  return [...groups.entries()]
    .sort(([a], [b]) => a - b)
    .map(([test, items]) => {
      const sections = [...items].sort((a, b) => a.section - b.section || a.id.localeCompare(b.id));
      return {
        test,
        sections,
        done: sections.filter((card) => card.state.kind === "done").length,
        total: sections.length,
        active: sections.filter((card) => card.state.kind === "active").length,
      };
    });
}

function buildBookCards(entry: BookCatalogEntry, index: ContentIndex, store: ProgressStore): HomeCard[] {
  return [...index.sections]
    .sort((a, b) => a.test - b.test || a.section - b.section || a.id.localeCompare(b.id))
    .map((meta) => ({
      id: meta.id,
      bookId: entry.id,
      bookTitle: entry.title,
      title: meta.title,
      test: meta.test,
      section: meta.section,
      state: cardState(meta, store.sections[sectionProgressKey(entry.id, meta.id)]),
    }));
}

function toBookGroup(entry: BookCatalogEntry, cards: HomeCard[]): BookGroup {
  const summary = summarizeBookProgress(cards);
  return {
    id: entry.id,
    title: entry.title,
    cards,
    done: summary.done,
    total: summary.total,
    percent: summary.percent,
  };
}

export function buildCatalog(books: readonly LoadedBook[], loaded: LoadProgressResult): HomeCatalog {
  const cards: HomeCard[] = [];
  const bookGroups: BookGroup[] = [];

  for (const book of books) {
    const bookCards = buildBookCards(book.entry, book.index, loaded.store);
    cards.push(...bookCards);
    bookGroups.push(toBookGroup(book.entry, bookCards));
  }

  const continueId = pickContinueId(
    loaded.store,
    cards.filter((card) => card.id.length > 0).map((card) => cardProgressKey(card)),
  );
  const continueCard = cards.find((card) => card.id.length > 0 && cardProgressKey(card) === continueId) ?? null;
  const lastBookId = cards.find((card) => cardProgressKey(card) === loaded.store.lastSectionId)?.bookId ?? null;

  return {
    books: bookGroups,
    cards,
    continueCard,
    lastSectionId: loaded.store.lastSectionId,
    defaultExpandedBookId: continueCard?.bookId ?? lastBookId ?? bookGroups[0]?.id ?? null,
    progressNotice: loaded.reset || loaded.discardedSectionIds.length > 0,
  };
}
