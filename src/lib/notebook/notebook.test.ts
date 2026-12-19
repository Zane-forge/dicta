import { describe, expect, it } from "vitest";
import { NOTEBOOK_STORAGE_KEY, PROGRESS_STORAGE_KEY } from "../../config";
import {
  emptyNotebook,
  firstWrongId,
  groupNotebook,
  hasFirstWrong,
  notePracticeReset,
  putSavedWord,
  putSentence,
  recordWrongs,
  removeEntry,
  restoreEntry,
  supplementWrongs,
  undoSubmission,
  type FirstWrongDraft,
  type NotebookStore,
  type WrongDraft,
} from "./index";
import { loadNotebook, saveNotebook, type NotebookStorage } from "./store";

const now = "2026-12-13T10:00:00.000Z";
const later = "2026-12-13T11:00:00.000Z";

function wrong(overrides: Partial<WrongDraft> = {}): WrongDraft {
  return {
    id: firstWrongId(0, "cam20", "t2s1", "insurance"),
    submissionId: "first:0:cam20:t2s1:22",
    bookId: "cam20",
    sectionId: "t2s1",
    sentenceIndex: 22,
    blankId: "insurance",
    answer: "insurance",
    input: "insurrance",
    errorType: "spelling",
    epoch: 0,
    createdAt: now,
    ...overrides,
  };
}

function first(overrides: Partial<FirstWrongDraft> = {}): FirstWrongDraft {
  return {
    bookId: "cam20",
    sectionId: "t2s1",
    sentenceIndex: 22,
    blankId: "insurance",
    answer: "insurance",
    input: "insurrance",
    errorType: "spelling",
    epoch: 0,
    createdAt: now,
    ...overrides,
  };
}

function memory(initial?: Record<string, string>): NotebookStorage & { dump(): Map<string, string> } {
  const data = new Map<string, string>(Object.entries(initial ?? {}));
  return {
    getItem(key) {
      return data.get(key) ?? null;
    },
    setItem(key, value) {
      data.set(key, value);
    },
    dump() {
      return data;
    },
  };
}

