import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  buildIeltsSentenceMap,
  findIeltsQuestionByNumber,
  isIeltsReviewLesson,
  isIeltsReviewManifest,
  toCompatReviewPair,
} from "./ieltsReviewContent";

const publishDir = join(process.cwd(), "public/content/papers/reviews/ielts-v1");

describe("ieltsReviewContent", () => {
  it("validates published manifest and all 116 IELTS review lessons", () => {
    const manifest = JSON.parse(readFileSync(join(publishDir, "manifest.json"), "utf8"));
    expect(isIeltsReviewManifest(manifest)).toBe(true);
    const ids = Object.keys(manifest.groups);
    expect(ids).toHaveLength(116);

    for (const id of ids) {
      const lesson = JSON.parse(readFileSync(join(publishDir, `${id}.json`), "utf8"));
      expect(isIeltsReviewLesson(lesson)).toBe(true);
    }
  });

  it("supports lookup by question number including multi-select pairs and compat adapter", () => {
    const multi = JSON.parse(readFileSync(join(publishDir, "cam20-t1-p3-q21-30.json"), "utf8"));
    expect(isIeltsReviewLesson(multi)).toBe(true);
    if (!isIeltsReviewLesson(multi)) return;

    const q21 = findIeltsQuestionByNumber(multi, 21);
    const q22 = findIeltsQuestionByNumber(multi, 22);
    expect(q21).toBeDefined();
    expect(q21).toBe(q22);
    expect(q21?.kind).toBe("choice");

    const smap = buildIeltsSentenceMap(multi);
    expect(smap.size).toBe(multi.sentences.length);

    const { compatLesson, compatQuestion } = toCompatReviewPair(multi, q21!);
    expect(compatLesson.id).toBe("cam20-t1-p3-q21-30");
    expect(compatQuestion.number).toBe(21);
  });

  it("rejects lessons with draft/status or corrupted guidedQA", () => {
    const sample = JSON.parse(readFileSync(join(publishDir, "cam19-t1-p2-q16-20.json"), "utf8"));
    expect(isIeltsReviewLesson({ ...sample, status: "draft" })).toBe(false);
    expect(isIeltsReviewLesson({ ...sample, guidedQA: [] })).toBe(false);
  });
});
