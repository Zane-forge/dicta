import { describe, expect, it } from "vitest";
import type { Blank, Section, Sentence } from "../../content/types";
import { emptySectionProgress, type SectionProgress } from "../../lib/storage";
import {
  acceptSkipped,
  cancelCountdown,
  changeInput,
  createSession,
  goFillSkipped,
  goNext,
  goPrevious,
  redoSentence,
  revealSentence,
  submitSentence,
} from "./session";
import { deriveView } from "./view";

function blank(id: string, answer: string, start = 0, end = answer.length, kind: Blank["kind"] = "frequent"): Blank {
  return { id, kind, questionNo: kind === "keypoint" ? 1 : null, charStart: start, charEnd: end, answer, accepted: [] };
}

function sentence(index: number, text: string, blanks: Blank[]): Sentence {
  return { index, audio: `audio/t1s1/${String(index).padStart(3, "0")}.mp3`, start: 0, end: 1, text, blanks };
}

function section(sentences: Sentence[]): Section {
  return { id: "t1s1", test: 1, section: 1, title: "The Junction", sentences };
}

function at(progress: SectionProgress, index: number): SectionProgress {
  return { ...progress, currentIndex: index };
}

const now = "2026-12-11T00:00:00.000Z";

describe("submitSentence", () => {
  const lesson = section([
    sentence(0, "Ask for advice.", [blank("advice", "advice", 8, 14)]),
    sentence(1, "The junction.", []),
    sentence(2, "A well-maintained park.", [blank("park", "well-maintained", 2, 17)]),
  ]);

  it("第一次提交只写入 firstResults，答错不倒数", () => {
    const started = createSession(lesson, emptySectionProgress(), "normal");
    const typed = changeInput(started, "advice", "advce").state;
    const submitted = submitSentence(typed, lesson, "normal");
    expect(submitted.state.countdown).toBeNull();
    expect(submitted.state.progress.retryResults).toEqual({});
    expect(submitted.state.progress.firstResults.advice.result.correct).toBe(false);
    expect(submitted.state.progress.firstResults.advice.result.errorType).not.toBeNull();
  });

  it("全对后开始 2 秒倒数，短语空格写法算对", () => {
    const started = createSession(lesson, at(emptySectionProgress(), 2), "normal");
    const typed = changeInput(started, "park", "well maintained").state;
    const submitted = submitSentence(typed, lesson, "normal");
    expect(submitted.state.countdown).toBe(2);
    expect(submitted.state.progress.firstResults.park.result).toEqual({ correct: true, errorType: null });
  });

  it("没提交就下一句不产生成绩", () => {
    const started = createSession(lesson, emptySectionProgress(), "normal");
    const typed = changeInput(started, "advice", "advice").state;
    const moved = goNext(typed, lesson, "normal", now);
    expect(moved.state.progress.currentIndex).toBe(1);
    expect(moved.state.progress.firstResults).toEqual({});
    expect(moved.finished).toBe(false);
  });

  it("重做写入 retryResults，不改首次成绩", () => {
    const started = createSession(lesson, emptySectionProgress(), "normal");
    const first = submitSentence(changeInput(started, "advice", "advce").state, lesson, "normal").state;
    const original = first.progress.firstResults.advice;
    const redone = redoSentence(first, lesson, "normal").state;
    expect(redone.countdown).toBeNull();
    expect(redone.redoing).toBe(true);
    expect(redone.progress.inputs.advice).toBe("");
    const second = submitSentence(changeInput(redone, "advice", "advice").state, lesson, "normal");
    expect(second.state.progress.firstResults.advice).toEqual(original);
    expect(second.state.progress.retryResults.advice.result.correct).toBe(true);
    expect(second.state.countdown).toBe(2);
  });

  it("重听会取消倒数", () => {
    const started = createSession(lesson, emptySectionProgress(), "normal");
    const submitted = submitSentence(changeInput(started, "advice", "advice").state, lesson, "normal").state;
    expect(cancelCountdown(submitted).state.countdown).toBeNull();
    expect(cancelCountdown(submitted).state.progress.firstResults).toEqual(submitted.progress.firstResults);
  });
});

