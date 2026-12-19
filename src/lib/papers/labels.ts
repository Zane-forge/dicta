import { DAY_MS, shanghaiDay } from "../calendar";
import { copy, fillTemplate } from "../../copy";
import {
  cetMaterialForPart,
  cetMaterialLabel,
  cetPartTitle,
  cetSectionLetter,
  examOfBookId,
  examShortLabel,
  formatBookTitle,
  formatTestLabel,
  formatTestPartLabel,
  isCetExam,
  type BookMetaLike,
  type CetMaterialType,
  type ExamId,
} from "../exam";
import type { PaperAction, QuestionKind } from "./types";

const KIND_LABEL: Record<QuestionKind, string> = {
  completion: copy.paperKindCompletion,
  choice: copy.paperKindChoice,
  matching: copy.paperKindMatching,
  map: copy.paperKindMap,
};

const KIND_PROGRESS_LABEL: Record<QuestionKind, string> = {
  completion: copy.paperFillProgress,
  choice: copy.paperChoiceProgress,
  matching: copy.paperMatchingProgress,
  map: copy.paperMapProgress,
};

export function bookLabel(bookNumber: number, meta?: BookMetaLike): string {
  if (meta && isCetExam(meta.bookId ? examOfBookId(meta.bookId, meta.exam) : (meta.exam ?? "ielts"))) {
    return formatBookTitle({ ...meta, bookNumber });
  }
  return fillTemplate(copy.paperBook, { number: bookNumber });
}

export function kindProgressLabel(kind: QuestionKind): string {
  return KIND_PROGRESS_LABEL[kind];
}

export function cetProgressLabel(exam: "cet4" | "cet6", part: number | "all"): string {
  if (part === "all") {
    return fillTemplate(copy.paperCetProgress, { exam: examShortLabel(exam) });
  }
  const material = cetMaterialForPart(exam, part);
  return material
    ? fillTemplate(copy.paperMaterialProgress, { material: cetMaterialLabel(material) })
    : fillTemplate(copy.paperCetProgress, { exam: examShortLabel(exam) });
}

export function bookProgressLabel(bookNumber: number, meta?: BookMetaLike): string {
  return fillTemplate(copy.paperBookProgress, { book: bookLabel(bookNumber, meta) });
}

export function kindListLabel(kinds: readonly QuestionKind[]): string {
  return kinds.map((kind) => KIND_LABEL[kind]).join("、");
}

export function questionRangeLabel(first: number, last: number): string {
  return fillTemplate(copy.paperQuestionRange, { first, last });
}

export function groupDetailLabel(
  kinds: readonly QuestionKind[],
  first: number,
  last: number,
  meta?: BookMetaLike & { part?: number; materialType?: CetMaterialType },
): string {
  if (meta) {
    const exam = meta.bookId ? examOfBookId(meta.bookId, meta.exam) : (meta.exam ?? "ielts");
    if (exam === "cet4" || exam === "cet6") {
      const material = meta.materialType ?? (meta.part ? cetMaterialForPart(exam, meta.part) : null);
      if (material) {
        return `${cetMaterialLabel(material)} · ${questionRangeLabel(first, last)}`;
      }
    }
  }
  return `${kindListLabel(kinds)} · ${questionRangeLabel(first, last)}`;
}

export function testPartLabel(test: number, part: number, meta?: BookMetaLike): string {
  if (meta && isCetExam(meta.bookId ? examOfBookId(meta.bookId, meta.exam) : (meta.exam ?? "ielts"))) {
    return formatTestPartLabel(meta, test, part);
  }
  return fillTemplate(copy.paperTestPart, { test, part });
}

export function typeRowTitle(bookNumber: number, test: number, part: number, meta?: BookMetaLike): string {
  if (meta) {
    const exam = meta.bookId ? examOfBookId(meta.bookId, meta.exam) : (meta.exam ?? "ielts");
    if (exam === "cet4" || exam === "cet6") {
      return `${formatBookTitle({ ...meta, bookNumber })} · 第 ${test} 套 · Section ${cetSectionLetter(part)}`;
    }
  }
  return fillTemplate(copy.paperTypeTitle, { book: bookLabel(bookNumber), test, part });
}

export function partTitle(part: number, meta?: BookMetaLike & { materialType?: CetMaterialType }): string {
  if (meta) {
    const exam = meta.bookId ? examOfBookId(meta.bookId, meta.exam) : (meta.exam ?? "ielts");
    if (exam === "cet4" || exam === "cet6") {
      return cetPartTitle(exam, part, meta.materialType);
    }
  }
  return fillTemplate(copy.paperPartOption, { part });
}

export function paperTestOptionLabel(test: number, exam: ExamId): string {
  return formatTestLabel({ exam }, test);
}

export function filledLabel(filled: number, total: number): string {
  return fillTemplate(copy.paperFilled, { filled, total });
}

export function correctLabel(correct: number, total: number): string {
  return fillTemplate(copy.paperCorrect, { correct, total });
}

export function typeSummaryLabel(books: number, groups: number, exam: ExamId = "ielts"): string {
  return fillTemplate(isCetExam(exam) ? copy.paperCetTypeSummary : copy.paperTypeSummary, { books, groups });
}

export function bookSummaryLabel(count: number, exam: ExamId = "ielts"): string {
  return fillTemplate(isCetExam(exam) ? copy.paperCetBookSummary : copy.paperBookSummary, { count });
}

export function pageLabel(page: number, pages: number): string {
  return fillTemplate(copy.paperPageLabel, { page, pages });
}

/** 按钮的无障碍名称只拼册数、Test 和 Part，不带题型细节以外的主题。 */
export function paperActionAria(verb: string, bookNumber: number, test: number, part: number, meta?: BookMetaLike): string {
  if (meta) {
    const exam = meta.bookId ? examOfBookId(meta.bookId, meta.exam) : (meta.exam ?? "ielts");
    if (exam === "cet4" || exam === "cet6") {
      return `${verb} ${formatBookTitle({ ...meta, bookNumber })} 第 ${test} 套 Section ${cetSectionLetter(part)}`;
    }
  }
  return `${verb} ${bookLabel(bookNumber)} Test ${test} Part ${part}`;
}

export function paperActionNotice(
  bookNumber: number,
  test: number,
  part: number,
  kind: PaperAction["kind"],
  meta?: BookMetaLike,
): string {
  const pending =
    kind === "start" ? copy.paperPendingStart : kind === "continue" ? copy.paperPendingContinue : copy.paperPendingReview;
  return `${bookLabel(bookNumber, meta)} · ${testPartLabel(test, part, meta)}，${pending}`;
}

/** 今天 / 昨天按上海日历，其余写成「12 月 11 日」。 */
export function calendarLabel(iso: string, now: Date): string {
  const submitted = new Date(iso);
  if (Number.isNaN(submitted.getTime())) return copy.paperDateUnknown;
  const day = shanghaiDay(submitted);
  if (day === shanghaiDay(now)) return copy.paperToday;
  if (day === shanghaiDay(now.getTime() - DAY_MS)) return copy.paperYesterday;
  const [, month, date] = day.split("-");
  return `${Number(month)} 月 ${Number(date)} 日`;
}

export function attemptDetailLabel(when: string, pass: "first" | "redo", correct: number, total: number): string {
  return fillTemplate(copy.paperAttemptDetail, {
    when,
    pass: pass === "first" ? copy.paperAttemptFirst : copy.paperAttemptRedo,
    correct,
    total,
  });
}
