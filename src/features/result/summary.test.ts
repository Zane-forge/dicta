import { describe, expect, it } from "vitest";
import type { Blank, Section, Sentence } from "../../content/types";
import { emptyProgress, emptySectionProgress, type SectionProgress } from "../../lib/storage";
import { nextSectionId, summarize, withoutSection } from "./summary";

function blank(
  id: string,
  answer: string,
  kind: Blank["kind"] = "frequent",
  start = 0,
): Blank {
  return {
    id,
    kind,
    questionNo: kind === "keypoint" ? 1 : null,
    charStart: start,
    charEnd: start + answer.length,
    answer,
    accepted: [],
  };
}

function sentence(index: number, blanks: Blank[]): Sentence {
  return { index, audio: `audio/t1s1/${String(index).padStart(3, "0")}.mp3`, start: 0, end: 1, text: "text", blanks };
}

function section(sentences: Sentence[], id = "t1s1"): Section {
  return { id, test: 1, section: 1, title: "The Junction", sentences };
}

describe("summarize", () => {
  const lesson = section([
    sentence(0, [blank("advice", "advice"), blank("now", "now", "keypoint", 8)]),
    sentence(2, [blank("road", "quiet", "keypoint")]),
  ]);

  function progress(): SectionProgress {
    return {
      ...emptySectionProgress(),
      firstResults: {
        advice: { input: "advice", result: { correct: true, errorType: null } },
        now: { input: "nw", result: { correct: false, errorType: "misheard" } },
        road: { input: "", result: { correct: false, errorType: "empty" } },
      },
      retryResults: {
        now: { input: "now", result: { correct: true, errorType: null } },
        road: { input: "quiet", result: { correct: true, errorType: null } },
      },
    };
  }

  it("答对、正确率、考点和错因都只加总首次结果", () => {
    const summary = summarize(lesson, progress());
    expect(summary.correct).toBe(1);
    expect(summary.total).toBe(3);
    expect(summary.accuracy).toBe(33);
    expect(summary.keyPoint).toEqual({ correct: 0, total: 2 });
    expect(summary.errors).toEqual([
      { type: "empty", count: 1 },
      { type: "misheard", count: 1 },
    ]);
    expect(summary.mistakes.map((item) => [item.blankId, item.sentenceIndex, item.input, item.answer])).toEqual([
      ["now", 0, "nw", "now"],
      ["road", 2, "", "quiet"],
    ]);
  });

  it("没有考点空时不给出考点数字", () => {
    const frequent = section([sentence(0, [blank("advice", "advice")])]);
    const summary = summarize(frequent, {
      ...emptySectionProgress(),
      firstResults: { advice: { input: "advice", result: { correct: true, errorType: null } } },
    });
    expect(summary.keyPoint).toBeNull();
    expect(summary.accuracy).toBe(100);
    expect(summary.errors).toEqual([]);
  });

  it("没有出现的错因不进入分布", () => {
    const summary = summarize(lesson, {
      ...emptySectionProgress(),
      firstResults: {
        advice: { input: "advce", result: { correct: false, errorType: "spelling" } },
        now: { input: "nows", result: { correct: false, errorType: "plural" } },
        road: { input: "quiet", result: { correct: true, errorType: null } },
      },
    });
    expect(summary.errors.map((item) => item.type)).toEqual(["plural", "spelling"]);
    expect(summary.correct).toBe(1);
    expect(summary.keyPoint).toEqual({ correct: 1, total: 2 });
  });
});

describe("nextSectionId", () => {
  const ids = ["t1s1", "t1s2", "t4s4"];

  it("按目录顺序取下一篇，最后一篇没有下一篇", () => {
    expect(nextSectionId(ids, "t1s1")).toBe("t1s2");
    expect(nextSectionId(ids, "t4s4")).toBeNull();
    expect(nextSectionId(ids, "missing")).toBeNull();
  });
});

describe("withoutSection", () => {
  it("只清掉这一篇的进度", () => {
    const store = withoutSection(
      {
        ...emptyProgress(),
        lastSectionId: "cam20:t1s1",
        sections: {
          "cam20:t1s1": emptySectionProgress(),
          "cam19:t1s1": emptySectionProgress(),
        },
      },
      "cam20:t1s1",
    );
    expect(store.lastSectionId).toBeNull();
    expect(store.sections["cam20:t1s1"]).toBeUndefined();
    expect(store.sections["cam19:t1s1"]).toBeDefined();
  });
});
