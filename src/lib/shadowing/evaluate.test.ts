import { describe, expect, it } from "vitest";
import {
  emptyShadowingStore,
  evaluateShadowing,
  gradeFromRatio,
  mergeShadowingStores,
  parseShadowingStore,
  recordShadowingAttempt,
} from "./index";

describe("gradeFromRatio", () => {
  it("maps ratios strictly to A (>80%), B (55%-80%), C (30%-54%), D (<30%)", () => {
    expect(gradeFromRatio(1)).toBe("A");
    expect(gradeFromRatio(0.801)).toBe("A");
    expect(gradeFromRatio(0.8)).toBe("B");
    expect(gradeFromRatio(0.55)).toBe("B");
    expect(gradeFromRatio(0.549)).toBe("C");
    expect(gradeFromRatio(0.3)).toBe("C");
    expect(gradeFromRatio(0.299)).toBe("D");
    expect(gradeFromRatio(0)).toBe("D");
    expect(gradeFromRatio(Number.NaN)).toBe("D");
  });
});

describe("evaluateShadowing", () => {
  it("gives grade A on exact match ignoring case and punctuation", () => {
    const result = evaluateShadowing(
      "The library will stay open two hours later during exams.",
      "the library will stay open two hours later during exams",
    );
    expect(result.grade).toBe("A");
    expect(result.score).toBe(100);
    expect(result.matchedCount).toBe(10);
    expect(result.totalCount).toBe(10);
    expect(result.words.every((w) => w.status === "ok")).toBe(true);
    expect(result.extraWords).toEqual([]);
  });

  it("treats English numbers and digits as equivalent", () => {
    const result = evaluateShadowing(
      "There are 15 students in room three.",
      "there are fifteen students in room 3",
    );
    expect(result.grade).toBe("A");
    expect(result.score).toBe(100);
    expect(result.words.every((w) => w.status === "ok")).toBe(true);
  });

  it("treats common contractions and expanded forms as equivalent", () => {
    const result = evaluateShadowing(
      "I don't think it's ready yet.",
      "I do not think it is ready yet",
    );
    expect(result.grade).toBe("A");
    expect(result.score).toBe(100);
    expect(result.words.every((w) => w.status === "ok")).toBe(true);
  });

  it("aligns missing, wrong, and extra words without shifting subsequent words", () => {
    const result = evaluateShadowing(
      "Please submit your application before Friday afternoon.",
      "please submit application before Monday afternoon now",
    );
    expect(result.matchedCount).toBe(5);
    expect(result.totalCount).toBe(7);
    expect(result.score).toBe(71);
    expect(result.grade).toBe("B");
    expect(result.words.map((w) => [w.text, w.status, w.spoken ?? null])).toEqual([
      ["Please", "ok", null],
      ["submit", "ok", null],
      ["your", "missing", null],
      ["application", "ok", null],
      ["before", "ok", null],
      ["Friday", "wrong", "monday"],
      ["afternoon", "ok", null],
    ]);
    expect(result.extraWords).toEqual(["now"]);
  });

  it("gives grade C around 40% match and grade D on empty transcript", () => {
    const cResult = evaluateShadowing("one two three four five", "one two");
    expect(cResult.score).toBe(40);
    expect(cResult.grade).toBe("C");

    const dResult = evaluateShadowing("one two three four five", "");
    expect(dResult.score).toBe(0);
    expect(dResult.grade).toBe("D");
    expect(dResult.words.every((w) => w.status === "missing")).toBe(true);
  });
});

describe("shadowing storage & merge", () => {
  it("tracks best grade/score and merges local & remote records cleanly", () => {
    const t1 = "2026-12-19T10:00:00.000Z";
    const t2 = "2026-12-19T11:00:00.000Z";

    let local = emptyShadowingStore();
    local = recordShadowingAttempt(local, "cam20:t1-s1", 0, "A", 92, t1);
    local = recordShadowingAttempt(local, "cam20:t1-s1", 0, "B", 70, t2);

    expect(local.sections["cam20:t1-s1"]?.sentences["0"]).toEqual({
      sentenceIndex: 0,
      bestGrade: "A",
      bestScore: 92,
      lastGrade: "B",
      lastScore: 70,
      attempts: 2,
      updatedAt: t2,
    });

    const parsed = parseShadowingStore(local);
    expect(parsed).toEqual(local);

    let remote = emptyShadowingStore();
    remote = recordShadowingAttempt(remote, "cam20:t1-s1", 0, "C", 45, t1);
    remote = recordShadowingAttempt(remote, "cam20:t1-s1", 1, "A", 100, t2);

    const merged = mergeShadowingStores(local, remote);
    expect(merged.sections["cam20:t1-s1"]?.sentences["0"]?.bestGrade).toBe("A");
    expect(merged.sections["cam20:t1-s1"]?.sentences["0"]?.lastGrade).toBe("B");
    expect(merged.sections["cam20:t1-s1"]?.sentences["1"]?.bestGrade).toBe("A");
  });
});
