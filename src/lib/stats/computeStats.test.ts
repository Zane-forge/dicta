import { describe, expect, it } from "vitest";
import type { NotebookLinksStore } from "../notebook/paperLinks";
import type { NotebookStore } from "../notebook/types";
import type { PaperActivityStore } from "../papers/storage";
import type { QuestionGroup } from "../papers/types";
import type { ProgressStore } from "../storage/types";
import { computeStats } from "./computeStats";

const NOW = new Date("2026-12-23T12:00:00+08:00");

const CATALOG: QuestionGroup[] = [
  {
    id: "cam20-t1-p1",
    bookId: "cam20",
    bookNumber: 20,
    exam: "ielts",
    test: 1,
    part: 1,
    firstQuestion: 1,
    lastQuestion: 10,
    kinds: ["completion"],
    availability: "available",
  },
  {
    id: "cet4-2024-06-p1",
    bookId: "cet4-2024-06",
    bookNumber: 1,
    exam: "cet4",
    test: 1,
    part: 1,
    firstQuestion: 1,
    lastQuestion: 7,
    kinds: ["choice"],
    availability: "available",
  },
];

function emptyStores() {
  const progress: ProgressStore = { lastSectionId: null, sections: {} };
  const paperActivity: PaperActivityStore = { version: 1, drafts: {}, attempts: [] };
  const notebook: NotebookStore = { version: 1, epochs: {}, entries: [] };
  const links: NotebookLinksStore = {
    version: 1,
    words: [],
    sentences: [],
    savedQuestions: [],
    removedPaperAttempts: [],
    redos: [],
  };
  return { progress, paperActivity, notebook, links };
}

