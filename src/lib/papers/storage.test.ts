import { describe, expect, it, vi } from "vitest";
import catalogJson from "../../../public/content/papers/catalog.json";
import {
  isPaperGroupDetail,
  listPaperQuestionNumbers,
  readChoiceSelection,
  writeChoiceSelection,
  type PaperGroupDetail,
} from "./content";
import { buildPaperScreen } from "./screen";
import {
  clearPaperDraft,
  emptyPaperActivityStore,
  findPaperAttempt,
  gradePaperSubmission,
  paperErrorCounts,
  readPaperActivityStore,
  recordPaperAttempt,
  savePaperDraft,
  stampPaperAttempt,
  toPaperActivity,
  writePaperActivityStore,
  type StorageLike,
} from "./storage";
import { isQuestionGroup, type QuestionGroup } from "./types";

function memoryStorage(initial: Record<string, string> = {}): StorageLike {
  const data = new Map(Object.entries(initial));
  return {
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => {
      data.set(key, value);
    },
  };
}

const SAMPLE_COMPLETION: PaperGroupDetail = {
  id: "cam20-t4-p1-q1-10",
  bookId: "cam20",
  bookNumber: 20,
  test: 4,
  part: 1,
  firstQuestion: 1,
  lastQuestion: 4,
  audio: "cam20/audio/cam20-t4-p1-q1-10.mp3",
  durationSec: 442.29,
  blocks: [
    {
      kind: "completion",
      firstQuestion: 1,
      lastQuestion: 4,
      instruction: "ONE WORD AND/OR A NUMBER",
      sections: [
        {
          heading: "Accommodation",
          questions: [
            {
              number: 1,
              before: "",
              after: " Hotel on George Street",
              answer: "Kings",
              accepted: ["King's"],
              clipStart: 135,
              clipEnd: 147,
              transcript: "Kings Hotel",
              trapDetail: null,
              distractors: [],
            },
            {
              number: 2,
              before: "Cost: £ ",
              after: "",
              answer: "125",
              accepted: [],
              clipStart: 153,
              clipEnd: 162,
              transcript: "125 pounds",
              trapDetail: null,
              distractors: [],
            },
            {
              number: 3,
              before: "Before ",
              after: " p.m.",
              answer: "2.30",
              accepted: ["2:30"],
              clipStart: 300,
              clipEnd: 311,
              transcript: "before 2:30",
              trapDetail: null,
              distractors: [],
            },
            {
              number: 4,
              before: "They destroy ",
              after: " and other rodents",
              answer: "rats",
              accepted: [],
              clipStart: 141,
              clipEnd: 154,
              transcript: "destroy rats",
              trapDetail: null,
              distractors: [],
            },
          ],
        },
      ],
    },
  ],
};

const SAMPLE_MIXED: PaperGroupDetail = {
  id: "cam16-t2-p3-q21-30",
  bookId: "cam16",
  bookNumber: 16,
  test: 2,
  part: 3,
  firstQuestion: 21,
  lastQuestion: 25,
  audio: "cam16/audio/cam16-t2-p3-q21-30.mp3",
  durationSec: 420,
  blocks: [
    {
      kind: "choice",
      firstQuestion: 21,
      lastQuestion: 21,
      instruction: "Choose the correct letter, A, B or C.",
      questions: [
        {
          numbers: [21],
          selectCount: 1,
          prompt: "Single choice prompt",
          options: [
            { key: "A", text: "Opt A" },
            { key: "B", text: "Opt B" },
            { key: "C", text: "Opt C" },
          ],
          answers: ["B"],
          clipStart: 10,
          clipEnd: 20,
          transcript: "Option B quote",
          trapDetail: null,
          distractors: [],
        },
      ],
    },
    {
      kind: "choice",
      firstQuestion: 22,
      lastQuestion: 23,
      instruction: "Choose TWO letters, A–E.",
      questions: [
        {
          numbers: [22, 23],
          selectCount: 2,
          prompt: "Which TWO things?",
          options: [
            { key: "A", text: "A text" },
            { key: "B", text: "B text" },
            { key: "C", text: "C text" },
            { key: "D", text: "D text" },
            { key: "E", text: "E text" },
          ],
          answers: ["A", "E"],
          clipStart: 25,
          clipEnd: 40,
          transcript: "A and E quote",
          trapDetail: null,
          distractors: [],
        },
      ],
    },
    {
      kind: "completion",
      firstQuestion: 24,
      lastQuestion: 25,
      instruction: "ONE WORD ONLY",
      sections: [
        {
          heading: null,
          questions: [
            {
              number: 24,
              before: "From the ",
              after: " department",
              answer: "history",
              accepted: [],
              clipStart: 50,
              clipEnd: 60,
              transcript: "history department",
              trapDetail: null,
              distractors: [],
            },
            {
              number: 25,
              before: "Answers on ",
              after: "",
              answer: "paper",
              accepted: [],
              clipStart: 62,
              clipEnd: 70,
              transcript: "on paper",
              trapDetail: null,
              distractors: [],
            },
          ],
        },
      ],
    },
  ],
};

