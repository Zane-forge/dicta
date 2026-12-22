import { describe, expect, it } from "vitest";
import { importedDetailToPaperGroup, importedGroupId } from "./api";
import {
  countEnglishWords,
  estimateImportAudioSeconds,
  validateImportText,
} from "./wordCount";

function makeWords(n: number): string {
  return Array.from({ length: n }, (_, i) => `word${i % 10 === 0 ? "-test" : ""}`).join(" ");
}

describe("import wordCount & validation", () => {
  it("handles contractions, hyphens, and ignores CJK/punctuation", () => {
    expect(countEnglishWords("Don't worry, it's a well-known quiet room! 中文不算词 123")).toBe(7);
  });

  it("enforces exact 79 / 80 / 450 / 451 word boundaries", () => {
    expect(validateImportText("")).toEqual({ ok: false, reason: "empty", wordCount: 0, diff: 0 });
    expect(validateImportText(makeWords(79))).toEqual({
      ok: false,
      reason: "too_short",
      wordCount: 79,
      diff: 1,
    });
    expect(validateImportText(makeWords(80))).toEqual({
      ok: true,
      reason: "ok",
      wordCount: 80,
      diff: 0,
    });
    expect(validateImportText(makeWords(450))).toEqual({
      ok: true,
      reason: "ok",
      wordCount: 450,
      diff: 0,
    });
    expect(validateImportText(makeWords(451))).toEqual({
      ok: false,
      reason: "too_long",
      wordCount: 451,
      diff: 1,
    });
  });

  it("estimates audio duration at ~150 wpm", () => {
    expect(estimateImportAudioSeconds(0)).toBe(0);
    expect(estimateImportAudioSeconds(84)).toBe(34);
    expect(estimateImportAudioSeconds(150)).toBe(60);
    expect(estimateImportAudioSeconds(450)).toBe(180);
  });

  it("adapts imported material to PaperGroupDetail with isolated groupId and 4 questions", () => {
    const group = importedDetailToPaperGroup({
      id: "mat-12345678",
      exam: "cet4",
      sourceType: "text",
      title: "A Quiet Corner on Campus",
      summary: "Library quiet room story",
      difficulty: "B1",
      wordCount: 190,
      durationSec: 76,
      questionCount: 4,
      audioUrl: "/api/imports/mat-12345678/audio",
      createdAt: 1700000000000,
      sentences: [
        { index: 0, text: "First sentence.", start: 0, end: 10 },
        { index: 1, text: "Second sentence.", start: 10, end: 25 },
        { index: 2, text: "Third sentence.", start: 25, end: 50 },
        { index: 3, text: "Fourth sentence.", start: 50, end: 76 },
      ],
      questions: [0, 1, 2, 3].map((idx) => ({
        stem: `Question ${idx + 1}?`,
        options: ["Opt A", "Opt B", "Opt C", "Opt D"],
        answer: 1,
        evidenceIndex: idx,
        phrase: "sentence",
        explanation: "解析",
      })),
    });

    expect(group.id).toBe(importedGroupId("mat-12345678"));
    expect(group.id).toBe("imported-mat-12345678");
    expect(group.bookId).toBe("imported-cet4");
    expect(group.lastQuestion).toBe(4);
    expect(group.blocks[0]?.kind).toBe("choice");
    if (group.blocks[0]?.kind === "choice") {
      expect(group.blocks[0].promptDisplay).toBe("spoken");
      expect(group.blocks[0].questions).toHaveLength(4);
    }
  });
});
