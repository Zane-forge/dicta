import { describe, expect, it } from "vitest";
import type { ContentIndex, SectionMeta } from "../../content/types";
import { emptyProgress, emptySectionProgress, type ProgressStore, type SectionProgress } from "../../lib/storage";
import {
  accuracyPercent,
  buildCatalog,
  buildPracticeHistory,
  cardState,
  groupLibrary,
  progressMatrixCells,
  summarizeBookProgress,
  type HomeCard,
} from "./sectionState";

function meta(id: string, sentenceCount = 46, blankCount = 10): SectionMeta {
  return {
    id,
    test: Number(id[1]),
    section: Number(id[3]),
    title: id,
    sentenceCount,
    blankCount,
    keyPointCount: 0,
  };
}

function index(sections: SectionMeta[]): ContentIndex {
  return { book: "cam20", sections };
}

function progress(partial: Partial<SectionProgress> = {}): SectionProgress {
  return { ...emptySectionProgress(), ...partial };
}

function loaded(store: ProgressStore, options: { reset?: boolean; discardedSectionIds?: string[] } = {}) {
  return {
    store,
    discardedSectionIds: options.discardedSectionIds ?? [],
    reset: options.reset ?? false,
  };
}

function cam20(sections: SectionMeta[]) {
  return {
    entry: { id: "cam20", title: "剑桥雅思 20", path: "cam20" },
    index: index(sections),
  };
}

describe("cardState", () => {
  it("没有进度是未开始", () => {
    expect(cardState(meta("t1s1"), undefined)).toEqual({ kind: "new" });
  });

  it("进行中显示当前句 / 句子总数", () => {
    expect(cardState(meta("t1s2", 46), progress({ currentIndex: 17 }))).toEqual({
      kind: "active",
      current: 18,
      total: 46,
    });
    expect(cardState(meta("t1s2", 46), progress({ currentIndex: 99 }))).toEqual({
      kind: "active",
      current: 46,
      total: 46,
    });
  });

  it("已完成用首次结果算正确率", () => {
    const section = progress({
      completedAt: "2026-12-10T00:00:00.000Z",
      firstResults: {
        a: { input: "a", result: { correct: true, errorType: null } },
        b: { input: "b", result: { correct: false, errorType: "spelling" } },
      },
    });
    expect(accuracyPercent(10, section)).toBe(10);
    expect(cardState(meta("t1s1", 84, 10), section)).toEqual({ kind: "done", accuracy: 10 });
  });
});