const detailFiles = import.meta.glob("../../../public/content/papers/*/*.json", {
  eager: true,
  query: "?raw",
  import: "default",
}) as Record<string, string>;

const audioFiles = import.meta.glob("../../../public/content/papers/*/audio/*.mp3");
const mapImages = import.meta.glob("../../../public/content/papers/*/maps/*");
const intensiveSections = import.meta.glob("../../../public/content/*/t*s*.json", {
  eager: true,
  query: "?raw",
  import: "default",
}) as Record<string, string>;

describe("generated Cam 16-20 and CET papers data", () => {
  it("matches strict blind catalog and unified block detail schemas across IELTS and CET", () => {
    const catalog = catalogJson as unknown[];
    const groups = catalog as QuestionGroup[];
    expect(groups.every((item) => isQuestionGroup(item))).toBe(true);

    const ielts = groups.filter((item) => /^cam\d+$/.test(item.bookId));
    const cet = groups.filter((item) => /^cet[46]y\d{6}$/.test(item.bookId));

    expect(ielts).toHaveLength(116);
    expect(cet).toHaveLength(48);
    expect(groups).toHaveLength(164);

    const openIelts = ielts.filter((item) => item.availability === "available");
    expect(openIelts).toHaveLength(116);
    expect(ielts.filter((item) => item.availability === "comingSoon")).toHaveLength(0);
    expect(ielts.filter((item) => item.kinds.includes("choice")).every((item) => item.availability === "available")).toBe(
      true,
    );
    expect(ielts.filter((item) => item.kinds.includes("matching")).every((item) => item.availability === "available")).toBe(
      true,
    );
    expect(ielts.filter((item) => item.kinds.includes("map"))).toHaveLength(5);
    expect(ielts.filter((item) => item.kinds.includes("map")).every((item) => item.availability === "available")).toBe(
      true,
    );
    expect(new Set(ielts.map((item) => item.bookNumber))).toEqual(new Set([16, 17, 18, 19, 20]));

    for (const item of ielts) {
      expect(Object.keys(item as unknown as Record<string, unknown>).sort()).toEqual([
        "availability",
        "bookId",
        "bookNumber",
        "firstQuestion",
        "id",
        "kinds",
        "lastQuestion",
        "part",
        "test",
      ]);
    }

    for (const item of cet) {
      expect(item.availability).toBe("available");
      expect(item.kinds).toEqual(["choice"]);
      expect(item.exam === "cet4" || item.exam === "cet6").toBe(true);
      expect([2024, 2025, 2026]).toContain(item.year);
      expect([6, 12]).toContain(item.month);
      expect([1, 2]).toContain(item.variant);
      expect(item.materialType).toBeTruthy();
    }

    let cetQuestionCount = 0;
    for (const group of groups.filter((item) => item.availability === "available")) {
      const raw = detailFiles[`../../../public/content/papers/${group.bookId}/${group.id}.json`];
      expect(raw).toBeTypeOf("string");
      const detail = JSON.parse(raw ?? "") as unknown;
      expect(isPaperGroupDetail(detail)).toBe(true);
      if (isPaperGroupDetail(detail)) {
        expect(audioFiles[`../../../public/content/papers/${detail.audio}`]).toBeTypeOf("function");
        for (const block of detail.blocks) {
          if (block.kind === "map") {
            expect(mapImages[`../../../public/content/papers/${block.image}`]).toBeTypeOf("function");
          }
          if (/^cet[46]y\d{6}$/.test(group.bookId) && block.kind === "choice") {
            expect(block.promptDisplay).toBe("spoken");
            expect(block.passageAudio).toBeDefined();
            for (const q of block.questions) {
              cetQuestionCount += 1;
              expect(q.options).toHaveLength(4);
              expect(q.sentenceRefs && q.sentenceRefs.length > 0).toBe(true);
              for (const ref of q.sentenceRefs ?? []) {
                const secRaw = intensiveSections[`../../../public/content/${ref.bookId}/${ref.sectionId}.json`];
                expect(secRaw).toBeTypeOf("string");
                const sec = JSON.parse(secRaw ?? "{}") as { sentences?: Array<{ index: number }> };
                expect(sec.sentences?.some((s) => s.index === ref.sentenceIndex)).toBe(true);
              }
            }
          }
        }
      }
    }
    expect(cetQuestionCount).toBe(400);
  });
});

