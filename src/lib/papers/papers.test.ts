import { describe, expect, it } from "vitest";
import { PAPER_BROWSE_STORAGE_KEY } from "../../config";
import { ALT_ACTIVITY, ALT_GROUPS, MOCK_ACTIVITY, MOCK_GROUPS, MOCK_NOW } from "../../features/papers/mockData";
import {
  alternatePaperSource,
  emptyPaperSource,
  failingPaperSource,
  idlePaperSource,
  invalidPaperSource,
} from "../../features/papers/source";
import type { VisualModeStorage } from "../visualMode";
import { correctPaperBrowse, joinGroups, withBookDefault } from "./browse";
import { calendarLabel, paperActionNotice } from "./labels";
import { loadPaperBundle } from "./load";
import { defaultPaperBrowse, parsePaperBrowse, readPaperBrowse, writePaperBrowse } from "./preference";
import { buildPaperScreen } from "./screen";
import type { PaperActivity, PaperBrowsePreference, QuestionGroup } from "./types";

function memory(): VisualModeStorage {
  const map = new Map<string, string>();
  return {
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => {
      map.set(key, value);
    },
  };
}

function screenOf(
  groups: readonly QuestionGroup[],
  activity: PaperActivity,
  preference: PaperBrowsePreference = defaultPaperBrowse(),
  now = MOCK_NOW,
) {
  const corrected = withBookDefault(correctPaperBrowse(preference, groups), groups, null);
  return buildPaperScreen(groups, activity, preference.mode === "book" ? corrected : correctPaperBrowse(preference, groups), {
    now,
  });
}

const GROUP_KEYS = [
  "availability",
  "bookId",
  "bookNumber",
  "firstQuestion",
  "id",
  "kinds",
  "lastQuestion",
  "part",
  "test",
];