describe("错题本合并与去重", () => {
  it("跨篇把同一个正确答案合成一行，保留两次原始记录", () => {
    const firstPass = recordWrongs(emptyNotebook(), [
      wrong({ answer: "Insurance", input: "insurrance" }),
    ]).store;
    const second = recordWrongs(firstPass, [
      wrong({
        id: firstWrongId(0, "cam20", "t3s1", "insurance"),
        submissionId: "first:0:cam20:t3s1:26",
        sectionId: "t3s1",
        sentenceIndex: 26,
        answer: "insurance",
        input: "insurence",
        createdAt: later,
      }),
    ]).store;
    const grouped = groupNotebook(second);
    expect(grouped.words).toHaveLength(1);
    expect(grouped.words[0]?.wrongCount).toBe(2);
    expect(grouped.words[0]?.entries.map((entry) => entry.input)).toEqual(["insurrance", "insurence"]);
    expect(grouped.words[0]?.savedOnly).toBe(false);
  });

  it("短语不拆开，和其中的单词分开", () => {
    const phrase = recordWrongs(emptyNotebook(), [
      wrong({
        id: firstWrongId(0, "cam20", "t2s1", "claim-for"),
        blankId: "claim-for",
        answer: "claim for",
        input: "claim",
      }),
    ]).store;
    const stored = recordWrongs(phrase, [
      wrong({
        id: firstWrongId(0, "cam19", "t1s2", "claim"),
        submissionId: "first:0:cam19:t1s2:3",
        bookId: "cam19",
        sectionId: "t1s2",
        sentenceIndex: 3,
        blankId: "claim",
        answer: "claim",
        input: "clam",
        createdAt: later,
      }),
    ]).store;
    const keys = groupNotebook(stored).words.map((group) => group.key);
    expect(keys).toEqual(["claim", "claim for"]);
  });

  it("同一次提交重复写入不加次数", () => {
    const once = recordWrongs(emptyNotebook(), [wrong(), wrong({ blankId: "other", id: "wrong-first:0:cam20:t2s1:other", answer: "other" })]);
    const twice = recordWrongs(once.store, [wrong()]);
    expect(once.added).toHaveLength(2);
    expect(twice.added).toHaveLength(0);
    expect(twice.store.entries).toHaveLength(2);
  });

  it("撤销只拿掉这一次新增", () => {
    const older = recordWrongs(emptyNotebook(), [wrong()]).store;
    const newer = recordWrongs(older, [
      wrong({
        id: "wrong-again:again:0:cam20:t2s1:22:1:insurance",
        submissionId: "again:0:cam20:t2s1:22:1",
        input: "insurence",
        createdAt: later,
      }),
    ]).store;
    const undone = undoSubmission(newer, "again:0:cam20:t2s1:22:1");
    expect(undone.entries.map((entry) => entry.submissionId)).toEqual(["first:0:cam20:t2s1:22"]);
  });

  it("补录恢复被撤销的首答，再补一次不加次数", () => {
    const recorded = recordWrongs(emptyNotebook(), [wrong()]).store;
    const undone = undoSubmission(recorded, wrong().submissionId);
    const restored = supplementWrongs(undone, [first()]);
    const again = supplementWrongs(restored.store, [first()]);
    expect(restored.added).toHaveLength(1);
    expect(again.added).toHaveLength(0);
    expect(groupNotebook(again.store).words[0]?.wrongCount).toBe(1);
    expect(hasFirstWrong(again.store, 0, "cam20", "t2s1", "insurance")).toBe(true);
  });

  it("已经自动记下的首答，补录不再计错", () => {
    const recorded = recordWrongs(emptyNotebook(), [wrong()]).store;
    const extra = supplementWrongs(recorded, [first()]);
    expect(extra.added).toHaveLength(0);
    expect(extra.store.entries).toHaveLength(1);
  });

  it("收藏不增加错误次数，取消收藏留下答错记录", () => {
    const savedOnly = putSavedWord(
      emptyNotebook(),
      {
        bookId: "cam18",
        sectionId: "t1s2",
        sentenceIndex: 16,
        blankId: "dedication",
        answer: "dedication",
        input: "dedication",
        epoch: 0,
        createdAt: now,
      },
      true,
    );
    const savedGroup = groupNotebook(savedOnly).words[0];
    expect(savedGroup?.wrongCount).toBe(0);
    expect(savedGroup?.savedOnly).toBe(true);
    const withWrong = recordWrongs(savedOnly, [
      wrong({ answer: "dedication", blankId: "dedication", id: firstWrongId(0, "cam20", "t2s1", "dedication") }),
    ]).store;
    expect(groupNotebook(withWrong).words[0]?.wrongCount).toBe(1);
    const cleared = putSavedWord(
      withWrong,
      {
        bookId: "cam18",
        sectionId: "t1s2",
        sentenceIndex: 16,
        blankId: "dedication",
        answer: "dedication",
        input: "dedication",
        epoch: 0,
        createdAt: later,
      },
      false,
    );
    expect(cleared.entries.map((entry) => entry.kind)).toEqual(["wrong"]);
  });

  it("整句收藏不制造错词", () => {
    const stored = putSentence(
      emptyNotebook(),
      { bookId: "cam20", sectionId: "t1s1", sentenceIndex: 4, epoch: 0, createdAt: now },
      true,
    );
    const grouped = groupNotebook(stored);
    expect(grouped.words).toHaveLength(0);
    expect(grouped.sentences).toHaveLength(1);
    const off = putSentence(
      stored,
      { bookId: "cam20", sectionId: "t1s1", sentenceIndex: 4, epoch: 0, createdAt: later },
      false,
    );
    expect(off.entries).toHaveLength(0);
  });

  it("重练保留记录，新一轮答错另计一次", () => {
    const kept = recordWrongs(emptyNotebook(), [wrong()]).store;
    const reset = notePracticeReset(kept, "cam20", "t2s1");
    expect(reset.entries).toEqual(kept.entries);
    expect(reset.epochs["cam20:t2s1"]).toBe(1);
    const again = recordWrongs(reset, [
      wrong({
        id: firstWrongId(1, "cam20", "t2s1", "insurance"),
        submissionId: "first:1:cam20:t2s1:22",
        epoch: 1,
        createdAt: later,
        input: "insurans",
      }),
    ]).store;
    expect(groupNotebook(again).words[0]?.wrongCount).toBe(2);
    expect(again.entries).toHaveLength(2);
  });

  it("移除一条后可以放回去，另一条还在", () => {
    const firstPass = recordWrongs(emptyNotebook(), [wrong()]).store;
    const stored = recordWrongs(firstPass, [
      wrong({
        id: firstWrongId(0, "cam20", "t3s1", "insurance"),
        submissionId: "first:0:cam20:t3s1:26",
        sectionId: "t3s1",
        createdAt: later,
      }),
    ]).store;
    const removed = removeEntry(stored, firstWrongId(0, "cam20", "t2s1", "insurance"));
    expect(removed.store.entries).toHaveLength(1);
    const restored = restoreEntry(removed.store, removed.removed!);
    expect(groupNotebook(restored).words[0]?.wrongCount).toBe(2);
  });
});

describe("错题本存储", () => {
  it("用独立的键，不覆盖进度", () => {
    const box = memory({ [PROGRESS_STORAGE_KEY]: "{\"lastSectionId\":null,\"sections\":{}}" });
    const store: NotebookStore = recordWrongs(emptyNotebook(), [wrong()]).store;
    expect(saveNotebook(store, box)).toBe(true);
    expect(box.dump().get(PROGRESS_STORAGE_KEY)).toContain("lastSectionId");
    expect(loadNotebook(box).entries).toHaveLength(1);
    expect(box.dump().has(NOTEBOOK_STORAGE_KEY)).toBe(true);
  });

  it("损坏或写入失败时不抛出", () => {
    expect(loadNotebook(memory({ [NOTEBOOK_STORAGE_KEY]: "{" })).entries).toEqual([]);
    const throwing: NotebookStorage = {
      getItem() {
        return null;
      },
      setItem() {
        throw new Error("quota");
      },
    };
    expect(saveNotebook(emptyNotebook(), throwing)).toBe(false);
  });
});
