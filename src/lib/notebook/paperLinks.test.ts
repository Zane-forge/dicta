import { describe, expect, it } from "vitest";
import cam20T2S1 from "../../../public/content/cam20/t2s1.json";
import cam20T3S1 from "../../../public/content/cam20/t3s1.json";
import cam20T3P1 from "../../../public/content/papers/cam20/cam20-t3-p1-q1-10.json";
import cam20T1P2 from "../../../public/content/papers/cam20/cam20-t1-p2-q11-20.json";
import type { Section } from "../../content/types";
import type { PaperGroupDetail } from "../papers/content";
import { emptyPaperActivityStore, gradePaperSubmission, recordPaperAttempt, savePaperDraft } from "../papers/storage";
import {
  confirmPaperSpellingWrong,
  derivePaperItems,
  deriveSentenceItems,
  deriveWordItems,
  emptyNotebook,
  emptyNotebookLinks,
  loadNotebookLinks,
  matchPaperToIntensiveSentence,
  paperAttemptRecordId,
  paperQuestionKey,
  parseNotebook,
  recordNotebookRedo,
  recordWrongs,
  removePaperAttemptRecord,
  restoreLinkAction,
  saveNotebookLinks,
  setPaperSentenceSaved,
  setPaperWordSaved,
  setSavedPaperQuestion,
  type NotebookStorage,
} from "./index";

function memoryStorage(initial: Record<string, string> = {}): NotebookStorage {
  const data = new Map(Object.entries(initial));
  return {
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => {
      data.set(key, value);
    },
  };
}

const T2S1 = cam20T2S1 as unknown as Section;
const T3S1 = cam20T3S1 as unknown as Section;
const P31 = cam20T3P1 as unknown as PaperGroupDetail;
const P12 = cam20T1P2 as unknown as PaperGroupDetail;

const SOURCES = {
  sections: new Map<string, Section>([
    ["cam20:t2s1", T2S1],
    ["cam20:t3s1", T3S1],
  ]),
  papers: new Map<string, PaperGroupDetail>([
    [P31.id, P31],
    [P12.id, P12],
  ]),
};