describe("buildCatalog", () => {
  const books = [cam20([meta("t1s1", 84, 50), meta("t1s2", 46, 20), meta("t2s1", 40, 8)])];

  it("没有进行中的 Section 时不出现继续条", () => {
    const catalog = buildCatalog(books, loaded(emptyProgress()));
    expect(catalog.books).toHaveLength(1);
    expect(catalog.books[0]?.title).toBe("剑桥雅思 20");
    expect(catalog.cards).toHaveLength(3);
    expect(catalog.cards.filter((card) => card.state.kind === "new")).toHaveLength(3);
    expect(catalog.cards.map((card) => card.id)).toEqual(["t1s1", "t1s2", "t2s1"]);
    expect(catalog.continueCard).toBeNull();
    expect(catalog.defaultExpandedBookId).toBe("cam20");
    expect(catalog.progressNotice).toBe(false);
  });

  it("继续最近一个进行中的 Section，已完成的进不了继续条", () => {
    const store: ProgressStore = {
      lastSectionId: "cam20:t1s1",
      sections: {
        "cam20:t1s2": progress({ currentIndex: 17 }),
        "cam20:t1s1": progress({
          completedAt: "2026-12-10T00:00:00.000Z",
          firstResults: {
            a: { input: "a", result: { correct: true, errorType: null } },
          },
        }),
      },
    };
    const catalog = buildCatalog(books, loaded(store));
    expect(catalog.cards.find((card) => card.id === "t1s1")?.state).toEqual({ kind: "done", accuracy: 2 });
    expect(catalog.continueCard?.id).toBe("t1s2");
    expect(catalog.continueCard?.bookTitle).toBe("剑桥雅思 20");
    expect(catalog.continueCard?.state).toEqual({ kind: "active", current: 18, total: 46 });
    expect(catalog.defaultExpandedBookId).toBe("cam20");
  });

  it("lastSectionId 指向进行中时优先用它", () => {
    const store: ProgressStore = {
      lastSectionId: "cam20:t2s1",
      sections: {
        "cam20:t1s2": progress({ currentIndex: 1 }),
        "cam20:t2s1": progress({ currentIndex: 3 }),
      },
    };
    expect(buildCatalog(books, loaded(store)).continueCard?.id).toBe("t2s1");
  });

  it("进度损坏时要提示", () => {
    const catalog = buildCatalog(books, loaded(emptyProgress(), { reset: true }));
    expect(catalog.progressNotice).toBe(true);
  });

  it("带出 lastSectionId 供练习记录排序", () => {
    const store: ProgressStore = {
      lastSectionId: "cam20:t1s2",
      sections: {
        "cam20:t1s2": progress({ currentIndex: 1 }),
      },
    };
    expect(buildCatalog(books, loaded(store)).lastSectionId).toBe("cam20:t1s2");
  });

  it("同一 Section 号在不同册里进度互不覆盖", () => {
    const cam19 = {
      entry: { id: "cam19", title: "剑桥雅思 19", path: "cam19" },
      index: { book: "cam19", sections: [meta("t1s1", 32, 10)] },
    };
    const store: ProgressStore = {
      lastSectionId: "cam19:t1s1",
      sections: {
        "cam20:t1s1": progress({
          completedAt: "2026-12-10T00:00:00.000Z",
          firstResults: {
            a: { input: "a", result: { correct: true, errorType: null } },
          },
        }),
        "cam19:t1s1": progress({ currentIndex: 4 }),
      },
    };
    const catalog = buildCatalog([cam20([meta("t1s1", 84, 50)]), cam19], loaded(store));
    expect(catalog.cards.find((card) => card.bookId === "cam20" && card.id === "t1s1")?.state.kind).toBe("done");
    expect(catalog.cards.find((card) => card.bookId === "cam19" && card.id === "t1s1")?.state).toEqual({
      kind: "active",
      current: 5,
      total: 32,
    });
    expect(catalog.continueCard?.bookId).toBe("cam19");
    expect(catalog.continueCard?.id).toBe("t1s1");
  });
});

