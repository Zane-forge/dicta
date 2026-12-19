import type { PaperActivity, QuestionGroup, QuestionKind } from "../../lib/papers/types";

const PARTS: readonly {
  part: number;
  kinds: readonly QuestionKind[];
  first: number;
  last: number;
  availability: QuestionGroup["availability"];
}[] = [
  { part: 1, kinds: ["completion"], first: 1, last: 10, availability: "available" },
  { part: 2, kinds: ["choice", "map"], first: 11, last: 20, availability: "comingSoon" },
  { part: 3, kinds: ["choice", "matching"], first: 21, last: 30, availability: "comingSoon" },
  { part: 4, kinds: ["completion"], first: 31, last: 40, availability: "available" },
];

function groupId(book: number, test: number, part: number, first: number, last: number): string {
  return `cam${book}-t${test}-p${part}-q${first}-${last}`;
}

/** 剑桥雅思 18–20，每册 4 套。Part 1 / 4 可练填空，Part 2 / 3 只留结构。 */
export const MOCK_GROUPS: readonly QuestionGroup[] = [18, 19, 20].flatMap((bookNumber) =>
  [1, 2, 3, 4].flatMap((test) =>
    PARTS.map((part) => ({
      id: groupId(bookNumber, test, part.part, part.first, part.last),
      bookId: `cam${bookNumber}`,
      bookNumber,
      test,
      part: part.part,
      kinds: part.kinds,
      firstQuestion: part.first,
      lastQuestion: part.last,
      availability: part.availability,
    })),
  ),
);

const CAM20_T1_P1 = "cam20-t1-p1-q1-10";
const CAM20_T1_P4 = "cam20-t1-p4-q31-40";
const CAM20_T3_P1 = "cam20-t3-p1-q1-10";

export const MOCK_ACTIVITY: PaperActivity = {
  drafts: [{ groupId: CAM20_T3_P1, filled: 6, total: 10, updatedAt: "2026-12-14T09:00:00+08:00" }],
  attempts: [
    { id: `${CAM20_T1_P1}-a1`, groupId: CAM20_T1_P1, correct: 6, total: 10, submittedAt: "2026-12-11T19:00:00+08:00" },
    { id: `${CAM20_T1_P4}-a1`, groupId: CAM20_T1_P4, correct: 9, total: 10, submittedAt: "2026-12-13T18:00:00+08:00" },
    { id: `${CAM20_T1_P1}-a2`, groupId: CAM20_T1_P1, correct: 8, total: 10, submittedAt: "2026-12-14T08:30:00+08:00" },
  ],
};

/** 与样例日期对照用。界面上的「今天」仍取用户当时的日历。 */
export const MOCK_NOW = new Date("2026-12-14T12:00:00+08:00");

/** 册数、套数和题量都和默认样例不同，用来确认界面不写死 18–20。 */
export const ALT_GROUPS: readonly QuestionGroup[] = [
  {
    id: "cam16-t1-p1-q1-5",
    bookId: "cam16",
    bookNumber: 16,
    test: 1,
    part: 1,
    kinds: ["completion"],
    firstQuestion: 1,
    lastQuestion: 5,
    availability: "available",
  },
  {
    id: "cam15-t2-p1-q1-8",
    bookId: "cam15",
    bookNumber: 15,
    test: 2,
    part: 1,
    kinds: ["completion"],
    firstQuestion: 1,
    lastQuestion: 8,
    availability: "available",
  },
  {
    id: "cam15-t2-p2-q9-16",
    bookId: "cam15",
    bookNumber: 15,
    test: 2,
    part: 2,
    kinds: ["choice"],
    firstQuestion: 9,
    lastQuestion: 16,
    availability: "comingSoon",
  },
];

export const ALT_ACTIVITY: PaperActivity = {
  drafts: [],
  attempts: [
    {
      id: "cam16-t1-p1-q1-5-a1",
      groupId: "cam16-t1-p1-q1-5",
      correct: 4,
      total: 5,
      submittedAt: "2026-12-01T10:00:00+08:00",
    },
  ],
};
