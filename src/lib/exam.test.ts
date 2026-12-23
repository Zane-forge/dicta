import { describe, expect, it } from "vitest";
import { parseSection } from "../content/loader";
import { createSession } from "../features/practice/session";
import {
  examOfBookId,
  formatBookTitle,
  formatCompactPaperOriginLabel,
  formatIntensiveOriginLabel,
  formatPaperOriginLabel,
  formatPartLabel,
  formatTestLabel,
  parseCetBookMeta,
  readExam,
  writeExam,
} from "./exam";
import { deriveSentenceItems, emptyNotebook, emptyNotebookLinks, extractPaperQuestionSnapshot, setPaperSentenceSaved } from "./notebook";
import { bookIdFromGroupId, isPaperGroupDetail, type PaperGroupDetail } from "./papers/content";
import { defaultPaperBrowse, parsePaperBrowse, readPaperBrowse, writePaperBrowse } from "./papers/preference";
import { buildPaperScreen } from "./papers/screen";
import type { QuestionGroup } from "./papers/types";
import { emptySectionProgress } from "./storage";

function memoryStorage() {
  const map = new Map<string, string>();
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => {
      map.set(key, value);
    },
  };
}

describe("exam helpers & formatting", () => {
  it("infers exam from bookId and parses CET metadata", () => {
    expect(examOfBookId("cam20")).toBe("ielts");
    expect(examOfBookId("cet4y202606")).toBe("cet4");
    expect(examOfBookId("cet6y202606")).toBe("cet6");
    expect(parseCetBookMeta({ bookId: "cet4y202606" })).toEqual({ exam: "cet4", year: 2026, month: 6 });
    expect(parseCetBookMeta({ bookId: "cam20", bookNumber: 20 })).toBeNull();
  });

  it("formats CET titles without leaking IELTS naming", () => {
    const cet4 = { bookId: "cet4y202606", bookNumber: 202606, exam: "cet4" as const, year: 2026, month: 6 };
    const cet6 = { bookId: "cet6y202606", bookNumber: 202606, exam: "cet6" as const, year: 2026, month: 6 };

    expect(formatBookTitle(cet4)).toBe("2026 年 6 月四级");
    expect(formatBookTitle(cet6)).toBe("2026 年 6 月六级");
    expect(formatTestLabel(cet4, 2)).toBe("第 2 套");
    expect(formatPartLabel(cet4, 1)).toBe("Section A · 短篇新闻");
    expect(formatPartLabel(cet6, 3)).toBe("Section C · 讲座与报道");
    expect(formatPaperOriginLabel(cet4, 2, 1, 1)).toBe("2026 年 6 月四级 · 第 2 套 · Section A · 第 1 题");
    expect(formatCompactPaperOriginLabel(cet4, 2, 1, 1)).toBe("2026.06 四级 · 套2 · Sec A · 第 1 题");
    expect(formatCompactPaperOriginLabel({ bookId: "cam20", bookNumber: 20 }, 1, 4, 31)).toBe("剑雅 20 · Test 1 · Part 4 · 第 31 题");
    expect(formatIntensiveOriginLabel(cet6, 2, 3, 5)).toBe("2026 年 6 月六级 · 第 2 套 · Section C · 第 5 句");
  });

  it("persists exam choice and per-exam paper browse preference", () => {
    const store = memoryStorage();
    expect(readExam(store)).toBe("cet4");
    writeExam("ielts", store);
    expect(readExam(store)).toBe("ielts");

    expect(defaultPaperBrowse("ielts").type.kind).toBe("completion");
    expect(defaultPaperBrowse("cet4").type.kind).toBe("choice");

    writePaperBrowse({ mode: "type", type: { kind: "choice", part: 2 }, book: { bookId: "cet4y202606", test: 2, page: 1 } }, store, "cet4");
    expect(readPaperBrowse(store, "cet4").mode).toBe("type");
    expect(readPaperBrowse(store, "ielts").mode).toBe("book");
    expect(parsePaperBrowse(JSON.stringify({ mode: "type", type: { kind: "completion", part: 1 }, book: {} }), "cet6").type.kind).toBe("choice");
  });
});