describe("computeStats (all-exam cumulative positive stats)", () => {
  it("handles brand-new users cleanly with zero activity and today cell marked", () => {
    const stores = emptyStores();
    const snapshot = computeStats({
      range: "all",
      now: NOW,
      catalog: CATALOG,
      ...stores,
      cloudCheckIn: null,
    });

    expect(snapshot.hasAnyActivity).toBe(false);
    expect(snapshot.growth.totalMinutes).toBe(0);
    expect(snapshot.growth.points).toEqual([]);
    expect(snapshot.practiceMap.every((row) => row.count === 0)).toBe(true);
    expect(snapshot.heatmap.cells).toHaveLength(40);
    expect(snapshot.heatmap.cells.at(-1)?.isToday).toBe(true);
    expect(snapshot.assets.conqueredItems).toBe(0);
    expect(snapshot.conquest.conqueredCount).toBe(0);
  });

  it("aggregates across all exams monotonically with fallback + real listening time (Plan A)", () => {
    const stores = emptyStores();
    // Day 1 (12-21): IELTS paper (360s fallback, no tracked time) + CET4 paper (240s fallback)
    stores.paperActivity.attempts = [
      {
        id: "a1",
        groupId: "cam20-t1-p1",
        correct: 8,
        total: 10,
        accuracy: 80,
        submittedAt: "2026-12-21T10:00:00+08:00",
        stamped: true,
        items: [
          { number: 1, input: "cat", correct: false, errorType: "spelling" },
          { number: 2, input: "", correct: false, errorType: "empty" },
        ],
      },
      {
        id: "a2",
        groupId: "cet4-2024-06-p1",
        correct: 6,
        total: 7,
        accuracy: 86,
        submittedAt: "2026-12-21T11:00:00+08:00",
        items: [],
      },
      {
        id: "a3",
        groupId: "daily-2026-12-23-ielts-tech",
        correct: 4,
        total: 4,
        accuracy: 100,
        submittedAt: "2026-12-23T09:00:00+08:00",
        items: [],
      },
    ];

    // Intensive section on 12-22 with 1 comeback word
    stores.progress.sections["cam20:t1-p1"] = {
      currentIndex: 2,
      inputs: {},
      firstResults: {
        b1: { input: "apple", result: { correct: true, errorType: null } },
        b2: { input: "bannana", result: { correct: false, errorType: "spelling" } },
      },
      retryResults: {
        b2: { input: "banana", result: { correct: true, errorType: null } },
      },
      revealed: [0, 1],
      completedAt: "2026-12-22T15:00:00+08:00",
    };

    // Shadowing on 12-23
    const shadowing = {
      version: 1 as const,
      sections: {
        "cam20:t1-p1": {
          sentences: {
            "0": {
              sentenceIndex: 0,
              bestGrade: "A" as const,
              bestScore: 95,
              lastGrade: "A" as const,
              lastScore: 95,
              attempts: 3,
              updatedAt: "2026-12-23T09:30:00+08:00",
            },
          },
          updatedAt: "2026-12-23T09:30:00+08:00",
        },
      },
    };

    // Real tracked listening time on 12-23 is 900s (exceeds fallback 140s + 30s)
    const listeningTime = {
      version: 1 as const,
      byDay: {
        "2026-12-23": 900,
      },
    };

    // Notebook wrong word + conquered redo
    stores.notebook.entries.push({
      id: "e1",
      submissionId: "s1",
      kind: "wrong",
      bookId: "cam20",
      sectionId: "t1-p1",
      sentenceIndex: 0,
      blankId: "b2",
      answer: "banana",
      input: "bannana",
      errorType: "spelling",
      epoch: 1,
      createdAt: "2026-12-22T15:00:00+08:00",
    });
    stores.links.redos.push({
      id: "r1",
      targetType: "word",
      targetKey: "banana",
      correct: true,
      input: "banana",
      errorType: null,
      createdAt: "2026-12-23T09:40:00+08:00",
    });

    const snapshot = computeStats({
      range: "all",
      now: NOW,
      catalog: CATALOG,
      ...stores,
      shadowing,
      listeningTime,
      cloudCheckIn: null,
      cloudPointsTotal: 150,
    });

    expect(snapshot.hasAnyActivity).toBe(true);
    // 12-21 fallback = (10 + 7) * 35 = 595s; 12-22 fallback = 2 * 18 = 36s; 12-23 tracked = 900s -> total 1531s = 26 min
    expect(snapshot.growth.totalSeconds).toBe(1531);
    expect(snapshot.growth.totalMinutes).toBe(26);
    // Cumulative curve must be monotonically non-decreasing
    for (let i = 1; i < snapshot.growth.points.length; i += 1) {
      expect(snapshot.growth.points[i]!.cumulativeMinutes).toBeGreaterThanOrEqual(
        snapshot.growth.points[i - 1]!.cumulativeMinutes,
      );
    }

    // Cross-exam aggregation in assets
    // Conquered items: 8 + 6 + 4 (papers) + 2 (intensive merged correct) = 20
    expect(snapshot.assets.conqueredItems).toBe(20);
    expect(snapshot.assets.shadowingSentences).toBe(1);
    expect(snapshot.assets.shadowingAttempts).toBe(3);
    expect(snapshot.assets.intensiveSections).toBe(1);
    expect(snapshot.assets.stamps).toBe(1);
    expect(snapshot.assets.totalPoints).toBe(150);

    // Practice map includes both IELTS (10) + CET4 (7) = 17 paper questions, 1 daily, 2 intensive blanks, 1 shadowing, 1 redo
    const byKey = new Map(snapshot.practiceMap.map((r) => [r.key, r]));
    expect(byKey.get("paper")?.count).toBe(17);
    expect(byKey.get("daily")?.count).toBe(1);
    expect(byKey.get("intensive")?.count).toBe(2);
    expect(byKey.get("shadowing")?.count).toBe(1);
    expect(byKey.get("redo")?.count).toBe(1);

    // Conquest: 1 mastered word + 2 comebacks (1 intensive retry + 1 notebook redo)
    expect(snapshot.conquest.conqueredCount).toBe(1);
    expect(snapshot.conquest.retryComebackCount).toBe(2);

    // Heatmap: 3 consecutive days (12-21, 12-22, 12-23)
    expect(snapshot.heatmap.totalActiveDays).toBe(3);
    expect(snapshot.heatmap.streakDays).toBe(3);
    expect(snapshot.heatmap.longestStreak).toBe(3);

    // Errors still diagnosed across all exams
    expect(snapshot.errors.totalErrors).toBe(3);
  });
});
