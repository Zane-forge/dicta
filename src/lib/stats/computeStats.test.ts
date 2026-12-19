import { describe, expect, it } from "vitest";
import { emptyNotebook, emptyNotebookLinks } from "../notebook";
import { emptyPaperActivityStore } from "../papers/storage";
import type { QuestionGroup } from "../papers/types";
import { emptyProgress } from "../storage/progress";
import { computeStats } from "./computeStats";
import type { StatsInput } from "./types";

const NOW = new Date("2026-12-19T12:00:00+08:00");

const CATALOG: QuestionGroup[] = [
  {
    id: "cam20-t1p1",
    bookId: "cam20",
    bookNumber: 20,
    exam: "ielts",
    test: 1,
    part: 1,
    kinds: ["completion"],
    firstQuestion: 1,
    lastQuestion: 10,
    availability: "available",
  },
  {
    id: "cam20-t1p2",
    bookId: "cam20",
    bookNumber: 20,
    exam: "ielts",
    test: 1,
    part: 2,
    kinds: ["choice", "map"],
    firstQuestion: 11,
    lastQuestion: 20,
    availability: "available",
  },
  {
    id: "cet4-202406-s1",
    bookId: "cet4y202406",
    bookNumber: 202406,
    exam: "cet4",
    test: 1,
    part: 1,
    materialType: "news",
    kinds: ["choice"],
    firstQuestion: 1,
    lastQuestion: 7,
    availability: "available",
  },
  {
    id: "cet6-202406-s3",
    bookId: "cet6y202406",
    bookNumber: 202406,
    exam: "cet6",
    test: 1,
    part: 3,
    kinds: ["choice"],
    firstQuestion: 16,
    lastQuestion: 25,
    availability: "available",
  },
];

function baseInput(overrides: Partial<StatsInput> = {}): StatsInput {
  return {
    exam: "ielts",
    range: "7d",
    now: NOW,
    catalog: CATALOG,
    progress: emptyProgress(),
    paperActivity: emptyPaperActivityStore(),
    notebook: emptyNotebook(),
    links: emptyNotebookLinks(),
    cloudCheckIn: null,
    ...overrides,
  };
}