describe("CET paper contracts, screen, and explicit sentenceRefs", () => {
  it("resolves bookId for both cam and cet group IDs", () => {
    expect(bookIdFromGroupId("cam20-t1-p1-q1-10")).toBe("cam20");
    expect(bookIdFromGroupId("cet4y202606-t2-p1-q1-7")).toBe("cet4y202606");
    expect(bookIdFromGroupId("cet6y202606-t2-p3-q16-25")).toBe("cet6y202606");
  });

  it("validates CET spoken choice blocks with passageAudio and sentenceRefs", () => {
    const detail: PaperGroupDetail = {
      id: "cet4y202606-t2-p1-q1-7",
      bookId: "cet4y202606",
      bookNumber: 202606,
      exam: "cet4",
      year: 2026,
      month: 6,
      variant: 2,
      materialType: "news",
      test: 2,
      part: 1,
      firstQuestion: 1,
      lastQuestion: 2,
      audio: "cet4y202606/audio/cet4y202606-t2-p1.mp3",
      durationSec: 120,
      blocks: [
        {
          kind: "choice",
          firstQuestion: 1,
          lastQuestion: 2,
          instruction: "News Report 1 · Questions 1–2",
          promptDisplay: "spoken",
          passageAudio: { start: 0, end: 115 },
          questions: [
            {
              numbers: [1],
              selectCount: 1,
              prompt: "What does the news report say?",
              options: [
                { key: "A", text: "Option A." },
                { key: "B", text: "Option B." },
                { key: "C", text: "Option C." },
                { key: "D", text: "Option D." },
              ],
              answers: ["A"],
              clipStart: 2.3,
              clipEnd: 19.3,
              clips: [{ label: "答案依据", start: 2.3, end: 19.3 }],
              transcript: "Nancy Gifford spent 102 years living in her house.",
              trapDetail: null,
              distractors: [],
              sentenceRefs: [{ bookId: "cet4y202606", sectionId: "t2s1", sentenceIndex: 1 }],
            },
          ],
        },
      ],
    };

    expect(isPaperGroupDetail(detail)).toBe(true);

    const snapshot = extractPaperQuestionSnapshot(detail, [1]);
    expect(snapshot?.promptDisplay).toBe("spoken");
    expect(snapshot?.passageClip).toEqual({
      id: "cet4y202606-t2-p1-q1-7:1:passage",
      src: "/content/papers/cet4y202606/audio/cet4y202606-t2-p1.mp3",
      startSec: 0,
      endSec: 115,
      label: "重听整篇",
    });

    const section = parseSection({
      id: "t2s1",
      test: 2,
      section: 1,
      title: "Section A · 短篇新闻",
      sentences: [
        { index: 0, audio: "audio/t2s1/000.mp3", start: 2.4, end: 8.1, text: "First sentence.", blanks: [] },
        {
          index: 1,
          audio: "audio/t2s1/001.mp3",
          start: 9.1,
          end: 19.2,
          text: "Nancy Gifford spent 102 years living in her house.",
          blanks: [],
        },
      ],
    });
    expect(section).not.toBeNull();

    const links = setPaperSentenceSaved(
      emptyNotebookLinks(),
      {
        groupId: detail.id,
        bookId: detail.bookId,
        bookNumber: detail.bookNumber,
        test: 2,
        part: 1,
        questionNumbers: [1],
        createdAt: "2026-12-15T10:00:00+08:00",
      },
      true,
    );
    const sentences = deriveSentenceItems({
      notebook: emptyNotebook(),
      links,
      sources: {
        sections: new Map([["cet4y202606:t2s1", section!]]),
        papers: new Map([[detail.id, detail]]),
      },
      sourceFilter: "paper",
      query: "",
    });
    expect(sentences).toHaveLength(1);
    expect(sentences[0]?.isExcerpt).toBe(false);
    expect(sentences[0]?.clip?.src).toBe("/content/cet4y202606/audio/t2s1/001.mp3");
    expect(sentences[0]?.locationLabel).toBe("2026 年 6 月四级 · 第 2 套 · Section A · 第 1 题");
  });

  it("builds CET paper screen with exam-scoped labels and progress", () => {
    const groups: QuestionGroup[] = [
      {
        id: "cet4y202606-t2-p1-q1-7",
        bookId: "cet4y202606",
        bookNumber: 202606,
        exam: "cet4",
        year: 2026,
        month: 6,
        variant: 2,
        materialType: "news",
        test: 2,
        part: 1,
        kinds: ["choice"],
        firstQuestion: 1,
        lastQuestion: 7,
        availability: "available",
      },
      {
        id: "cet4y202606-t2-p2-q8-15",
        bookId: "cet4y202606",
        bookNumber: 202606,
        exam: "cet4",
        year: 2026,
        month: 6,
        variant: 2,
        materialType: "conversation",
        test: 2,
        part: 2,
        kinds: ["choice"],
        firstQuestion: 8,
        lastQuestion: 15,
        availability: "available",
      },
    ];

    const screen = buildPaperScreen(
      groups,
      { drafts: [], attempts: [] },
      { mode: "type", type: { kind: "choice", part: 1 }, book: { bookId: "cet4y202606", test: 2, page: 1 } },
      { now: new Date("2026-12-15T12:00:00+08:00"), exam: "cet4" },
    );

    expect(screen.progress.title).toBe("短篇新闻进度");
    expect(screen.progress.fresh).toBe(1);
    expect(screen.type.rows).toHaveLength(1);
    expect(screen.type.rows[0]?.title).toBe("2026 年 6 月四级 · 第 2 套 · Section A");
    expect(screen.type.rows[0]?.detail).toBe("短篇新闻 · 第 1–7 题");
    expect(screen.book.bookOptions[0]?.label).toBe("2026 年 6 月四级");
    expect(screen.book.testOptions[0]?.label).toBe("第 2 套");
  });

  it("opens PracticeSession directly on requested sentence index", () => {
    const section = parseSection({
      id: "t2s1",
      test: 2,
      section: 1,
      title: "Section A · 短篇新闻",
      sentences: [
        { index: 0, audio: "audio/t2s1/000.mp3", start: 0, end: 5, text: "First sentence.", blanks: [] },
        { index: 1, audio: "audio/t2s1/001.mp3", start: 5, end: 10, text: "Second sentence.", blanks: [] },
        { index: 2, audio: "audio/t2s1/002.mp3", start: 10, end: 15, text: "Third sentence.", blanks: [] },
      ],
    });
    const session = createSession(section!, emptySectionProgress(), "normal", 2);
    expect(session.progress.currentIndex).toBe(2);
  });
});