describe("paper mock contract", () => {
  it("默认样例只有定位字段，完成率按可练填空题计算", () => {
    for (const group of MOCK_GROUPS) {
      expect(Object.keys(group).sort()).toEqual(GROUP_KEYS);
      expect(group.id).toBe(
        `cam${group.bookNumber}-t${group.test}-p${group.part}-q${group.firstQuestion}-${group.lastQuestion}`,
      );
    }
    const view = screenOf(MOCK_GROUPS, MOCK_ACTIVITY, { ...defaultPaperBrowse(), mode: "type" });
    expect(view.progress).toMatchObject({ title: "填空进度", done: 2, active: 1, fresh: 21, percent: 8 });
    expect(view.progress.cells.filter((cell) => cell === "done")).toHaveLength(2);
    expect(view.continue).toMatchObject({
      bookTitle: "剑桥雅思 20",
      title: "Test 3 · Part 1",
      detail: "填空题 · 第 1–10 题",
      caption: "已填 6 / 10",
      filled: 6,
      total: 10,
      action: { kind: "continue", groupId: "cam20-t3-p1-q1-10" },
    });
  });

  it("同一条草稿在继续栏和两种列表里都是已填 6 / 10", () => {
    const preference = withBookDefault(
      { ...defaultPaperBrowse(), mode: "book" },
      MOCK_GROUPS,
      { bookId: "cam20", test: 3 },
    );
    const view = buildPaperScreen(MOCK_GROUPS, MOCK_ACTIVITY, preference, { now: MOCK_NOW });
    expect(view.progress).toMatchObject({ title: "剑桥雅思 20 进度", done: 2, active: 1, fresh: 5, percent: 25 });
    expect(view.continue?.caption).toBe("已填 6 / 10");
    expect(view.type.rows[0]).toMatchObject({
      id: "cam20-t3-p1-q1-10",
      status: "已填 6 / 10",
      action: { kind: "continue", groupId: "cam20-t3-p1-q1-10" },
    });
    expect(view.book.rows[0]).toMatchObject({ title: "Part 1", status: "已填 6 / 10" });
    expect(view.book.rows.map((row) => row.title)).toEqual(["Part 1", "Part 2", "Part 3", "Part 4"]);
    expect(view.book.rows[1]).toMatchObject({ status: "待开放", detail: "选择题、地图题 · 第 11–20 题", action: null });
    expect(view.book.rows[2]?.detail).toBe("选择题、匹配题 · 第 21–30 题");
    expect(view.book.summary).toBe("本套可练 2 个 Part");
    expect(view.book.page).toBe(3);
    expect(view.book.pages).toBe(4);
  });

  it("同一题组的两次提交只算一组完成，复盘分别指向对应记录", () => {
    const view = screenOf(MOCK_GROUPS, MOCK_ACTIVITY, { ...defaultPaperBrowse(), mode: "type" });
    const done = joinGroups(MOCK_GROUPS, MOCK_ACTIVITY).filter((group) => group.status === "done");
    expect(done.map((group) => group.id).sort()).toEqual(["cam20-t1-p1-q1-10", "cam20-t1-p4-q31-40"]);
    expect(view.type.rows.find((row) => row.id === "cam20-t1-p1-q1-10")?.action).toEqual({
      kind: "review",
      groupId: "cam20-t1-p1-q1-10",
      attemptId: "cam20-t1-p1-q1-10-a2",
    });
    expect(view.history.map((item) => item.detail)).toEqual([
      "今天 · 重做 · 8 / 10",
      "昨天 · 首次 · 9 / 10",
      "12 月 11 日 · 首次 · 6 / 10",
    ]);
    expect(view.history.map((item) => item.action.attemptId)).toEqual([
      "cam20-t1-p1-q1-10-a2",
      "cam20-t1-p4-q31-40-a1",
      "cam20-t1-p1-q1-10-a1",
    ]);
    expect(JSON.stringify(view)).not.toContain("Section");
  });

  it("进行中排在最前，按题型直接返回全部题组供滚动，筛选不会改掉右栏汇总", () => {
    const narrowed: PaperBrowsePreference = {
      ...defaultPaperBrowse(),
      mode: "type",
      type: { kind: "completion", part: 4 },
    };
    const view = screenOf(MOCK_GROUPS, MOCK_ACTIVITY, narrowed);
    expect(view.type.summary).toBe("3 册教材 · 共 12 组");
    expect(view.type.rows).toHaveLength(12);
    expect(view.type.rows[0]?.id).toBe("cam20-t1-p4-q31-40");
    expect(view.progress.percent).toBe(8);
    expect(view.history).toHaveLength(3);
    const all = screenOf(MOCK_GROUPS, MOCK_ACTIVITY, {
      ...defaultPaperBrowse(),
      mode: "type",
      type: { kind: "completion", part: "all" },
    });
    expect(all.type.rows).toHaveLength(24);
  });

  it("待开放题型不提供开始，题干不会进选题行", () => {
    const view = screenOf(MOCK_GROUPS, MOCK_ACTIVITY, {
      ...defaultPaperBrowse(),
      mode: "type",
      type: { kind: "map", part: "all" },
    });
    expect(view.progress).toMatchObject({ title: "地图进度", done: 0, active: 0, fresh: 0, percent: 0, cells: [] });
    expect(view.type.rows.every((row) => row.action === null && row.status === "待开放")).toBe(true);
    expect(view.type.rows[0]?.detail).toBe("选择题、地图题 · 第 11–20 题");
    const leaked = { ...MOCK_GROUPS[0], title: "博物馆讲座", topic: "travel" } as QuestionGroup;
    const dirty = buildPaperScreen([leaked], { drafts: [], attempts: [] }, defaultPaperBrowse(), {
      now: MOCK_NOW,
    });
    expect(JSON.stringify(dirty)).not.toContain("博物馆");
    expect(JSON.stringify(dirty)).not.toContain("travel");
  });

  it("换一份目录后列表和统计跟着变", () => {
    const preference = withBookDefault({ ...defaultPaperBrowse(), mode: "book" }, ALT_GROUPS, null);
    const view = buildPaperScreen(ALT_GROUPS, ALT_ACTIVITY, preference, { now: MOCK_NOW });
    expect(view.progress).toMatchObject({ title: "剑桥雅思 16 进度", done: 1, active: 0, fresh: 0, percent: 100 });
    expect(view.continue).toBeNull();
    expect(view.book.bookOptions.map((option) => option.label)).toEqual(["剑桥雅思 16", "剑桥雅思 15"]);
    expect(view.book.bookId).toBe("cam16");
    expect(view.book.rows).toHaveLength(1);
    expect(view.book.summary).toBe("本套可练 1 个 Part");
    expect(view.type.rows[0]).toMatchObject({ status: "答对 4 / 5", title: "剑桥雅思 16 · Test 1 · Part 1" });

    const cam19 = buildPaperScreen(
      MOCK_GROUPS,
      MOCK_ACTIVITY,
      { ...defaultPaperBrowse(), mode: "book", book: { bookId: "cam19", test: 1, page: 1 } },
      { now: MOCK_NOW },
    );
    expect(cam19.progress).toMatchObject({ title: "剑桥雅思 19 进度", done: 0, active: 0, fresh: 8, percent: 0 });
  });

  it("空目录、无草稿和无记录都能组装", () => {
    const empty = buildPaperScreen([], { drafts: [], attempts: [] }, defaultPaperBrowse(), {
      now: MOCK_NOW,
    });
    expect(empty.progress.percent).toBe(0);
    expect(empty.continue).toBeNull();
    expect(empty.history).toEqual([]);
    expect(empty.type.empty).toBe("暂无题组");
    expect(empty.book.empty).toBe("暂无真题");
    const idle = screenOf(MOCK_GROUPS, { drafts: [], attempts: [] }, { ...defaultPaperBrowse(), mode: "type" });
    expect(idle.continue).toBeNull();
    expect(idle.progress).toMatchObject({ done: 0, active: 0, fresh: 24, percent: 0 });
    expect(idle.type.rows[0]?.action?.kind).toBe("start");
  });

  it("提示文案带上动作和位置", () => {
    expect(paperActionNotice(20, 3, 1, "continue")).toBe("剑桥雅思 20 · Test 3 · Part 1，继续做题功能待接入");
    expect(paperActionNotice(20, 1, 1, "review")).toBe("剑桥雅思 20 · Test 1 · Part 1，复盘功能待接入");
    expect(paperActionNotice(18, 1, 1, "start")).toBe("剑桥雅思 18 · Test 1 · Part 1，开始做题功能待接入");
  });
});