describe("computeStats", () => {
  it("handles completely empty stores without NaN or errors", () => {
    const stats = computeStats(baseInput());
    expect(stats.trend.overallAccuracy).toBeNull();
    expect(stats.trend.deltaPercent).toBeNull();
    expect(stats.trend.points).toHaveLength(7);
    expect(stats.strengths.map((s) => s.key)).toEqual(["completion", "choice", "matching", "map"]);
    expect(stats.strengths.every((s) => s.accuracy === null)).toBe(true);
    expect(stats.errors.totalErrors).toBe(0);
    expect(stats.errors.rows).toHaveLength(5);
    expect(stats.heatmap.cells).toHaveLength(40);
    expect(stats.heatmap.streakDays).toBe(0);
    expect(stats.accumulation).toEqual({ intensiveSections: 0, paperQuestions: 0, stamps: 0 });
    expect(stats.digestion).toEqual({ masteredCount: 0, totalCount: 0, percent: 0, topStubborn: [] });
  });

  it("separates first attempts from retries and computes delta vs previous 7d", () => {
    const stats = computeStats(
      baseInput({
        paperActivity: {
          version: 1,
          drafts: {},
          attempts: [
            // Previous 7d baseline: 60%
            {
              id: "a0",
              groupId: "cam20-t1p2",
              correct: 6,
              total: 10,
              accuracy: 60,
              submittedAt: "2026-12-10T10:00:00+08:00",
              items: [],
            },
            // Current 7d: first 70%, retry 90%
            {
              id: "a1",
              groupId: "cam20-t1p1",
              correct: 7,
              total: 10,
              accuracy: 70,
              submittedAt: "2026-12-18T10:00:00+08:00",
              stamped: true,
              items: [
                { number: 1, input: "accomodation", correct: false, errorType: "spelling" },
                { number: 2, input: "", correct: false, errorType: "empty" },
                { number: 3, input: "wrong", correct: false, errorType: "misheard" },
              ],
            },
            {
              id: "a2",
              groupId: "cam20-t1p1",
              correct: 9,
              total: 10,
              accuracy: 90,
              submittedAt: "2026-12-19T10:00:00+08:00",
              items: [{ number: 1, input: "accomodation", correct: false, errorType: "spelling" }],
            },
            // Other exam (CET4) should be ignored for IELTS
            {
              id: "cet1",
              groupId: "cet4-202406-s1",
              correct: 7,
              total: 7,
              accuracy: 100,
              submittedAt: "2026-12-19T11:00:00+08:00",
              stamped: true,
              items: [],
            },
          ],
        },
      }),
    );

    expect(stats.trend.overallAccuracy).toBe(80);
    expect(stats.trend.deltaPercent).toBe(20);
    const dec18 = stats.trend.points.find((p) => p.dayKey === "2026-12-18");
    const dec19 = stats.trend.points.find((p) => p.dayKey === "2026-12-19");
    expect(dec18?.firstAccuracy).toBe(70);
    expect(dec18?.retryAccuracy).toBeNull();
    expect(dec19?.firstAccuracy).toBeNull();
    expect(dec19?.retryAccuracy).toBe(90);

    // Strengths (IELTS completion = 16/20 = 80%)
    const completion = stats.strengths.find((s) => s.key === "completion");
    expect(completion?.accuracy).toBe(80);
    expect(completion?.total).toBe(20);

    // Error diagnosis: spelling 2 (50%), misheard 1 (25%), empty 1 (25%)
    expect(stats.errors.totalErrors).toBe(4);
    expect(stats.errors.rows[0]).toEqual({ type: "spelling", count: 2, percent: 50 });

    // Accumulation ignores CET4
    expect(stats.accumulation).toEqual({
      intensiveSections: 0,
      paperQuestions: 30,
      stamps: 1,
    });
  });

  it("switches strengths automatically for CET4 and CET6", () => {
    const cet4 = computeStats(
      baseInput({
        exam: "cet4",
        paperActivity: {
          version: 1,
          drafts: {},
          attempts: [
            {
              id: "c4-1",
              groupId: "cet4-202406-s1",
              correct: 6,
              total: 7,
              accuracy: 86,
              submittedAt: "2026-12-19T09:00:00+08:00",
              items: [],
            },
          ],
        },
      }),
    );
    expect(cet4.strengths.map((s) => s.label)).toEqual(["短篇新闻", "长对话", "听力篇章"]);
    expect(cet4.strengths[0]?.accuracy).toBe(86);

    const cet6 = computeStats(
      baseInput({
        exam: "cet6",
        paperActivity: {
          version: 1,
          drafts: {},
          attempts: [
            {
              id: "c6-1",
              groupId: "cet6-202406-s3",
              correct: 8,
              total: 10,
              accuracy: 80,
              submittedAt: "2026-12-19T09:00:00+08:00",
              items: [],
            },
          ],
        },
      }),
    );
    expect(cet6.strengths.map((s) => s.label)).toEqual(["长对话", "听力篇章", "讲座与报道"]);
    expect(cet6.strengths[2]?.accuracy).toBe(80);
  });

  it("merges cloud check-in recentDays into heatmap and uses cloud streak when logged in", () => {
    const guest = computeStats(
      baseInput({
        progress: {
          lastSectionId: "cam20:t1s1",
          sections: {
            "cam20:t1s1": {
              currentIndex: 1,
              inputs: {},
              firstResults: {
                "0:b1": { input: "cat", result: { correct: true, errorType: null } },
                "0:b2": { input: "dog", result: { correct: false, errorType: "misheard" } },
              },
              retryResults: {
                "0:b2": { input: "dogs", result: { correct: true, errorType: null } },
              },
              revealed: [],
              completedAt: "2026-12-19T08:00:00+08:00",
            },
          },
        },
      }),
    );
    expect(guest.heatmap.streakDays).toBe(1);
    expect(guest.heatmap.monthActiveDays).toBe(1);
    expect(guest.accumulation.intensiveSections).toBe(1);
    const dec19 = guest.trend.points.find((p) => p.dayKey === "2026-12-19");
    expect(dec19?.firstAccuracy).toBe(50);
    expect(dec19?.retryAccuracy).toBe(100);

    const loggedIn = computeStats(
      baseInput({
        cloudCheckIn: {
          day: "2026-12-19",
          checked: true,
          created: false,
          recentDays: ["2026-12-17", "2026-12-18", "2026-12-19"],
          totalDays: 14,
          currentStreak: 5,
          longestStreak: 10,
          pointsBalance: 200,
          awardedPoints: 0,
          awards: [],
          nextMilestone: null,
          refreshAfterMs: 1000,
        },
      }),
    );
    expect(loggedIn.heatmap.streakDays).toBe(5);
    expect(loggedIn.heatmap.monthActiveDays).toBe(3);
    expect(loggedIn.heatmap.totalActiveDays).toBe(14);
    expect(loggedIn.heatmap.cells.find((c) => c.dayKey === "2026-12-17")?.level).toBe(1);
  });

  it("computes digestion rate and top 3 stubborn words filtered by exam", () => {
    const stats = computeStats(
      baseInput({
        notebook: {
          version: 1,
          epochs: {},
          entries: [
            {
              id: "e1",
              submissionId: "s1",
              kind: "wrong",
              bookId: "cam20",
              sectionId: "t1s1",
              sentenceIndex: 0,
              blankId: "b1",
              answer: "accommodation",
              input: "accomodation",
              errorType: "spelling",
              epoch: 1,
              createdAt: "2026-12-18T10:00:00+08:00",
            },
            {
              id: "e2",
              submissionId: "s2",
              kind: "wrong",
              bookId: "cam20",
              sectionId: "t1s2",
              sentenceIndex: 0,
              blankId: "b2",
              answer: "accommodation",
              input: "acomodation",
              errorType: "misheard",
              epoch: 1,
              createdAt: "2026-12-19T10:00:00+08:00",
            },
            {
              id: "e3",
              submissionId: "s3",
              kind: "wrong",
              bookId: "cam20",
              sectionId: "t1s1",
              sentenceIndex: 1,
              blankId: "b3",
              answer: "infrastructure",
              input: "infrastructures",
              errorType: "plural",
              epoch: 1,
              createdAt: "2026-12-19T09:00:00+08:00",
            },
          ],
        },
        links: {
          version: 1,
          words: [],
          sentences: [],
          savedQuestions: [],
          removedPaperAttempts: [],
          redos: [
            {
              id: "r1",
              targetType: "word",
              targetKey: "infrastructure",
              correct: true,
              errorType: null,
              input: "infrastructure",
              createdAt: "2026-12-19T11:00:00+08:00",
            },
          ],
        },
      }),
    );

    expect(stats.digestion.totalCount).toBe(2);
    expect(stats.digestion.masteredCount).toBe(1);
    expect(stats.digestion.percent).toBe(50);
    expect(stats.digestion.topStubborn).toHaveLength(1);
    expect(stats.digestion.topStubborn[0]).toMatchObject({
      wordId: "word:accommodation",
      answer: "accommodation",
      wrongCount: 2,
    });
  });
});
