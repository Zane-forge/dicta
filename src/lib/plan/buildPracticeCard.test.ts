import { describe, expect, it } from "vitest";
import type { HomeCard } from "../../features/home/sectionState";
import { emptyNotebook, type NotebookEntry, type NotebookStore } from "../notebook";
import {
  buildPracticeCard,
  countRemainingSets,
  emptyPlanDailyState,
  getExamCountdown,
  pickFirstStarterCard,
  readPlanDailyState,
  readPlanMode,
  writePlanDailyState,
  writePlanMode,
} from "./index";

function makeCard(overrides: Partial<HomeCard> & Pick<HomeCard, "id" | "state">): HomeCard {
  return {
    bookId: "cam20",
    bookTitle: "剑桥雅思 20",
    title: "Test 1 Section 1",
    test: 1,
    section: 1,
    ...overrides,
  };
}

function makeWrongEntry(overrides: Partial<NotebookEntry> & Pick<NotebookEntry, "id" | "answer">): NotebookEntry {
  return {
    submissionId: "sub-1",
    kind: "wrong",
    bookId: "cam20",
    sectionId: "t1s1",
    sentenceIndex: 0,
    blankId: "b1",
    input: "",
    errorType: "misheard",
    epoch: 0,
    createdAt: "2026-12-20T10:00:00.000Z",
    ...overrides,
  };
}

function memoryStorage() {
  const map = new Map<string, string>();
  return {
    getItem(key: string) {
      return map.get(key) ?? null;
    },
    setItem(key: string, value: string) {
      map.set(key, value);
    },
  };
}

describe("buildPracticeCard", () => {
  it("never schedules unpracticed real exams into replay card (真题保护)", () => {
    const cards: HomeCard[] = [
      makeCard({ id: "t1s1", test: 1, section: 1, state: { kind: "new" } }),
      makeCard({ id: "t1s2", test: 1, section: 2, state: { kind: "new" } }),
    ];

    const result = buildPracticeCard({
      exam: "ielts",
      cards,
      notebook: emptyNotebook(),
      dailyState: emptyPlanDailyState("2026-12-21"),
    });

    expect(result.replayReal.status).toBe("empty");
    expect(result.replayReal.card).toBeNull();
    expect(result.replayReal.canSwap).toBe(false);
    expect(result.recommendedId).toBe("daily_material");
  });

  it("picks practiced sections for replay and supports swapping by replayOffset", () => {
    const cards: HomeCard[] = [
      makeCard({ id: "t1s1", test: 1, section: 1, state: { kind: "done", accuracy: 90 } }),
      makeCard({ id: "t2s3", test: 2, section: 3, state: { kind: "done", accuracy: 65 } }),
      makeCard({ id: "t3s1", test: 3, section: 1, state: { kind: "new" } }),
    ];

    const first = buildPracticeCard({
      exam: "ielts",
      cards,
      notebook: emptyNotebook(),
      dailyState: { ...emptyPlanDailyState("2026-12-21"), replayOffset: 0 },
    });
    expect(first.replayReal.status).toBe("ready");
    expect(first.replayReal.card?.id).toBe("t2s3");
    expect(first.replayReal.canSwap).toBe(true);

    const swapped = buildPracticeCard({
      exam: "ielts",
      cards,
      notebook: emptyNotebook(),
      dailyState: { ...emptyPlanDailyState("2026-12-21"), replayOffset: 1 },
    });
    expect(swapped.replayReal.card?.id).toBe("t1s1");
  });

  it("collects unique wrong words scoped to current exam", () => {
    const notebook: NotebookStore = {
      version: 1,
      epochs: {},
      entries: [
        makeWrongEntry({ id: "w1", answer: "itinerary", createdAt: "2026-12-20T12:00:00.000Z" }),
        makeWrongEntry({ id: "w2", answer: "Itinerary", createdAt: "2026-12-20T11:00:00.000Z" }),
        makeWrongEntry({ id: "w3", answer: "reluctant", createdAt: "2026-12-20T10:00:00.000Z" }),
        makeWrongEntry({ id: "w4", answer: "commute", createdAt: "2026-12-20T09:00:00.000Z" }),
        makeWrongEntry({ id: "w5", answer: "cetword", bookId: "cet4y202506", createdAt: "2026-12-20T13:00:00.000Z" }),
        makeWrongEntry({ id: "w6", answer: "savedword", kind: "saved", createdAt: "2026-12-20T14:00:00.000Z" }),
      ],
    };

    const result = buildPracticeCard({
      exam: "ielts",
      cards: [],
      notebook,
      dailyState: emptyPlanDailyState("2026-12-21"),
    });

    expect(result.reviewWords.status).toBe("ready");
    expect(result.reviewWords.wordCount).toBe(3);
    expect(result.reviewWords.previewWords).toEqual(["itinerary", "reluctant", "commute"]);
    expect(result.recommendedId).toBe("review_words");
  });

  it("counts only completely untouched test sets as remaining", () => {
    const cards: HomeCard[] = [
      makeCard({ id: "t1s1", test: 1, section: 1, state: { kind: "done", accuracy: 80 } }),
      makeCard({ id: "t1s2", test: 1, section: 2, state: { kind: "new" } }),
      makeCard({ id: "t2s1", test: 2, section: 1, state: { kind: "new" } }),
      makeCard({ id: "t2s2", test: 2, section: 2, state: { kind: "new" } }),
      makeCard({ id: "t3s1", bookId: "cam19", test: 1, section: 1, state: { kind: "new" } }),
    ];

    expect(countRemainingSets(cards)).toBe(2);
  });

  it("picks the first untouched card as starter for manual mode", () => {
    const cards: HomeCard[] = [
      makeCard({ id: "t1s1", test: 1, section: 1, state: { kind: "done", accuracy: 100 } }),
      makeCard({ id: "t1s2", test: 1, section: 2, state: { kind: "new" } }),
    ];

    expect(pickFirstStarterCard(cards)?.id).toBe("t1s2");
  });
});

describe("plan storage & countdown", () => {
  it("persists plan mode and resets daily state on a new day", () => {
    const storage = memoryStorage();
    expect(readPlanMode(storage)).toBe("auto");

    writePlanMode("manual", storage);
    expect(readPlanMode(storage)).toBe("manual");

    writePlanDailyState(
      { day: "2026-12-21", skippedIds: ["review_words"], completedIds: [], replayOffset: 2 },
      storage,
    );
    expect(readPlanDailyState("2026-12-21", storage)).toEqual({
      day: "2026-12-21",
      skippedIds: ["review_words"],
      completedIds: [],
      replayOffset: 2,
    });
    expect(readPlanDailyState("2026-12-22", storage)).toEqual(emptyPlanDailyState("2026-12-22"));
  });

  it("returns placeholder exam countdown per exam", () => {
    expect(getExamCountdown("ielts")).toMatchObject({ examLabel: "雅思", isPlaceholder: true });
    expect(getExamCountdown("cet4")).toMatchObject({ examLabel: "四级", isPlaceholder: true });
    expect(getExamCountdown("cet6")).toMatchObject({ examLabel: "六级", isPlaceholder: true });
  });
});
