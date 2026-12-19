import { describe, expect, it } from "vitest";
import { emptyNotebook, emptyNotebookLinks, notePracticeReset, putSavedWord, recordWrongs, removeEntry } from "../notebook";
import { emptyPaperActivityStore, gradePaperSubmission, recordPaperAttempt, savePaperDraft } from "../papers/storage";
import type { PaperGroupDetail } from "../papers/content";
import { emptyProgress, emptySectionProgress } from "../storage";
import { linkDeletionKey, mergeLearningSnapshots } from "./merge";
import { emptyLearningSnapshot, sanitizeLearningSnapshot } from "./snapshot";

function makePaperDetail(): PaperGroupDetail {
  return {
    id: "cam20-t1-p1",
    bookId: "cam20",
    bookNumber: 20,
    test: 1,
    part: 1,
    firstQuestion: 1,
    lastQuestion: 2,
    audio: "audio/test.mp3",
    durationSec: 60,
    blocks: [
      {
        kind: "completion",
        instruction: "Write ONE WORD",
        firstQuestion: 1,
        lastQuestion: 2,
        sections: [
          {
            heading: null,
            questions: [
              {
                number: 1,
                before: "Name:",
                after: "",
                answer: "park",
                accepted: [],
                clipStart: 0,
                clipEnd: 5,
                transcript: "park",
                trapDetail: null,
                distractors: [],
              },
              {
                number: 2,
                before: "Day:",
                after: "",
                answer: "monday",
                accepted: [],
                clipStart: 5,
                clipEnd: 10,
                transcript: "monday",
                trapDetail: null,
                distractors: [],
              },
            ],
          },
        ],
      },
    ],
  };
}

