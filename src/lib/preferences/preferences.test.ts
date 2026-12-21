import { describe, expect, it } from "vitest";
import { emptyPaperActivityStore } from "../papers/storage";
import { emptyProgress, emptySectionProgress, type KeyValueStorage } from "../storage";
import { mergeLearningSnapshots } from "../sync/merge";
import { createScopedStorage, readScopeSnapshot, writeScopeSnapshot } from "../sync/scopedStorage";
import { emptyLearningSnapshot, sanitizeLearningSnapshot } from "../sync/snapshot";
import {
  emptyLearningPreferences,
  filterEligiblePracticeCards,
  getLearningPreferences,
  getPaperSetId,
  getQuickReservePaperSets,
  getReservedPaperSets,
  getUnheardPaperSetCount,
  isPaperReserved,
  paperSetIdFromGroupId,
  paperSetIdFromProgressKey,
  paperSetIdFromSection,
  parsePaperSetId,
  removePaperReservation,
  updateLearningPreferences,
  type PaperSetBookRow,
} from "./index";

function createMemoryStorage(): KeyValueStorage & Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear() {
      map.clear();
    },
    getItem(key: string) {
      return map.get(key) ?? null;
    },
    key(index: number) {
      return [...map.keys()][index] ?? null;
    },
    removeItem(key: string) {
      map.delete(key);
    },
    setItem(key: string, value: string) {
      map.set(key, value);
    },
  };
}

function makeIeltsRows(bookNumbers: number[]): PaperSetBookRow[] {
  return bookNumbers.map((num) => ({
    bookId: `cam${num}`,
    title: `剑桥雅思 ${num}`,
    exam: "ielts",
    bookNumber: num,
    sets: [1, 2, 3, 4].map((test) => ({
      id: getPaperSetId(`cam${num}`, test),
      bookId: `cam${num}`,
      test,
      exam: "ielts",
    })),
  }));
}

function makeCetRows(
  exam: "cet4" | "cet6",
  sessions: Array<{ year: number; month: number; sets?: number[] }>,
): PaperSetBookRow[] {
  return sessions.map(({ year, month, sets = [1, 2] }) => {
    const mm = String(month).padStart(2, "0");
    const bookId = `${exam}y${year}${mm}`;
    return {
      bookId,
      title: `${year} 年 ${month} 月`,
      exam,
      year,
      month,
      sets: sets.map((test) => ({
        id: getPaperSetId(bookId, test),
        bookId,
        test,
        exam,
        year,
        month,
      })),
    };
  });
}