describe("paper draft, grading, and local storage", () => {
  it("grades completion strictly by IELTS rules and classifies errors", () => {
    const now = new Date("2026-12-14T16:00:00+08:00");
    const attempt = gradePaperSubmission(
      SAMPLE_COMPLETION,
      { "1": "king's", "2": "one hundred and twenty five", "3": "2:30", "4": "rat" },
      0,
      now,
    );

    expect(attempt.correct).toBe(3);
    expect(attempt.total).toBe(4);
    expect(attempt.accuracy).toBe(75);
    expect(attempt.items[3]?.errorType).toBe("plural");
    expect(paperErrorCounts(attempt.items)).toEqual([{ type: "plural", count: 1 }]);
  });

  it("grades single choice, order-independent 2-of-5 multi-select, and mixed blocks accurately", () => {
    const now = new Date("2026-12-14T16:40:00+08:00");
    expect(listPaperQuestionNumbers(SAMPLE_MIXED)).toEqual([21, 22, 23, 24, 25]);

    // Order-independent full credit on 2-of-5 (E, A matches A, E)
    const full = gradePaperSubmission(
      SAMPLE_MIXED,
      { "21": "B", "22": "E", "23": "A", "24": "history", "25": "paper" },
      0,
      now,
    );
    expect(full.correct).toBe(5);
    expect(full.accuracy).toBe(100);

    // Partial credit: 1 hit + 1 miss on 2-of-5, 1 empty completion
    const partial = gradePaperSubmission(
      SAMPLE_MIXED,
      { "21": "A", "22": "E", "23": "C", "24": "history", "25": "" },
      1,
      now,
    );
    expect(partial.correct).toBe(2);
    expect(partial.items.map((item) => [item.number, item.correct, item.errorType])).toEqual([
      [21, false, "misheard"],
      [22, true, null],
      [23, false, "misheard"],
      [24, true, null],
      [25, false, "empty"],
    ]);

    // 1 selected out of 2 -> 1 hit + 1 empty
    const onePicked = writeChoiceSelection({}, [22, 23], ["E"]);
    expect(readChoiceSelection(onePicked, [22, 23])).toEqual(["E"]);
    const oneHit = gradePaperSubmission(SAMPLE_MIXED, onePicked, 2, now);
    expect(oneHit.items.slice(1, 3)).toEqual([
      { number: 22, input: "E", correct: true, errorType: null },
      { number: 23, input: "", correct: false, errorType: "empty" },
    ]);
  });

  it("grades matching blocks including reuse-allowed letter answers", () => {
    const matchingDetail: PaperGroupDetail = {
      id: "cam19-t4-p2-q15-18",
      bookId: "cam19",
      bookNumber: 19,
      test: 4,
      part: 2,
      firstQuestion: 15,
      lastQuestion: 18,
      audio: "cam19/audio/cam19-t4-p2.mp3",
      durationSec: 400,
      blocks: [
        {
          kind: "matching",
          firstQuestion: 15,
          lastQuestion: 18,
          instruction: "Write the correct letter, A, B or C. You may choose any letter more than once.",
          boxTitle: "Reasons",
          allowReuse: true,
          options: [
            { key: "A", text: "a lack of confidence" },
            { key: "B", text: "a dislike of running" },
            { key: "C", text: "a lack of time" },
          ],
          questions: [
            { number: 15, prompt: "Ceri", answer: "A", clipStart: 10, clipEnd: 20, transcript: "", trapDetail: null, distractors: [] },
            { number: 16, prompt: "James", answer: "B", clipStart: 25, clipEnd: 35, transcript: "", trapDetail: null, distractors: [] },
            { number: 17, prompt: "Leo", answer: "C", clipStart: 40, clipEnd: 50, transcript: "", trapDetail: null, distractors: [] },
            { number: 18, prompt: "Mark", answer: "A", clipStart: 55, clipEnd: 65, transcript: "", trapDetail: null, distractors: [] },
          ],
        },
      ],
    };

    expect(listPaperQuestionNumbers(matchingDetail)).toEqual([15, 16, 17, 18]);
    const attempt = gradePaperSubmission(
      matchingDetail,
      { "15": "a", "16": "C", "17": "", "18": "A" },
      0,
      new Date("2026-12-14T18:05:00+08:00"),
    );
    expect(attempt.correct).toBe(2);
    expect(attempt.items.map((item) => [item.number, item.correct, item.errorType])).toEqual([
      [15, true, null],
      [16, false, "misheard"],
      [17, false, "empty"],
      [18, true, null],
    ]);
  });

  it("grades map blocks case-insensitively and handles full-width letters", () => {
    const mapDetail: PaperGroupDetail = {
      id: "cam20-t3-p2-q17-20",
      bookId: "cam20",
      bookNumber: 20,
      test: 3,
      part: 2,
      firstQuestion: 17,
      lastQuestion: 20,
      audio: "cam20/audio/cam20-t3-p2.mp3",
      durationSec: 525.37,
      blocks: [
        {
          kind: "map",
          firstQuestion: 17,
          lastQuestion: 20,
          instruction: "Label the map below. Write the correct letter, A–G, next to Questions 17–20.",
          mapTitle: "Bidcaster Archaeological Dig",
          image: "cam20/maps/cam20-t3-p2-q17-20.jpg",
          letterRange: ["A", "B", "C", "D", "E", "F", "G"],
          questions: [
            { number: 17, prompt: "bridge foundations", answer: "B", clipStart: 331, clipEnd: 345, transcript: "", trapDetail: null, distractors: [] },
            { number: 18, prompt: "rubbish pit", answer: "A", clipStart: 353, clipEnd: 359, transcript: "", trapDetail: null, distractors: [] },
            { number: 19, prompt: "meeting hall", answer: "G", clipStart: 387, clipEnd: 394, transcript: "", trapDetail: null, distractors: [] },
            { number: 20, prompt: "fish pond", answer: "E", clipStart: 408, clipEnd: 423, transcript: "", trapDetail: null, distractors: [] },
          ],
        },
      ],
    };

    expect(listPaperQuestionNumbers(mapDetail)).toEqual([17, 18, 19, 20]);
    const attempt = gradePaperSubmission(
      mapDetail,
      { "17": "b", "18": "Ａ", "19": "c", "20": "" },
      0,
      new Date("2026-12-14T18:15:00+08:00"),
    );
    expect(attempt.correct).toBe(2);
    expect(attempt.items.map((item) => [item.number, item.input, item.correct, item.errorType])).toEqual([
      [17, "B", true, null],
      [18, "A", true, null],
      [19, "C", false, "misheard"],
      [20, "", false, "empty"],
    ]);
  });

  it("saves drafts, clears draft on submit or empty answers, and feeds PapersPage screen", () => {
    const storage = memoryStorage();
    const t1 = new Date("2026-12-14T15:30:00+08:00");
    const t2 = new Date("2026-12-14T15:40:00+08:00");

    let store = emptyPaperActivityStore();
    store = savePaperDraft(store, SAMPLE_COMPLETION.id, { "1": "Kings", "2": "125" }, [1, 2, 3, 4], 42.34, t1);
    expect(store.drafts[SAMPLE_COMPLETION.id]?.filled).toBe(2);
    expect(writePaperActivityStore(store, storage)).toBe(true);

    const reloaded = readPaperActivityStore(storage);
    expect(reloaded.drafts[SAMPLE_COMPLETION.id]?.answers).toEqual({ "1": "Kings", "2": "125" });

    const emptied = savePaperDraft(reloaded, SAMPLE_COMPLETION.id, { "1": "   " }, [1, 2, 3, 4], 50, t1);
    expect(emptied.drafts[SAMPLE_COMPLETION.id]).toBeUndefined();

    const attempt = gradePaperSubmission(SAMPLE_COMPLETION, { "1": "Kings", "2": "125", "3": "", "4": "rats" }, 0, t2);
    const submitted = recordPaperAttempt(reloaded, attempt);
    expect(submitted.drafts[SAMPLE_COMPLETION.id]).toBeUndefined();
    expect(findPaperAttempt(submitted, SAMPLE_COMPLETION.id, attempt.id)?.correct).toBe(3);

    const activity = toPaperActivity(submitted);
    const groups: QuestionGroup[] = [
      {
        id: SAMPLE_COMPLETION.id,
        bookId: "cam20",
        bookNumber: 20,
        test: 4,
        part: 1,
        kinds: ["completion"],
        firstQuestion: 1,
        lastQuestion: 4,
        availability: "available",
      },
    ];
    const screen = buildPaperScreen(
      groups,
      activity,
      { mode: "type", type: { kind: "completion", part: "all" }, book: { bookId: "cam20", test: 4, page: 1 } },
      { now: t2 },
    );
    expect(screen.progress.done).toBe(1);
    expect(screen.progress.percent).toBe(100);
    expect(screen.history[0]?.attemptId).toBe(attempt.id);
  });

  it("keeps the original stamping time across retries and reopening the attempt", () => {
    const storage = memoryStorage();
    const attempt = gradePaperSubmission(SAMPLE_COMPLETION, {}, 0, new Date("2026-12-10T10:00:00Z"));
    writePaperActivityStore(recordPaperAttempt(emptyPaperActivityStore(), attempt), storage);
    const stamp = () => stampPaperAttempt(attempt.groupId, attempt.id, storage);
    const first = new Date("2026-12-14T15:59:59Z");
    vi.useFakeTimers();
    try {
      vi.setSystemTime(first);
      expect(stamp()?.stampedAt).toBe(first.toISOString());
      vi.setSystemTime(new Date("2026-12-16T12:00:00Z"));
      expect(stamp()?.stampedAt).toBe(first.toISOString());
      expect(readPaperActivityStore(storage).attempts[0]?.stampedAt).toBe(first.toISOString());
    } finally {
      vi.useRealTimers();
    }
  });

  it("handles corrupt storage and failed writes gracefully", () => {
    const broken = memoryStorage({ "dicta-paper-activity-v1": "{not-json" });
    expect(readPaperActivityStore(broken)).toEqual(emptyPaperActivityStore());

    const readonlyStorage: StorageLike = {
      getItem: () => null,
      setItem: () => {
        throw new Error("quota exceeded");
      },
    };
    const next = clearPaperDraft(emptyPaperActivityStore(), "none");
    expect(writePaperActivityStore(next, readonlyStorage)).toBe(false);
  });
});
