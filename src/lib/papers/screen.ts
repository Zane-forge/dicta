import { copy } from "../../copy";
import { examOfBookId, isCetExam, type ExamId } from "../exam";
import {
  filterTypeGroups,
  joinGroups,
  partsIn,
  pickContinue,
  scopedProgress,
  sortTypeList,
  booksIn,
  testsIn,
  type PaperGroupView,
} from "./browse";
import {
  attemptDetailLabel,
  bookLabel,
  bookProgressLabel,
  bookSummaryLabel,
  calendarLabel,
  cetProgressLabel,
  correctLabel,
  filledLabel,
  groupDetailLabel,
  kindProgressLabel,
  paperActionAria,
  paperTestOptionLabel,
  partTitle,
  testPartLabel,
  typeRowTitle,
  typeSummaryLabel,
} from "./labels";
import type { PaperAction, PaperActivity, PaperBrowsePreference, QuestionGroup, QuestionKind } from "./types";

export interface PaperListRow {
  id: string;
  title: string;
  detail: string;
  status: string;
  tone: "idle" | "active" | "done";
  icon: "check" | "headphones";
  action: PaperAction | null;
  actionLabel: string | null;
  actionAria: string;
}

export interface PaperHistoryEntry {
  attemptId: string;
  book: string;
  name: string;
  detail: string;
  actionAria: string;
  action: Extract<PaperAction, { kind: "review" }>;
}

export interface PaperContinue {
  bookTitle: string;
  title: string;
  detail: string;
  caption: string;
  filled: number;
  total: number;
  test: number;
  part: number;
  actionAria: string;
  action: Extract<PaperAction, { kind: "continue" }>;
}

export interface PaperOption {
  value: string;
  label: string;
}

export interface PaperScreen {
  continue: PaperContinue | null;
  progress: {
    title: string;
    done: number;
    active: number;
    fresh: number;
    percent: number;
    cells: Array<"done" | "active" | "fresh">;
  };
  history: PaperHistoryEntry[];
  type: {
    rows: PaperListRow[];
    summary: string;
    partOptions: PaperOption[];
    empty: string;
  };
  book: {
    rows: PaperListRow[];
    page: number;
    pages: number;
    summary: string;
    bookOptions: PaperOption[];
    testOptions: PaperOption[];
    bookId: string | null;
    test: number | null;
    empty: string;
  };
}

function rowAction(group: PaperGroupView): { action: PaperAction | null; label: string | null; verb: string } {
  if (group.availability !== "available") return { action: null, label: null, verb: "" };
  if (group.draft) return { action: { kind: "continue", groupId: group.id }, label: copy.continue, verb: copy.continue };
  if (group.latestAttempt) {
    return {
      action: { kind: "review", groupId: group.id, attemptId: group.latestAttempt.id },
      label: copy.paperReview,
      verb: copy.paperReview,
    };
  }
  return { action: { kind: "start", groupId: group.id }, label: copy.paperStart, verb: copy.paperStart };
}

function rowStatus(group: PaperGroupView): { text: string; tone: PaperListRow["tone"] } {
  if (group.availability !== "available") return { text: copy.paperComingSoon, tone: "idle" };
  if (group.draft) return { text: filledLabel(group.draft.filled, group.draft.total), tone: "active" };
  if (group.latestAttempt) return { text: correctLabel(group.latestAttempt.correct, group.latestAttempt.total), tone: "done" };
  return { text: copy.paperFresh, tone: "idle" };
}

function toRow(group: PaperGroupView, title: string): PaperListRow {
  const action = rowAction(group);
  const status = rowStatus(group);
  return {
    id: group.id,
    title,
    detail: groupDetailLabel(group.kinds, group.firstQuestion, group.lastQuestion, group),
    status: status.text,
    tone: status.tone,
    icon: status.tone === "done" ? "check" : "headphones",
    action: action.action,
    actionLabel: action.label,
    actionAria: action.action ? paperActionAria(action.verb, group.bookNumber, group.test, group.part, group) : "",
  };
}

function historyOf(views: readonly PaperGroupView[], now: Date): PaperHistoryEntry[] {
  const entries: Array<{ at: number; id: string; entry: PaperHistoryEntry }> = [];
  for (const group of views) {
    group.attempts.forEach((attempt, index) => {
      const when = calendarLabel(attempt.submittedAt, now);
      entries.push({
        at: Date.parse(attempt.submittedAt),
        id: attempt.id,
        entry: {
          attemptId: attempt.id,
          book: bookLabel(group.bookNumber, group),
          name: testPartLabel(group.test, group.part, group),
          detail: attemptDetailLabel(when, index === 0 ? "first" : "redo", attempt.correct, attempt.total),
          actionAria: paperActionAria(copy.paperReview, group.bookNumber, group.test, group.part, group),
          action: { kind: "review", groupId: group.id, attemptId: attempt.id },
        },
      });
    });
  }
  entries.sort((a, b) => b.at - a.at || b.id.localeCompare(a.id));
  return entries.map((item) => item.entry);
}