describe("learning snapshot merge", () => {
  it("keeps deleted notebook entries deleted when merging with stale device", () => {
    const local = emptyLearningSnapshot();
    const added = recordWrongs(emptyNotebook(), [
      {
        id: "w1",
        submissionId: "s1",
        bookId: "cam20",
        sectionId: "t1s1",
        sentenceIndex: 0,
        blankId: "t1s1-b001",
        answer: "park",
        input: "pork",
        errorType: "spelling",
        epoch: 0,
        createdAt: "2026-12-16T08:00:00.000Z",
      },
    ]);
    const removed = removeEntry(added.store, "w1");
    local.notebook = removed.store;
    local.meta.removedNotebookIds["w1"] = "2026-12-16T09:00:00.000Z";

    const remote = emptyLearningSnapshot();
    remote.notebook = added.store;

    const result = mergeLearningSnapshots(local, remote, "2026-12-16T10:00:00.000Z");
    expect(result.snapshot.notebook.entries).toHaveLength(0);
    expect(result.conflicts).toHaveLength(0);
  });

  it("resurrects entry if re-saved after an earlier deletion", () => {
    const local = emptyLearningSnapshot();
    local.meta.removedLinkKeys[linkDeletionKey("word", "pword-saved:cam20-t1-p1:1")] = "2026-12-16T08:00:00.000Z";

    const remote = emptyLearningSnapshot();
    remote.notebookLinks = {
      ...emptyNotebookLinks(),
      words: [
        {
          id: "pword-saved:cam20-t1-p1:1",
          kind: "saved",
          groupId: "cam20-t1-p1",
          bookId: "cam20",
          bookNumber: 20,
          test: 1,
          part: 1,
          questionNumber: 1,
          attemptId: null,
          answer: "park",
          input: "",
          errorType: null,
          createdAt: "2026-12-16T09:30:00.000Z",
        },
      ],
    };

    const result = mergeLearningSnapshots(local, remote, "2026-12-16T10:00:00.000Z");
    expect(result.snapshot.notebookLinks.words).toHaveLength(1);
  });

  it("respects whole-section reset over older remote progress and preserves epoch max", () => {
    const local = emptyLearningSnapshot();
    local.progress = emptyProgress();
    local.meta.sections["cam20:t1s1"] = {
      updatedAt: "2026-12-16T09:00:00.000Z",
      resetAt: "2026-12-16T09:00:00.000Z",
    };
    local.notebook = notePracticeReset(emptyNotebook(), "cam20", "t1s1");

    const remote = emptyLearningSnapshot();
    remote.progress = {
      lastSectionId: "cam20:t1s1",
      sections: {
        "cam20:t1s1": {
          ...emptySectionProgress(),
          currentIndex: 5,
          completedAt: "2026-12-16T08:00:00.000Z",
        },
      },
    };
    remote.meta.sections["cam20:t1s1"] = { updatedAt: "2026-12-16T08:00:00.000Z" };

    const result = mergeLearningSnapshots(local, remote, "2026-12-16T10:00:00.000Z");
    expect(result.snapshot.progress.sections["cam20:t1s1"]).toBeUndefined();
    expect(result.snapshot.notebook.epochs["cam20:t1s1"]).toBe(1);
  });

  it("is idempotent when importing the same guest snapshot twice", () => {
    const account = emptyLearningSnapshot();
    const guest = emptyLearningSnapshot();
    guest.notebook = putSavedWord(
      emptyNotebook(),
      {
        bookId: "cam20",
        sectionId: "t1s1",
        sentenceIndex: 0,
        blankId: "t1s1-b001",
        answer: "park",
        input: "park",
        epoch: 0,
        createdAt: "2026-12-16T08:00:00.000Z",
      },
      true,
    );

    const first = mergeLearningSnapshots(account, guest, "2026-12-16T10:00:00.000Z");
    const second = mergeLearningSnapshots(first.snapshot, guest, "2026-12-16T10:05:00.000Z");
    expect(second.snapshot.notebook.entries).toHaveLength(1);
  });

  it("keeps the listening stamp on its own attempt when merging either device's history", () => {
    const detail = makePaperDetail();
    const first = gradePaperSubmission(detail, {}, 0);
    const second = gradePaperSubmission(detail, {}, 1);
    const local = emptyLearningSnapshot();
    const remote = emptyLearningSnapshot();
    const stampedAt = "2026-12-14T15:59:00.000Z";
    local.paperActivity.attempts = [{ ...first, stamped: true, stampedAt: "2026-12-15T08:00:00.000Z" }, second];
    remote.paperActivity.attempts = [{ ...first, stamped: true, stampedAt }];
    for (const [a, b] of [[local, remote], [remote, local]] as const) {
      const merged = mergeLearningSnapshots(a, b, first.submittedAt);
      const saved = sanitizeLearningSnapshot(merged.snapshot)!.paperActivity.attempts;
      expect(saved.find(item => item.id === first.id)?.stampedAt).toBe(stampedAt);
      expect(saved.find(item => item.id === second.id)?.stamped).toBeUndefined();
    }
  });

  it("clears stale draft when another device already submitted the paper", () => {
    const detail = makePaperDetail();
    const local = emptyLearningSnapshot();
    local.paperActivity = savePaperDraft(
      emptyPaperActivityStore(),
      detail.id,
      { "1": "park" },
      [1, 2],
      10,
      new Date("2026-12-16T08:00:00.000Z"),
    );

    const remote = emptyLearningSnapshot();
    const attempt = gradePaperSubmission(detail, { "1": "park", "2": "monday" }, 0, new Date("2026-12-16T09:00:00.000Z"));
    remote.paperActivity = recordPaperAttempt(emptyPaperActivityStore(), attempt);

    const result = mergeLearningSnapshots(local, remote, "2026-12-16T10:00:00.000Z");
    expect(result.snapshot.paperActivity.attempts).toHaveLength(1);
    expect(result.snapshot.paperActivity.drafts[detail.id]).toBeUndefined();
    expect(result.conflicts).toHaveLength(0);
  });

  it("detects and preserves both sides on conflicting paper drafts or dictation firstResults", () => {
    const detail = makePaperDetail();
    const local = emptyLearningSnapshot();
    local.paperActivity = savePaperDraft(
      emptyPaperActivityStore(),
      detail.id,
      { "1": "park" },
      [1, 2],
      10,
      new Date("2026-12-16T09:30:00.000Z"),
    );
    local.progress = {
      lastSectionId: "cam20:t1s1",
      sections: {
        "cam20:t1s1": {
          ...emptySectionProgress(),
          firstResults: {
            "t1s1-b001": { input: "park", result: { correct: true, errorType: null } },
          },
        },
      },
    };
    local.meta.sections["cam20:t1s1"] = { updatedAt: "2026-12-16T09:30:00.000Z" };

    const remote = emptyLearningSnapshot();
    remote.paperActivity = savePaperDraft(
      emptyPaperActivityStore(),
      detail.id,
      { "1": "bark" },
      [1, 2],
      12,
      new Date("2026-12-16T09:00:00.000Z"),
    );
    remote.progress = {
      lastSectionId: "cam20:t1s1",
      sections: {
        "cam20:t1s1": {
          ...emptySectionProgress(),
          firstResults: {
            "t1s1-b001": { input: "pork", result: { correct: false, errorType: "spelling" } },
          },
        },
      },
    };
    remote.meta.sections["cam20:t1s1"] = { updatedAt: "2026-12-16T09:00:00.000Z" };

    const result = mergeLearningSnapshots(local, remote, "2026-12-16T10:00:00.000Z");
    expect(result.conflicts).toHaveLength(2);
    expect(result.snapshot.paperActivity.drafts[detail.id]?.answers["1"]).toBe("park");
    expect(sanitizeLearningSnapshot(result.snapshot)).not.toBeNull();
  });

  it("detects unsubmitted dictation inputs conflict and preserves both sides", () => {
    const local = emptyLearningSnapshot();
    local.progress = {
      lastSectionId: "cam20:t1s1",
      sections: {
        "cam20:t1s1": { ...emptySectionProgress(), inputs: { "t1s1-b001": "apple" } },
      },
    };
    local.meta.sections["cam20:t1s1"] = { updatedAt: "2026-12-16T09:30:00.000Z" };

    const remote = emptyLearningSnapshot();
    remote.progress = {
      lastSectionId: "cam20:t1s1",
      sections: {
        "cam20:t1s1": { ...emptySectionProgress(), inputs: { "t1s1-b001": "banana" } },
      },
    };
    remote.meta.sections["cam20:t1s1"] = { updatedAt: "2026-12-16T09:00:00.000Z" };

    const result = mergeLearningSnapshots(local, remote, "2026-12-16T10:00:00.000Z");
    expect(result.conflicts).toHaveLength(1);
    expect(result.conflicts[0]?.kind).toBe("dictation_section");
    expect(result.snapshot.progress.sections["cam20:t1s1"]?.inputs["t1s1-b001"]).toBe("apple");
  });

  it("never resurrects stale epoch=0 dictation progress after another device increased epoch, even with newer timestamp", () => {
    const local = emptyLearningSnapshot();
    local.notebook = notePracticeReset(emptyNotebook(), "cam20", "t1s1");
    local.meta.sections["cam20:t1s1"] = {
      updatedAt: "2026-12-16T09:00:00.000Z",
      resetAt: "2026-12-16T09:00:00.000Z",
      epoch: 1,
    };

    const remoteStale = emptyLearningSnapshot();
    remoteStale.progress = {
      lastSectionId: "cam20:t1s1",
      sections: {
        "cam20:t1s1": {
          ...emptySectionProgress(),
          currentIndex: 4,
          firstResults: { "t1s1-b001": { input: "park", result: { correct: true, errorType: null } } },
        },
      },
    };
    remoteStale.meta.sections["cam20:t1s1"] = {
      updatedAt: "2026-12-16T09:05:00.000Z",
      epoch: 0,
    };

    const result = mergeLearningSnapshots(local, remoteStale, "2026-12-16T10:00:00.000Z");
    expect(result.snapshot.progress.sections["cam20:t1s1"]).toBeUndefined();
    expect(result.snapshot.notebook.epochs["cam20:t1s1"]).toBe(1);
  });
});