describe("goNext", () => {
  const lesson = section([
    sentence(0, "Ask for advice.", [blank("advice", "advice", 8, 14)]),
    sentence(1, "A quiet road.", [blank("road", "quiet", 2, 7)]),
  ]);

  it("最后一句还有空没填时先提示，去补完回到第一个空", () => {
    const started = createSession(lesson, at(emptySectionProgress(), 1), "normal");
    const prompted = goNext(started, lesson, "normal", now);
    expect(prompted.finished).toBe(false);
    expect(prompted.state.promptSkipped).toBe(true);
    expect(deriveView(lesson, prompted.state, "normal").skippedCount).toBe(2);
    const filled = goFillSkipped(prompted.state, lesson);
    expect(filled.state.promptSkipped).toBe(false);
    expect(filled.state.progress.currentIndex).toBe(0);
  });

  it("直接看成绩把跳过的空记为未作答，已提交的不改", () => {
    const started = createSession(lesson, emptySectionProgress(), "normal");
    const submitted = submitSentence(changeInput(started, "advice", "advice").state, lesson, "normal").state;
    const drafted = changeInput({ ...submitted, progress: at(submitted.progress, 1) }, "road", "hello").state;
    const accepted = acceptSkipped(drafted, lesson, now);
    expect(accepted.finished).toBe(true);
    expect(accepted.state.progress.completedAt).toBe(now);
    expect(accepted.state.progress.firstResults.advice.result.correct).toBe(true);
    expect(accepted.state.progress.firstResults.road).toEqual({
      input: "hello",
      result: { correct: false, errorType: "empty" },
    });
  });

  it("空都提交后进入成绩，并记住完成时间", () => {
    let state = createSession(lesson, emptySectionProgress(), "normal");
    state = submitSentence(changeInput(state, "advice", "advice").state, lesson, "normal").state;
    state = goNext(state, lesson, "normal", now).state;
    state = submitSentence(changeInput(state, "road", "quiet").state, lesson, "normal").state;
    const finished = goNext(state, lesson, "normal", now);
    expect(finished.finished).toBe(true);
    expect(finished.state.progress.completedAt).toBe(now);
  });

  it("第一句不能再往前", () => {
    const started = createSession(lesson, emptySectionProgress(), "normal");
    expect(goPrevious(started, lesson, "normal").state.progress.currentIndex).toBe(0);
  });
});

describe("retry mode", () => {
  const lesson = section([
    sentence(0, "Ask for advice now.", [blank("advice", "advice", 8, 14), blank("now", "now", 15, 18)]),
    sentence(1, "Only listen.", []),
    sentence(2, "A quiet road.", [blank("road", "quiet", 2, 7, "keypoint")]),
  ]);

  function withFirst(): SectionProgress {
    return {
      ...emptySectionProgress(),
      currentIndex: 0,
      completedAt: now,
      firstResults: {
        advice: { input: "advice", result: { correct: true, errorType: null } },
        now: { input: "nw", result: { correct: false, errorType: "misheard" } },
        road: { input: "", result: { correct: false, errorType: "empty" } },
      },
    };
  }

  it("只保留有错的句子和错空，提交写入 retryResults", () => {
    const started = createSession(lesson, withFirst(), "retry");
    expect(started.progress.currentIndex).toBe(0);
    const view = deriveView(lesson, started, "retry");
    expect(view.total).toBe(2);
    expect(view.hiddenBlankIds).toEqual(new Set(["advice"]));
    expect(view.blanks.map((item) => item.blank.id)).toEqual(["now"]);
    const submitted = submitSentence(changeInput(started, "now", "now").state, lesson, "retry");
    expect(submitted.state.progress.firstResults).toEqual(withFirst().firstResults);
    expect(submitted.state.progress.retryResults.now.result.correct).toBe(true);
    expect(submitted.state.progress.completedAt).toBe(now);
  });

  it("重练到最后回到成绩页，不改完成时间", () => {
    const started = createSession(lesson, withFirst(), "retry");
    const onSecond = goNext(started, lesson, "retry", "2099-01-01T00:00:00.000Z");
    expect(onSecond.state.progress.currentIndex).toBe(2);
    const finished = goNext(onSecond.state, lesson, "retry", "2099-01-01T00:00:00.000Z");
    expect(finished.finished).toBe(true);
    expect(finished.state.progress.completedAt).toBe(now);
    expect(finished.state.progress.firstResults.road.result.errorType).toBe("empty");
  });
});