function typeEmpty(kind: QuestionKind, total: number, exam: ExamId): string {
  if (total > 0) return "";
  if (isCetExam(exam)) return copy.paperListEmpty;
  return kind === "completion" ? copy.paperListEmpty : copy.paperComingSoon;
}

export function buildPaperScreen(
  groups: readonly QuestionGroup[],
  activity: PaperActivity,
  preference: PaperBrowsePreference,
  options: { now: Date; exam?: ExamId },
): PaperScreen {
  const exam: ExamId = options.exam ?? (groups[0] ? examOfBookId(groups[0].bookId, groups[0].exam) : "ielts");
  const views = joinGroups(groups, activity);
  const progress = scopedProgress(views, preference, exam);
  const current = pickContinue(views);
  const effectiveKind: QuestionKind = isCetExam(exam) ? "choice" : preference.type.kind;
  const filtered = sortTypeList(filterTypeGroups(views, effectiveKind, preference.type.part));
  const books = new Set(filtered.map((group) => group.bookId));
  const bookList = booksIn(groups);
  const selectedBook = preference.book.bookId;
  const selectedBookEntry = selectedBook ? bookList.find((book) => book.bookId === selectedBook) : null;
  const progressTitle =
    preference.mode === "book"
      ? selectedBookEntry
        ? bookProgressLabel(selectedBookEntry.bookNumber, selectedBookEntry)
        : copy.bookProgress
      : exam === "cet4" || exam === "cet6"
        ? cetProgressLabel(exam, preference.type.part)
        : kindProgressLabel(preference.type.kind);
  const tests = selectedBook ? testsIn(groups, selectedBook) : [];
  const selectedTest = preference.book.test;
  const bookViews =
    selectedBook && selectedTest !== null
      ? views
          .filter((group) => group.bookId === selectedBook && group.test === selectedTest)
          .sort((a, b) => a.part - b.part || a.firstQuestion - b.firstQuestion || a.id.localeCompare(b.id))
      : [];
  const bookPages = tests.length;

  return {
    continue: current?.draft
      ? {
          bookTitle: bookLabel(current.bookNumber, current),
          title: testPartLabel(current.test, current.part, current),
          detail: groupDetailLabel(current.kinds, current.firstQuestion, current.lastQuestion, current),
          caption: filledLabel(current.draft.filled, current.draft.total),
          filled: current.draft.filled,
          total: current.draft.total,
          test: current.test,
          part: current.part,
          actionAria: paperActionAria(copy.continue, current.bookNumber, current.test, current.part, current),
          action: { kind: "continue", groupId: current.id },
        }
      : null,
    progress: {
      title: progressTitle,
      done: progress.done,
      active: progress.active,
      fresh: progress.fresh,
      percent: progress.percent,
      cells: progress.cells,
    },
    history: historyOf(views, options.now),
    type: {
      rows: filtered.map((group) => toRow(group, typeRowTitle(group.bookNumber, group.test, group.part, group))),
      summary: typeSummaryLabel(books.size, filtered.length, exam),
      partOptions: [
        { value: "all", label: isCetExam(exam) ? copy.paperMaterialAll : copy.paperAllParts },
        ...partsIn(groups, effectiveKind).map((part) => ({ value: String(part), label: partTitle(part, { exam }) })),
      ],
      empty: typeEmpty(effectiveKind, filtered.length, exam),
    },
    book: {
      rows: bookViews.map((group) => toRow(group, partTitle(group.part, group))),
      page: selectedTest === null ? 0 : Math.max(0, tests.indexOf(selectedTest) + 1),
      pages: bookPages,
      summary: bookSummaryLabel(
        new Set(bookViews.filter((group) => group.availability === "available").map((group) => group.part)).size,
        exam,
      ),
      bookOptions: bookList.map((book) => ({ value: book.bookId, label: bookLabel(book.bookNumber, book) })),
      testOptions: tests.map((test) => ({ value: String(test), label: paperTestOptionLabel(test, exam) })),
      bookId: selectedBook,
      test: selectedTest,
      empty: groups.length === 0 ? copy.paperCatalogEmpty : bookViews.length === 0 ? copy.paperListEmpty : "",
    },
  };
}

export function findGroup(groups: readonly QuestionGroup[], groupId: string): QuestionGroup | null {
  return groups.find((group) => group.id === groupId) ?? null;
}