describe("learning preferences paper sets", () => {
  it("builds and parses stable paper set IDs across exams", () => {
    expect(getPaperSetId("cam20", 3)).toBe("cam20:t3");
    expect(getPaperSetId("cet4y202506", 1)).toBe("cet4y202506:t1");
    expect(getPaperSetId("cet6y202506", 2)).toBe("cet6y202506:t2");

    expect(parsePaperSetId("cam20:t3")).toEqual({ bookId: "cam20", test: 3, exam: "ielts" });
    expect(parsePaperSetId("cet4y202506:t1")).toEqual({ bookId: "cet4y202506", test: 1, exam: "cet4" });
    expect(parsePaperSetId("cet6y202506:t2")).toEqual({ bookId: "cet6y202506", test: 2, exam: "cet6" });
    expect(parsePaperSetId("invalid")).toBeNull();

    expect(paperSetIdFromSection("cam19", "t2s4")).toBe("cam19:t2");
    expect(paperSetIdFromProgressKey("t1s3")).toBe("cam20:t1");
    expect(paperSetIdFromProgressKey("cet4y202512:t2s1")).toBe("cet4y202512:t2");
    expect(paperSetIdFromGroupId("cam20-t3-p2-q11-20")).toBe("cam20:t3");
    expect(paperSetIdFromGroupId("cet6y202506-t2-p1-q1-8")).toBe("cet6y202506:t2");
  });

  it("computes IELTS quick reserve dynamically by newest book count", () => {
    const rows = makeIeltsRows([16, 17, 18, 19, 20]);
    expect(getQuickReservePaperSets("ielts", rows, "1y")).toEqual([
      "cam20:t1",
      "cam20:t2",
      "cam20:t3",
      "cam20:t4",
    ]);
    expect(getQuickReservePaperSets("ielts", rows, "2y")).toEqual([
      "cam20:t1",
      "cam20:t2",
      "cam20:t3",
      "cam20:t4",
      "cam19:t1",
      "cam19:t2",
      "cam19:t3",
      "cam19:t4",
    ]);

    const withCam21 = makeIeltsRows([16, 17, 18, 19, 20, 21]);
    expect(getQuickReservePaperSets("ielts", withCam21, "1y")).toEqual([
      "cam21:t1",
      "cam21:t2",
      "cam21:t3",
      "cam21:t4",
    ]);
    expect(getQuickReservePaperSets("ielts", withCam21, "2y")).toEqual([
      "cam21:t1",
      "cam21:t2",
      "cam21:t3",
      "cam21:t4",
      "cam20:t1",
      "cam20:t2",
      "cam20:t3",
      "cam20:t4",
    ]);
  });

  it("computes CET quick reserve by complete Beijing calendar years and tolerates missing sessions", () => {
    const cet4Rows = makeCetRows("cet4", [
      { year: 2026, month: 6 },
      { year: 2025, month: 12 },
      { year: 2025, month: 6 },
      { year: 2024, month: 12 },
    ]);
    const nowIn2026 = Date.parse("2026-12-21T12:00:00+08:00");

    expect(getQuickReservePaperSets("cet4", cet4Rows, "1y", nowIn2026)).toEqual([
      "cet4y202512:t1",
      "cet4y202512:t2",
      "cet4y202506:t1",
      "cet4y202506:t2",
    ]);
    expect(getQuickReservePaperSets("cet4", cet4Rows, "2y", nowIn2026)).toEqual([
      "cet4y202512:t1",
      "cet4y202512:t2",
      "cet4y202506:t1",
      "cet4y202506:t2",
      "cet4y202412:t1",
      "cet4y202412:t2",
    ]);
    // Missing years do not throw
    expect(getQuickReservePaperSets("cet6", cet4Rows, "1y", nowIn2026)).toEqual([]);
  });

  it("counts unheard full paper sets across dictation and papers without double-counting", () => {
    const rows = makeIeltsRows([20, 19]);
    const sets = rows.flatMap((r) => r.sets);

    const progress = emptyProgress();
    // Two sections in cam20:t1 -> counts as 1 heard set
    progress.sections["t1s1"] = { ...emptySectionProgress(), currentIndex: 2 };
    progress.sections["cam20:t1s2"] = { ...emptySectionProgress(), completedAt: "2026-12-20T10:00:00.000Z" };
    // Untouched empty section object should not count as heard
    progress.sections["cam20:t2s1"] = emptySectionProgress();

    const paperActivity = emptyPaperActivityStore();
    paperActivity.attempts = [
      {
        id: "att-1",
        groupId: "cam19-t3-p1-q1-10",
        correct: 8,
        total: 10,
        accuracy: 80,
        submittedAt: "2026-12-20T11:00:00.000Z",
        items: [],
      },
    ];
    paperActivity.drafts["cam19-t4-p2-q11-20"] = {
      groupId: "cam19-t4-p2-q11-20",
      answers: { "11": "A" },
      audioTime: 12,
      filled: 1,
      total: 10,
      updatedAt: "2026-12-20T12:00:00.000Z",
    };

    // Total 8 sets - 3 heard (cam20:t1, cam19:t3, cam19:t4) = 5 unheard
    expect(getUnheardPaperSetCount("ielts", sets, progress, paperActivity)).toBe(5);
  });

  it("filters reserved sets out of practice cards and isolates reserved sets by exam", () => {
    const prefs = {
      ...emptyLearningPreferences(),
      reservedPaperIds: ["cam20:t3", "cet4y202506:t1", "cet6y202506:t2"],
    };
    expect(isPaperReserved("cam20:t3", prefs)).toBe(true);
    expect(isPaperReserved("cam20:t1", prefs)).toBe(false);
    expect(getReservedPaperSets("ielts", prefs)).toEqual(["cam20:t3"]);
    expect(getReservedPaperSets("cet4", prefs)).toEqual(["cet4y202506:t1"]);
    expect(getReservedPaperSets("cet6", prefs)).toEqual(["cet6y202506:t2"]);

    const cards = [
      { bookId: "cam20", test: 1, section: 1 },
      { bookId: "cam20", test: 3, section: 1 },
      { bookId: "cam20", test: 3, section: 2 },
    ];
    expect(filterEligiblePracticeCards(cards, prefs.reservedPaperIds)).toEqual([
      { bookId: "cam20", test: 1, section: 1 },
    ]);
  });
});