describe("deriveView", () => {
  const lesson = section([
    sentence(0, "Ask for advice.", [blank("advice", "advice", 8, 14)]),
    sentence(1, "The junction.", []),
    sentence(2, "A quiet road.", [blank("road", "quiet", 2, 7)]),
  ]);

  it("已提交是实色，跳过是浅色，仅听句走过算完成", () => {
    const progress = at(emptySectionProgress(), 2);
    progress.firstResults = {
      advice: { input: "advice", result: { correct: true, errorType: null } },
    };
    const view = deriveView(lesson, createSession(lesson, progress, "normal"), "normal");
    expect(view.segments).toEqual(["submitted", "submitted", "remaining"]);
    expect(view.position).toBe(3);
    expect(view.isLast).toBe(true);
    expect(view.canSubmit).toBe(true);
  });

  it("跳过没提交的句子显示浅色", () => {
    const view = deriveView(lesson, createSession(lesson, at(emptySectionProgress(), 2), "normal"), "normal");
    expect(view.segments).toEqual(["skipped", "submitted", "remaining"]);
  });

  it("仅听句点开原文后记住", () => {
    const started = createSession(lesson, at(emptySectionProgress(), 1), "normal");
    const revealed = revealSentence(started).state;
    expect(revealed.progress.revealed).toEqual([1]);
    expect(revealSentence(revealed).state.progress.revealed).toEqual([1]);
    expect(deriveView(lesson, revealed, "normal").revealed).toBe(true);
    expect(deriveView(lesson, revealed, "normal").listenOnly).toBe(true);
    expect(deriveView(lesson, revealed, "normal").canSubmit).toBe(false);
  });

  it("重做本句输入草稿后刷新，恢复为可编辑的重做状态而非锁定首答", () => {
    const progress = at(emptySectionProgress(), 0);
    progress.inputs = { advice: "advise" };
    const submitted = submitSentence(createSession(lesson, progress, "normal"), lesson, "normal").state;
    const redoing = redoSentence(submitted, lesson, "normal").state;
    const drafted = changeInput(redoing, "advice", "advic").state;
    const reloaded = createSession(lesson, drafted.progress, "normal");
    const view = deriveView(lesson, reloaded, "normal");
    expect(reloaded.redoing).toBe(true);
    expect(view.blanks[0]?.editable).toBe(true);
    expect(view.blanks[0]?.value).toBe("advic");
    expect(view.canSubmit).toBe(true);
  });
});

describe("blind mode", () => {
  const lesson = section([
    sentence(0, "Ask for advice.", [blank("advice", "advice", 8, 14)]),
    sentence(1, "Only listen.", []),
    sentence(2, "A quiet road.", [blank("road", "quiet", 2, 7)]),
  ]);
  const later = "2099-01-01T00:00:00.000Z";

  function saved(): SectionProgress {
    return {
      ...at(emptySectionProgress(), 2),
      completedAt: now,
      inputs: { advice: "advice", road: "quiet" },
      firstResults: {
        advice: { input: "advice", result: { correct: true, errorType: null } },
        road: { input: "quiet", result: { correct: true, errorType: null } },
      },
    };
  }

  it("从第一句开始，不改听写答案、成绩和完成时间", () => {
    const progress = saved();
    const started = createSession(lesson, progress, "blind");
    expect(started.progress.currentIndex).toBe(0);
    expect(started.progress.inputs).toEqual(progress.inputs);
    expect(started.progress.firstResults).toEqual(progress.firstResults);
    expect(started.progress.completedAt).toBe(now);
    expect(started.promptSkipped).toBe(false);
    const moved = goNext(started, lesson, "blind", later);
    expect(moved.finished).toBe(false);
    expect(moved.state.progress.currentIndex).toBe(1);
    expect(moved.state.progress.firstResults).toEqual(progress.firstResults);
    expect(moved.state.progress.inputs).toEqual(progress.inputs);
    expect(moved.state.progress.completedAt).toBe(now);
    const back = goPrevious(moved.state, lesson, "blind");
    expect(back.state.progress.currentIndex).toBe(0);
    expect(back.state.progress.completedAt).toBe(now);
    expect(submitSentence(moved.state, lesson, "blind").state).toBe(moved.state);
  });

  it("走完最后一句就结束，不提示漏答，也不写入完成时间", () => {
    const progress = saved();
    let state = createSession(lesson, progress, "blind");
    state = { ...state, promptSkipped: true };
    state = goNext(state, lesson, "blind", later).state;
    expect(state.promptSkipped).toBe(false);
    expect(deriveView(lesson, state, "blind").skippedCount).toBeNull();
    state = goNext(state, lesson, "blind", later).state;
    const finished = goNext(state, lesson, "blind", later);
    expect(finished.finished).toBe(true);
    expect(finished.state.promptSkipped).toBe(false);
    expect(finished.state.progress.currentIndex).toBe(2);
    expect(finished.state.progress.completedAt).toBe(now);
    expect(finished.state.progress.firstResults).toEqual(progress.firstResults);
  });

  it("进度只跟着句序走，提交保持禁用", () => {
    const started = createSession(lesson, emptySectionProgress(), "blind");
    const view = deriveView(lesson, started, "blind");
    expect(view.position).toBe(1);
    expect(view.total).toBe(3);
    expect(view.canSubmit).toBe(false);
    expect(view.segments).toEqual(["remaining", "remaining", "remaining"]);
    const moved = goNext(started, lesson, "blind", later).state;
    const next = deriveView(lesson, moved, "blind");
    expect(next.position).toBe(2);
    expect(next.canSubmit).toBe(false);
    expect(next.segments).toEqual(["submitted", "remaining", "remaining"]);
    expect(next.sentence?.blanks).toEqual([]);
  });
});