describe("notebook cross-source links, derivation, and audio matching", () => {
  it("merges intensive + paper spelling wrong on real Cam 20 insurance, filters before counting, and deduplicates", () => {
    // 1. 兼容旧 dicta-notebook-v1 数据：剑雅 20 Test 2 第 1 篇第 23 句（index 22）拼错 insurance
    const legacy = parseNotebook({
      version: 1,
      epochs: {},
      entries: [
        {
          id: "wrong-first:0:cam20:t2s1:t2s1-b030",
          submissionId: "first:0:cam20:t2s1:22",
          kind: "wrong",
          bookId: "cam20",
          sectionId: "t2s1",
          sentenceIndex: 22,
          blankId: "t2s1-b030",
          answer: "insurance",
          input: "insurence",
          errorType: "spelling",
          epoch: 0,
          createdAt: "2026-12-14T10:00:00+08:00",
        },
      ],
    });
    expect(legacy).not.toBeNull();

    // 2. 真题 Test 3 Part 1 第 7 题拼错并确认关联（重复确认同一 attemptId 不重复计次）
    let links = emptyNotebookLinks();
    const draft = {
      groupId: P31.id,
      bookId: "cam20",
      bookNumber: 20,
      test: 3,
      part: 1,
      questionNumber: 7,
      attemptId: "cam20-t3-p1-q1-10-a1-1000",
      answer: "insurance",
      input: "insurrance",
      createdAt: "2026-12-14T11:00:00+08:00",
    };
    links = confirmPaperSpellingWrong(links, draft);
    links = confirmPaperSpellingWrong(links, draft);
    expect(links.words).toHaveLength(1);

    // 全部来源：一个词条、两次错误、两条独立音频记录
    const allWords = deriveWordItems({
      notebook: legacy!,
      links,
      sources: SOURCES,
      sourceFilter: "all",
      query: "",
    });
    expect(allWords).toHaveLength(1);
    expect(allWords[0]?.answer).toBe("insurance");
    expect(allWords[0]?.wrongCount).toBe(2);
    expect(allWords[0]?.occurrences).toHaveLength(2);
    expect(allWords[0]?.occurrences[0]?.clip?.src).toContain("/content/cam20/audio/t2s1/");
    // 真题 Q7 精确匹配到 t3s1 第 26 句精听音频
    expect(allWords[0]?.occurrences[1]?.clip?.src).toContain("/content/cam20/audio/t3s1/026.mp3");

    // 筛选「真题」后：先筛选再计数 -> 只剩 1 次错误、1 条记录
    const paperOnly = deriveWordItems({
      notebook: legacy!,
      links,
      sources: SOURCES,
      sourceFilter: "paper",
      query: "",
    });
    expect(paperOnly).toHaveLength(1);
    expect(paperOnly[0]?.wrongCount).toBe(1);
    expect(paperOnly[0]?.occurrences).toHaveLength(1);
    expect(paperOnly[0]?.occurrences[0]?.source).toBe("paper");
  });

  it("keeps manual word save non-error and un-saving preserves real confirmed wrong records", () => {
    let links = emptyNotebookLinks();
    const base = {
      groupId: P31.id,
      bookId: "cam20",
      bookNumber: 20,
      test: 3,
      part: 1,
      questionNumber: 7,
      attemptId: "att-1",
      answer: "insurance",
      input: "insurance",
      createdAt: "2026-12-14T12:00:00+08:00",
    };
    links = setPaperWordSaved(links, base, true);
    const savedOnly = deriveWordItems({
      notebook: emptyNotebook(),
      links,
      sources: SOURCES,
      sourceFilter: "all",
      query: "",
    });
    expect(savedOnly[0]?.wrongCount).toBe(0);
    expect(savedOnly[0]?.savedOnly).toBe(true);

    // 再确认一条真实拼写错词，然后取消收藏：只删收藏，不删错词
    links = confirmPaperSpellingWrong(links, { ...base, attemptId: "att-2", input: "insurrance" });
    links = setPaperWordSaved(links, base, false);
    const afterUnsave = deriveWordItems({
      notebook: emptyNotebook(),
      links,
      sources: SOURCES,
      sourceFilter: "all",
      query: "",
    });
    expect(afterUnsave[0]?.wrongCount).toBe(1);
    expect(afterUnsave[0]?.occurrences).toHaveLength(1);
  });

  it("ignores paper drafts, captures official wrongs/partials/unanswered, supports redo mastery & remove/undo tombstones", () => {
    const now = new Date("2026-12-14T14:00:00+08:00");
    // 草稿绝不入本
    let activity = savePaperDraft(emptyPaperActivityStore(), P31.id, { "7": "insurrance" }, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 10, now);
    expect(
      derivePaperItems({ activity, links: emptyNotebookLinks(), sources: SOURCES, kindFilter: "all", query: "" }),
    ).toHaveLength(0);

    // 正式交卷：Q7 拼错，Q8 未答，其余答对；同时交一份含多选/单选的 P12
    const attemptP31 = gradePaperSubmission(
      P31,
      { "1": "239", "2": "modern", "3": "lamp", "4": "Aaron", "5": "damage", "6": "electronic", "7": "insurrance", "8": "", "9": "app", "10": "exchanges" },
      0,
      now,
    );
    activity = recordPaperAttempt(activity, attemptP31);

    // 收藏答对的 Q1（没把握的题）
    let links = setSavedPaperQuestion(
      emptyNotebookLinks(),
      { groupId: P31.id, bookId: "cam20", bookNumber: 20, test: 3, part: 1, questionNumbers: [1], createdAt: "2026-12-14T14:05:00+08:00" },
      true,
    );

    const items = derivePaperItems({ activity, links, sources: SOURCES, kindFilter: "all", query: "" });
    expect(items.map((i) => i.numbers[0]).sort((a, b) => a - b)).toEqual([1, 7, 8]);
    const q7 = items.find((i) => i.numbers[0] === 7)!;
    const q8 = items.find((i) => i.numbers[0] === 8)!;
    const q1 = items.find((i) => i.numbers[0] === 1)!;
    expect(q7.latestStatus).toBe("spelling");
    expect(q8.latestStatus).toBe("unanswered");
    expect(q1.bookmarked).toBe(true);
    expect(q1.wrongCount).toBe(0);

    // 独立重做 Q7 答对 -> 标已答对并保留历史；再重做答错 -> 追加记录且取消已答对
    const q7Key = paperQuestionKey(P31.id, [7]);
    links = recordNotebookRedo(links, {
      id: "redo-1",
      targetType: "paper",
      targetKey: q7Key,
      correct: true,
      input: "insurance",
      errorType: null,
      createdAt: "2026-12-14T15:00:00+08:00",
    });
    let afterRedo = derivePaperItems({ activity, links, sources: SOURCES, kindFilter: "all", query: "" }).find((i) => i.questionKey === q7Key)!;
    expect(afterRedo.mastered).toBe(true);
    expect(afterRedo.history).toHaveLength(2);

    links = recordNotebookRedo(links, {
      id: "redo-2",
      targetType: "paper",
      targetKey: q7Key,
      correct: false,
      input: "insurence",
      errorType: "spelling",
      createdAt: "2026-12-14T16:00:00+08:00",
    });
    afterRedo = derivePaperItems({ activity, links, sources: SOURCES, kindFilter: "all", query: "" }).find((i) => i.questionKey === q7Key)!;
    expect(afterRedo.mastered).toBe(false);
    expect(afterRedo.history).toHaveLength(3);

    // 移除官方提交的 Q8 记录 -> 重读 activity 也不会恢复；撤销后恢复
    const q8Tombstone = paperAttemptRecordId(attemptP31.id, paperQuestionKey(P31.id, [8]));
    const removed = removePaperAttemptRecord(links, q8Tombstone);
    expect(
      derivePaperItems({ activity, links: removed.store, sources: SOURCES, kindFilter: "all", query: "" }).some((i) => i.numbers[0] === 8),
    ).toBe(false);
    const restored = restoreLinkAction(removed.store, removed.undo!);
    expect(
      derivePaperItems({ activity, links: restored, sources: SOURCES, kindFilter: "all", query: "" }).some((i) => i.numbers[0] === 8),
    ).toBe(true);
  });

  it("validates strict cross-source audio matching and falls back to paper excerpt on time mismatch or ambiguity", () => {
    // 1. 正常匹配：Cam 20 T3 P1 Q7 -> T3S1 sentence 26
    const ok = matchPaperToIntensiveSentence(T3S1, {
      test: 3,
      part: 1,
      questionNumbers: [7],
      answer: "insurance",
      transcript: "you have to take out insurance on the furniture and you need to organize that yourself",
      clipStart: 321.74,
      clipEnd: 327.54,
    });
    expect(ok?.sentence.index).toBe(26);

    // 2. 时间范围不符 -> 返回 null
    const badTime = matchPaperToIntensiveSentence(T3S1, {
      test: 3,
      part: 1,
      questionNumbers: [7],
      answer: "insurance",
      transcript: "you have to take out insurance on the furniture",
      clipStart: 10,
      clipEnd: 20,
    });
    expect(badTime).toBeNull();

    // 3. 缺失对应精听 Section 时，真题收藏句自动回退为「原题片段」与区间音频
    const links = setPaperSentenceSaved(
      emptyNotebookLinks(),
      { groupId: P12.id, bookId: "cam20", bookNumber: 20, test: 1, part: 2, questionNumbers: [11], createdAt: "2026-12-14T17:00:00+08:00" },
      true,
    );
    const sentences = deriveSentenceItems({
      notebook: emptyNotebook(),
      links,
      sources: SOURCES, // 没有加载 cam20:t1s2
      sourceFilter: "all",
      query: "",
    });
    expect(sentences).toHaveLength(1);
    expect(sentences[0]?.isExcerpt).toBe(true);
    expect(sentences[0]?.clip?.startSec).toBeDefined();
    expect(sentences[0]?.clip?.endSec).toBeDefined();
  });

  it("persists and reloads NotebookLinksStore cleanly and ignores corrupt data", () => {
    const storage = memoryStorage();
    let store = confirmPaperSpellingWrong(emptyNotebookLinks(), {
      groupId: P31.id,
      bookId: "cam20",
      bookNumber: 20,
      test: 3,
      part: 1,
      questionNumber: 7,
      attemptId: "a1",
      answer: "insurance",
      input: "insurrance",
      createdAt: "2026-12-14T18:00:00+08:00",
    });
    store = recordWrongs(emptyNotebook(), []).added.length === 0 ? store : store;
    expect(saveNotebookLinks(store, storage)).toBe(true);
    expect(loadNotebookLinks(storage).words).toHaveLength(1);

    const broken = memoryStorage({ "dicta-notebook-links-v1": "{bad-json" });
    expect(loadNotebookLinks(broken)).toEqual(emptyNotebookLinks());
  });
});
