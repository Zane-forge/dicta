import { describe, expect, it } from "vitest";
import type { Blank, Section, Sentence } from "../../content/types";
import { emptyNotebook, groupNotebook, notePracticeReset, recordWrongs } from "../../lib/notebook";
import { emptySectionProgress } from "../../lib/storage";
import { changeInput, createSession, goNext, redoSentence, submitSentence } from "../practice/session";
import { captureWrongDrafts } from "./capture";

function blank(id: string, answer: string, start = 0, end = answer.length): Blank {
  return { id, kind: "frequent", questionNo: null, charStart: start, charEnd: end, answer, accepted: [] };
}

function sentence(index: number, text: string, blanks: Blank[]): Sentence {
  return { index, audio: `audio/t2s1/${String(index).padStart(3, "0")}.mp3`, start: 0, end: 1, text, blanks };
}

function section(sentences: Sentence[], id = "t2s1"): Section {
  return { id, test: 2, section: 1, title: "Insurance", sentences };
}

const now = "2026-12-13T10:00:00.000Z";
const lesson = section([
  sentence(22, "You can claim for the insurance too.", [
    blank("claim", "claim for", 8, 17),
    blank("insurance", "insurance", 22, 31),
  ]),
  sentence(23, "Next line.", [blank("next", "next", 0, 4)]),
]);

describe("从一次提交收录错词", () => {
  it("一句里写错和空着提交的都收，未作答单独一条", () => {
    const started = createSession(lesson, emptySectionProgress(), "normal");
    const typed = changeInput(changeInput(started, "claim", "claim").state, "insurance", "").state;
    const submitted = submitSentence(typed, lesson, "normal");
    const drafts = captureWrongDrafts({
      before: typed,
      after: submitted.state,
      section: lesson,
      mode: "normal",
      bookId: "cam20",
      store: emptyNotebook(),
      now,
    });
    expect(drafts.map((item) => [item.blankId, item.errorType, item.input])).toEqual([
      ["claim", "wordCount", "claim"],
      ["insurance", "empty", ""],
    ]);
    expect(drafts[0]?.answer).toBe("claim for");
    expect(drafts.every((item) => item.submissionId === drafts[0]?.submissionId)).toBe(true);
  });

  it("没提交就翻页、以及重复触发同一次提交，都不加次数", () => {
    const started = createSession(lesson, emptySectionProgress(), "normal");
    const typed = changeInput(changeInput(started, "claim", "").state, "insurance", "insurrance").state;
    const moved = goNext(typed, lesson, "normal", now);
    expect(
      captureWrongDrafts({
        before: typed,
        after: moved.state,
        section: lesson,
        mode: "normal",
        bookId: "cam20",
        store: emptyNotebook(),
        now,
      }),
    ).toEqual([]);

    const submitted = submitSentence(typed, lesson, "normal");
    const drafts = captureWrongDrafts({
      before: typed,
      after: submitted.state,
      section: lesson,
      mode: "normal",
      bookId: "cam20",
      store: emptyNotebook(),
      now,
    });
    const stored = recordWrongs(emptyNotebook(), drafts).store;
    const replay = submitSentence(submitted.state, lesson, "normal");
    const again = captureWrongDrafts({
      before: submitted.state,
      after: replay.state,
      section: lesson,
      mode: "normal",
      bookId: "cam20",
      store: stored,
      now,
    });
    expect(again).toEqual([]);
    expect(recordWrongs(stored, drafts).added).toHaveLength(0);
    expect(groupNotebook(stored).words[0]?.wrongCount).toBe(1);
  });

  it("重做后再答错算新的一次", () => {
    const started = createSession(lesson, emptySectionProgress(), "normal");
    const typed = changeInput(changeInput(started, "claim", "claim for").state, "insurance", "insurrance").state;
    const submitted = submitSentence(typed, lesson, "normal");
    const first = captureWrongDrafts({
      before: typed,
      after: submitted.state,
      section: lesson,
      mode: "normal",
      bookId: "cam20",
      store: emptyNotebook(),
      now,
    });
    const stored = recordWrongs(emptyNotebook(), first).store;
    const redone = redoSentence(submitted.state, lesson, "normal").state;
    const retyped = changeInput(changeInput(redone, "claim", "claim for").state, "insurance", "insurrance").state;
    const secondSubmit = submitSentence(retyped, lesson, "normal");
    const second = captureWrongDrafts({
      before: retyped,
      after: secondSubmit.state,
      section: lesson,
      mode: "normal",
      bookId: "cam20",
      store: stored,
      now: "2026-12-13T12:00:00.000Z",
    });
    const merged = recordWrongs(stored, second).store;
    expect(second).toHaveLength(1);
    expect(groupNotebook(merged).words[0]?.wrongCount).toBe(2);
    expect(merged.entries.map((entry) => entry.input)).toEqual(["insurrance", "insurrance"]);
  });

  it("重练后的新一轮首次答错另计，旧记录还在", () => {
    const started = createSession(lesson, emptySectionProgress(), "normal");
    const typed = changeInput(changeInput(started, "claim", "claim for").state, "insurance", "insurrance").state;
    const submitted = submitSentence(typed, lesson, "normal");
    const first = captureWrongDrafts({
      before: typed,
      after: submitted.state,
      section: lesson,
      mode: "normal",
      bookId: "cam20",
      store: emptyNotebook(),
      now,
    });
    const kept = notePracticeReset(recordWrongs(emptyNotebook(), first).store, "cam20", "t2s1");
    const fresh = createSession(lesson, emptySectionProgress(), "normal");
    const retyped = changeInput(changeInput(fresh, "claim", "claim for").state, "insurance", "insurans").state;
    const resubmitted = submitSentence(retyped, lesson, "normal");
    const next = captureWrongDrafts({
      before: retyped,
      after: resubmitted.state,
      section: lesson,
      mode: "normal",
      bookId: "cam20",
      store: kept,
      now: "2026-12-13T12:00:00.000Z",
    });
    const merged = recordWrongs(kept, next).store;
    expect(merged.entries).toHaveLength(2);
    expect(groupNotebook(merged).words[0]?.wrongCount).toBe(2);
  });
});
