import type {
  PaperAudioWindow,
  PaperChoiceOption,
  PaperChoiceQuestion,
  PaperGroupDetail,
  PaperMatchingQuestion,
  PaperQuestion,
} from "../../lib/papers/content";
import type { PaperAttemptItem } from "../../lib/papers/storage";

export type ReviewEntry =
  | { kind: "completion"; id: number; numbers: readonly number[]; allCorrect: boolean; question: PaperQuestion; item: PaperAttemptItem }
  | {
      kind: "choice";
      id: number;
      numbers: readonly number[];
      allCorrect: boolean;
      question: PaperChoiceQuestion;
      items: PaperAttemptItem[];
      spoken?: boolean;
      passageAudio?: PaperAudioWindow;
    }
  | {
      kind: "matching" | "map";
      id: number;
      numbers: readonly number[];
      allCorrect: boolean;
      question: PaperMatchingQuestion;
      options: readonly PaperChoiceOption[];
      item: PaperAttemptItem;
    };

function fallbackItem(number: number): PaperAttemptItem {
  return { number, input: "", correct: false, errorType: "empty" };
}

/** 将整组真题与某次交卷记录拆成统一的题干复盘列表（供真题复盘页与错题本共用）。 */
export function buildReviewEntries(detail: PaperGroupDetail, itemByNum: Map<number, PaperAttemptItem>): ReviewEntry[] {
  const entries: ReviewEntry[] = [];
  for (const block of detail.blocks) {
    if (block.kind === "completion") {
      for (const section of block.sections) {
        for (const question of section.questions) {
          const item = itemByNum.get(question.number) ?? fallbackItem(question.number);
          entries.push({
            kind: "completion",
            id: question.number,
            numbers: [question.number],
            allCorrect: item.correct,
            question,
            item,
          });
        }
      }
    } else if (block.kind === "choice") {
      for (const question of block.questions) {
        const items = question.numbers.map((num) => itemByNum.get(num) ?? fallbackItem(num));
        const anchor = question.numbers[0] ?? 0;
        entries.push({
          kind: "choice",
          id: anchor,
          numbers: question.numbers,
          allCorrect: items.every((item) => item.correct),
          question,
          items,
          spoken: block.promptDisplay === "spoken",
          passageAudio: block.passageAudio,
        });
      }
    } else if (block.kind === "matching") {
      for (const question of block.questions) {
        const item = itemByNum.get(question.number) ?? fallbackItem(question.number);
        entries.push({
          kind: "matching",
          id: question.number,
          numbers: [question.number],
          allCorrect: item.correct,
          question,
          options: block.options,
          item,
        });
      }
    } else {
      for (const question of block.questions) {
        const item = itemByNum.get(question.number) ?? fallbackItem(question.number);
        entries.push({
          kind: "map",
          id: question.number,
          numbers: [question.number],
          allCorrect: item.correct,
          question,
          options: [],
          item,
        });
      }
    }
  }
  return entries;
}