describe("learning preferences storage and sync v2", () => {
  it("persists preferences, updates patches, removes reservations, and upgrades v1 snapshots", () => {
    const storage = createMemoryStorage();
    expect(getLearningPreferences(storage)).toEqual(emptyLearningPreferences());

    const saved = updateLearningPreferences(
      {
        ieltsExamDate: "2027-03-15",
        planningMode: "self",
        interestTopics: ["campus", "tech"],
        assistantFrequency: "less",
        reservedPaperIds: ["cam20:t3", "cet4y202506:t1"],
      },
      storage,
      "2026-12-21T10:00:00.000Z",
    );
    expect(saved.ok).toBe(true);
    expect(getLearningPreferences(storage)).toEqual(saved.preferences);

    const afterRemove = removePaperReservation("cam20:t3", storage, "2026-12-21T10:05:00.000Z");
    expect(afterRemove.preferences.reservedPaperIds).toEqual(["cet4y202506:t1"]);

    // Legacy v1 snapshot upgrades cleanly to v2 with default preferences
    const legacyV1 = {
      version: 1,
      progress: emptyProgress(),
      notebook: { version: 1, epochs: {}, entries: [] },
      notebookLinks: { version: 1, words: [], sentences: [], savedQuestions: [], removedPaperAttempts: [], redos: [] },
      paperActivity: emptyPaperActivityStore(),
      meta: emptyLearningSnapshot().meta,
    };
    const upgraded = sanitizeLearningSnapshot(legacyV1);
    expect(upgraded).not.toBeNull();
    expect(upgraded?.version).toBe(2);
    expect(upgraded?.preferences).toEqual(emptyLearningPreferences());
  });

  it("prevents un-reserved papers from being resurrected during multi-device merge and isolates accounts", () => {
    const raw = createMemoryStorage();
    const userA = createScopedStorage(() => "user-a", raw);
    const userB = createScopedStorage(() => "user-b", raw);

    // Device A reserves cam20:t3 and cam20:t4 at T1, then un-reserves cam20:t3 at T3
    updateLearningPreferences(
      { reservedPaperIds: ["cam20:t3", "cam20:t4"] },
      userA,
      "2026-12-21T10:00:00.000Z",
    );
    const snapBeforeCancel = readScopeSnapshot("user-a", raw);

    removePaperReservation("cam20:t3", userA, "2026-12-21T10:10:00.000Z");
    const snapAfterCancel = readScopeSnapshot("user-a", raw);

    // User B is completely isolated
    expect(getLearningPreferences(userB).reservedPaperIds).toEqual([]);

    // Simulate Device B reserving cet4y202506:t1 at T2 while still holding old cam20:t3 from T1
    const remote = {
      ...snapBeforeCancel,
      preferences: {
        ...snapBeforeCancel.preferences!,
        reservedPaperIds: ["cam20:t3", "cam20:t4", "cet4y202506:t1"],
        updatedAt: "2026-12-21T10:05:00.000Z",
      },
      meta: {
        ...snapBeforeCancel.meta,
        reservedPapers: {
          ...(snapBeforeCancel.meta.reservedPapers ?? {}),
          "cet4y202506:t1": { reserved: true, updatedAt: "2026-12-21T10:05:00.000Z" },
        },
      },
    };

    const merged = mergeLearningSnapshots(snapAfterCancel, remote, "2026-12-21T10:15:00.000Z");
    // cam20:t3 was un-reserved at 10:10 > 10:00 -> MUST stay un-reserved
    // cam20:t4 stays reserved, cet4y202506:t1 stays reserved
    expect(merged.snapshot.preferences?.reservedPaperIds).toEqual(["cam20:t4", "cet4y202506:t1"]);

    writeScopeSnapshot("user-a", merged.snapshot, raw);
    expect(getLearningPreferences(userA).reservedPaperIds).toEqual(["cam20:t4", "cet4y202506:t1"]);
    expect(getLearningPreferences(userB).reservedPaperIds).toEqual([]);
  });
});