describe("home derived views", () => {
  const cards: HomeCard[] = [
    {
      id: "t1s1",
      bookId: "cam20",
      bookTitle: "剑桥雅思 20",
      title: "The Junction",
      test: 1,
      section: 1,
      state: { kind: "done", accuracy: 17 },
    },
    {
      id: "t1s2",
      bookId: "cam20",
      bookTitle: "剑桥雅思 20",
      title: "Pottery",
      test: 1,
      section: 2,
      state: { kind: "active", current: 1, total: 42 },
    },
    {
      id: "t1s3",
      bookId: "cam20",
      bookTitle: "剑桥雅思 20",
      title: "Students",
      test: 1,
      section: 3,
      state: { kind: "new" },
    },
    {
      id: "t2s1",
      bookId: "cam20",
      bookTitle: "剑桥雅思 20",
      title: "",
      test: 2,
      section: 1,
      state: { kind: "missing" },
    },
    {
      id: "t3s1",
      bookId: "cam20",
      bookTitle: "剑桥雅思 20",
      title: "Carer",
      test: 3,
      section: 1,
      state: { kind: "new" },
    },
  ];

  it("按目录里的 Test 分组，组内 Section 按编号排序", () => {
    const groups = groupLibrary(cards);
    expect(groups.map((group) => group.test)).toEqual([1, 3]);
    expect(groups[0]?.sections.map((card) => card.section)).toEqual([1, 2, 3]);
    expect(groups[0]?.sections.map((card) => card.id)).toEqual(["t1s1", "t1s2", "t1s3"]);
    expect(groups[0]).toMatchObject({ done: 1, total: 3, active: 1 });
  });

  it("总体进度三种状态之和等于总 Section 数", () => {
    const summary = summarizeBookProgress(cards);
    expect(summary).toEqual({ total: 4, done: 1, active: 1, fresh: 2, percent: 25 });
    expect(summary.done + summary.active + summary.fresh).toBe(summary.total);
  });

  it("进度矩阵按已完成、进行中、未开始排列，且不含缺失篇目", () => {
    const cells = progressMatrixCells(cards);
    const summary = summarizeBookProgress(cards);
    expect(cells).toEqual(["done", "active", "fresh", "fresh"]);
    expect(cells).toHaveLength(summary.total);
    expect(cells.filter((cell) => cell === "done")).toHaveLength(summary.done);
    expect(cells.filter((cell) => cell === "active")).toHaveLength(summary.active);
    expect(cells.filter((cell) => cell === "fresh")).toHaveLength(summary.fresh);
  });

  it("矩阵顺序不跟随输入顺序，已完成总在进行中之前", () => {
    const mixed: HomeCard[] = [
      {
        id: "t2s1",
        bookId: "cam20",
        bookTitle: "剑桥雅思 20",
        title: "Active",
        test: 2,
        section: 1,
        state: { kind: "active", current: 2, total: 10 },
      },
      {
        id: "t1s4",
        bookId: "cam20",
        bookTitle: "剑桥雅思 20",
        title: "Done",
        test: 1,
        section: 4,
        state: { kind: "done", accuracy: 80 },
      },
      {
        id: "t3s1",
        bookId: "cam20",
        bookTitle: "剑桥雅思 20",
        title: "New",
        test: 3,
        section: 1,
        state: { kind: "new" },
      },
      {
        id: "gap",
        bookId: "cam20",
        bookTitle: "剑桥雅思 20",
        title: "",
        test: 2,
        section: 2,
        state: { kind: "missing" },
      },
    ];
    const forward = progressMatrixCells(mixed);
    expect(forward).toEqual(["done", "active", "fresh"]);
    expect(progressMatrixCells([...mixed].reverse())).toEqual(forward);
    expect(summarizeBookProgress(mixed).percent).toBe(33);
  });

  it("没有练习单元时矩阵为空、百分比为 0", () => {
    expect(progressMatrixCells([])).toEqual([]);
    expect(summarizeBookProgress([])).toEqual({ total: 0, done: 0, active: 0, fresh: 0, percent: 0 });
    expect(summarizeBookProgress([cards[3]!])).toEqual({ total: 0, done: 0, active: 0, fresh: 0, percent: 0 });
  });

  it("练习记录优先 lastSectionId，其余稳定排序", () => {
    const history = buildPracticeHistory(cards, "cam20:t1s2");
    expect(history.map((card) => card.id)).toEqual(["t1s2", "t1s1"]);
  });

  it("练习记录只保留近四条", () => {
    const many: HomeCard[] = [
      ...cards,
      {
        id: "t1s4",
        bookId: "cam20",
        bookTitle: "剑桥雅思 20",
        title: "Extra A",
        test: 1,
        section: 4,
        state: { kind: "done", accuracy: 50 },
      },
      {
        id: "t2s2",
        bookId: "cam20",
        bookTitle: "剑桥雅思 20",
        title: "Extra B",
        test: 2,
        section: 2,
        state: { kind: "active", current: 3, total: 40 },
      },
      {
        id: "t2s3",
        bookId: "cam20",
        bookTitle: "剑桥雅思 20",
        title: "Extra C",
        test: 2,
        section: 3,
        state: { kind: "done", accuracy: 80 },
      },
    ];
    const history = buildPracticeHistory(many, "cam20:t2s3");
    expect(history).toHaveLength(4);
    expect(history.map((card) => card.id)).toEqual(["t2s3", "t1s1", "t1s2", "t1s4"]);
  });
});