describe("paper browse preference", () => {
  it("缺省和损坏都回到按套卷/按考次", () => {
    expect(readPaperBrowse(memory()).mode).toBe("book");
    expect(parsePaperBrowse("{")).toEqual(defaultPaperBrowse());
    expect(parsePaperBrowse("[]").mode).toBe("book");
    expect(parsePaperBrowse(JSON.stringify({ mode: "grid" })).mode).toBe("book");
  });

  it("方式有效时只修正坏掉的筛选", () => {
    const parsed = parsePaperBrowse(
      JSON.stringify({
        mode: "book",
        type: { kind: "nope", part: 4, page: 3 },
        book: { bookId: "cam18", test: 2, page: 2 },
      }),
    );
    expect(parsed.mode).toBe("book");
    expect(parsed.type).toEqual({ kind: "completion", part: 4 });
    expect(parsed.book).toEqual({ bookId: "cam18", test: 2, page: 2 });
  });

  it("失效的册和筛选各自修正", () => {
    const missingBook = correctPaperBrowse(
      {
        mode: "type",
        type: { kind: "completion", part: "all" },
        book: { bookId: "cam99", test: 3, page: 3 },
      },
      MOCK_GROUPS,
    );
    expect(missingBook.book.bookId).toBe("cam20");
    expect(missingBook.book.test).toBe(3);

    const missingTest = correctPaperBrowse(
      {
        mode: "type",
        type: { kind: "completion", part: 4 },
        book: { bookId: "cam18", test: 9, page: 9 },
      },
      MOCK_GROUPS,
    );
    expect(missingTest.type.part).toBe(4);
    expect(missingTest.book.bookId).toBe("cam18");
    expect(missingTest.book.test).toBe(4);

    const missingPart = correctPaperBrowse(
      {
        mode: "book",
        type: { kind: "map", part: 4 },
        book: { bookId: "cam19", test: 1, page: 1 },
      },
      MOCK_GROUPS,
    );
    expect(missingPart.mode).toBe("book");
    expect(missingPart.type.kind).toBe("map");
    expect(missingPart.type.part).toBe("all");
    expect(missingPart.book).toEqual({ bookId: "cam19", test: 1, page: 1 });
  });

  it("还没选册时落到最近草稿", () => {
    const next = withBookDefault(defaultPaperBrowse(), MOCK_GROUPS, { bookId: "cam20", test: 3 });
    expect(next.book).toEqual({ bookId: "cam20", test: 3, page: 3 });
  });

  it("写入失败不抛出，也不碰别的键", () => {
    const store = memory();
    store.setItem("dicta-appearance-v1", "dark");
    const preference = { ...defaultPaperBrowse(), mode: "book" as const };
    writePaperBrowse(preference, store);
    expect(readPaperBrowse(store)).toEqual(preference);
    expect(store.getItem("dicta-appearance-v1")).toBe("dark");
    expect(store.getItem(PAPER_BROWSE_STORAGE_KEY)).toContain("\"mode\":\"book\"");
    const broken: VisualModeStorage = {
      getItem: () => {
        throw new Error("denied");
      },
      setItem: () => {
        throw new Error("denied");
      },
    };
    expect(readPaperBrowse(broken)).toEqual(defaultPaperBrowse());
    expect(() => writePaperBrowse(preference, broken)).not.toThrow();
    expect(readPaperBrowse(null).mode).toBe("book");
  });
});

describe("paper bundle loading", () => {
  it("拒绝失败和不合契约的数据，空目录算成功", async () => {
    expect((await loadPaperBundle(failingPaperSource)).ok).toBe(false);
    expect((await loadPaperBundle(invalidPaperSource)).ok).toBe(false);
    const empty = await loadPaperBundle(emptyPaperSource);
    expect(empty.ok).toBe(true);
    const idle = await loadPaperBundle(idlePaperSource);
    expect(idle.ok && idle.activity.drafts).toEqual([]);
    const alternate = await loadPaperBundle(alternatePaperSource);
    expect(alternate.ok && alternate.groups).toHaveLength(3);
  });
});

describe("calendar labels", () => {
  it("跨日按上海日历，而不是减去 24 小时", () => {
    const now = new Date("2026-12-14T00:30:00+08:00");
    expect(calendarLabel("2026-12-14T00:10:00+08:00", now)).toBe("今天");
    expect(calendarLabel("2026-12-13T23:40:00+08:00", now)).toBe("昨天");
    expect(calendarLabel("not-a-date", now)).toBe("日期未知");
  });
});
