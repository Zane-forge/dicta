import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { buildSentenceMap, type ReviewLesson } from "../../lib/papers/reviewContent";
import {
  annotateSentence,
  computeCompareClip,
  computePrimaryRef,
  displaySentenceNumber,
  getAssistantMeta,
  lookupOfflineAnswer,
} from "./helpers";

function loadFixture(id: string): ReviewLesson {
  const filePath = path.resolve("public/content/papers/reviews/v1", `${id}.json`);
  return JSON.parse(fs.readFileSync(filePath, "utf8")) as ReviewLesson;
}

describe("cetReview helpers", () => {
  it("annotates unique quotes without overlapping", () => {
    const lesson = loadFixture("cet4y202606-t1s1-q1-2");
    const q1 = lesson.questions[0];
    const s0 = lesson.sentences[0];
    const marks = q1.marks.filter((m) => m.index === s0.index);
    const pieces = annotateSentence(s0.text, marks);
    expect(pieces.map((p) => p.text).join("")).toBe(s0.text);
    expect(pieces.some((p) => p.mark?.role === "answer")).toBe(true);
  });

  it("handles cet4y202606-t1s1-q1-2 Q2: evidence=[8], guidedQA refs include 7 & 8, primaryRef=8", () => {
    const lesson = loadFixture("cet4y202606-t1s1-q1-2");
    const map = buildSentenceMap(lesson);
    const q2 = lesson.questions.find((q) => q.number === 2)!;

    expect(q2.evidence).toEqual([8]);
    expect(q2.guidedQA[0].refs).toContain(7);
    expect(q2.guidedQA[0].refs).toContain(8);
    expect(computePrimaryRef(q2.guidedQA[0].refs, q2, map, false)).toBe(8);

    const compare = computeCompareClip(q2, map);
    expect(compare).not.toBeNull();
    expect(compare!.end).toBeGreaterThan(compare!.begin);
  });

  it("handles non-zero starting sentence index in cross-passage lesson cet4y202412-t2s1-q3-4", () => {
    const lesson = loadFixture("cet4y202412-t2s1-q3-4");
    const map = buildSentenceMap(lesson);
    const q3 = lesson.questions.find((q) => q.number === 3)!;

    expect(lesson.sentences[0].index).toBeGreaterThan(0);
    expect(q3.evidence).toEqual([11, 12]);
    expect(q3.evidence).not.toContain(13);
    expect(lesson.passageAudio.start).toBe(129.11);
    expect(map.get(11)?.index).toBe(11);
    expect(displaySentenceNumber(lesson, 11)).toBe(
      lesson.sentences.findIndex((s) => s.index === 11) + 1,
    );
  });

  it("handles non-contiguous evidence [0, 1, 2, 6] in cet4y202506-t2s1-q1-2 Q1", () => {
    const lesson = loadFixture("cet4y202506-t2s1-q1-2");
    const q1 = lesson.questions.find((q) => q.number === 1)!;
    expect(q1.evidence).toEqual([0, 1, 2, 6]);
  });

  it("handles empty option refs in cet4y202412-t1s1-q3-4 Q4 option C without falling back to sentence 0", () => {
    const lesson = loadFixture("cet4y202412-t1s1-q3-4");
    const map = buildSentenceMap(lesson);
    const q4 = lesson.questions.find((q) => q.number === 4)!;
    const optC = q4.options.find((o) => o.key === "C")!;
    expect(optC.refs).toEqual([]);
    expect(computePrimaryRef(optC.refs, q4, map, false)).toBeNull();
  });

  it("handles empty pairs in cet6y202412-t2s1-q5-8 Q5", () => {
    const lesson = loadFixture("cet6y202412-t2s1-q5-8");
    const q5 = lesson.questions.find((q) => q.number === 5)!;
    expect(q5.pairs).toEqual([]);
    expect(q5.strategy.length).toBeGreaterThan(0);
  });

  it("provides consistent assistant metadata and offline lookup", () => {
    const juan = getAssistantMeta("juanjuan");
    const bobo = getAssistantMeta("bobo");
    expect(juan.askLabel).toBe("问卷卷");
    expect(bobo.askLabel).toBe("问波波");
    expect(juan.greeting).not.toBe(bobo.greeting);

    const lesson = loadFixture("cet4y202606-t1s1-q1-2");
    const map = buildSentenceMap(lesson);
    const q1 = lesson.questions[0];

    const optReply = lookupOfflineAnswer("为什么选 C？", lesson, q1, map);
    expect(optReply.kind).toBe("offline_search");
    expect(optReply.answer).toContain("选项 C");
    expect(optReply.refs.length).toBeGreaterThan(0);

    const missReply = lookupOfflineAnswer("zzzz-not-found-xyz", lesson, q1, map);
    expect(missReply.refs).toEqual([]);
    expect(missReply.answer).toContain("本篇离线查找");
  });
});
