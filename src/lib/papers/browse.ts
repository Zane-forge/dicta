import { examOfBookId, isCetExam, type CetMaterialType, type ExamId } from "../exam";
import type { AttemptSummary, DraftSummary, PaperActivity, PaperBrowsePreference, QuestionGroup, QuestionKind } from "./types";

export interface PaperGroupView {
  id: string;
  bookId: string;
  bookNumber: number;
  exam?: ExamId;
  year?: number;
  month?: number;
  variant?: number;
  materialType?: CetMaterialType;
  test: number;
  part: number;
  kinds: readonly QuestionKind[];
  firstQuestion: number;
  lastQuestion: number;
  availability: QuestionGroup["availability"];
  draft: DraftSummary | null;
  attempts: readonly AttemptSummary[];
  latestAttempt: AttemptSummary | null;
  status: "fresh" | "active" | "done";
}

function timeValue(iso: string): number {
  const value = Date.parse(iso);
  return Number.isFinite(value) ? value : 0;
}

function catalogOrder(a: PaperGroupView, b: PaperGroupView): number {
  return b.bookNumber - a.bookNumber || a.test - b.test || a.part - b.part || a.id.localeCompare(b.id);
}

/**
 * 未开放的题组不挂草稿和成绩。
 * 否则一条错放的记录会让「待开放」变成可继续，或把主题以外的进度露出来。
 */
export function joinGroups(groups: readonly QuestionGroup[], activity: PaperActivity): PaperGroupView[] {
  const drafts = new Map<string, DraftSummary>();
  for (const draft of activity.drafts) {
    const previous = drafts.get(draft.groupId);
    if (!previous || timeValue(draft.updatedAt) >= timeValue(previous.updatedAt)) drafts.set(draft.groupId, draft);
  }
  const attempts = new Map<string, AttemptSummary[]>();
  for (const attempt of activity.attempts) {
    const list = attempts.get(attempt.groupId) ?? [];
    list.push(attempt);
    attempts.set(attempt.groupId, list);
  }

  return groups.map((group) => {
    const open = group.availability === "available";
    const mine = open
      ? [...(attempts.get(group.id) ?? [])].sort(
          (a, b) => timeValue(a.submittedAt) - timeValue(b.submittedAt) || a.id.localeCompare(b.id),
        )
      : [];
    const draft = open ? (drafts.get(group.id) ?? null) : null;
    const latestAttempt = mine.length > 0 ? (mine[mine.length - 1] ?? null) : null;
    const status: PaperGroupView["status"] = draft ? "active" : mine.length > 0 ? "done" : "fresh";
    return {
      id: group.id,
      bookId: group.bookId,
      bookNumber: group.bookNumber,
      exam: group.exam,
      year: group.year,
      month: group.month,
      variant: group.variant,
      materialType: group.materialType,
      test: group.test,
      part: group.part,
      kinds: group.kinds,
      firstQuestion: group.firstQuestion,
      lastQuestion: group.lastQuestion,
      availability: group.availability,
      draft,
      attempts: mine,
      latestAttempt,
      status,
    };
  });
}

export function pickContinue(views: readonly PaperGroupView[]): PaperGroupView | null {
  const active = views.filter((group) => group.draft !== null);
  active.sort((a, b) => {
    const at = a.draft ? timeValue(a.draft.updatedAt) : 0;
    const bt = b.draft ? timeValue(b.draft.updatedAt) : 0;
    return bt - at || a.id.localeCompare(b.id);
  });
  return active[0] ?? null;
}

export interface PaperProgressSummary {
  done: number;
  active: number;
  fresh: number;
  total: number;
  percent: number;
  cells: Array<"done" | "active" | "fresh">;
}

const MATRIX_RANK = { done: 0, active: 1, fresh: 2 } as const;

export function progressOf(tracked: readonly PaperGroupView[]): PaperProgressSummary {
  const done = tracked.filter((group) => group.status === "done").length;
  const active = tracked.filter((group) => group.status === "active").length;
  const fresh = tracked.filter((group) => group.status === "fresh").length;
  const total = tracked.length;
  const cells = [...tracked]
    .sort((a, b) => MATRIX_RANK[a.status] - MATRIX_RANK[b.status] || catalogOrder(a, b))
    .map((group) => group.status);
  return {
    done,
    active,
    fresh,
    total,
    percent: total === 0 ? 0 : Math.round((done / total) * 100),
    cells,
  };
}

/** 按当前浏览视角汇总进度：按题型统计该题型下已开放题组，按教材统计所选册下已开放题组。 */
export function scopedProgress(
  views: readonly PaperGroupView[],
  preference: PaperBrowsePreference,
  exam?: ExamId,
): PaperProgressSummary {
  const open = views.filter((group) => group.availability === "available");
  if (preference.mode === "book") {
    const bookId = preference.book.bookId;
    return progressOf(bookId ? open.filter((group) => group.bookId === bookId) : open);
  }
  const resolvedExam = exam ?? (views[0] ? examOfBookId(views[0].bookId, views[0].exam) : "ielts");
  if (isCetExam(resolvedExam)) {
    const part = preference.type.part;
    return progressOf(part === "all" ? open : open.filter((group) => group.part === part));
  }
  return progressOf(open.filter((group) => group.kinds.includes(preference.type.kind)));
}

export function fillProgress(views: readonly PaperGroupView[]): PaperProgressSummary {
  return progressOf(views.filter((group) => group.availability === "available" && group.kinds.includes("completion")));
}

export function filterTypeGroups(
  views: readonly PaperGroupView[],
  kind: QuestionKind,
  part: number | "all",
): PaperGroupView[] {
  return views.filter((group) => group.kinds.includes(kind) && (part === "all" || group.part === part));
}

/** 进行中靠前，其余保持册号从新到旧、Test、Part 的稳定顺序。 */
export function sortTypeList(views: readonly PaperGroupView[]): PaperGroupView[] {
  return [...views].sort((a, b) => {
    const rank = (group: PaperGroupView) => (group.status === "active" ? 0 : 1);
    const byStatus = rank(a) - rank(b);
    if (byStatus !== 0) return byStatus;
    if (a.status === "active" && b.status === "active") {
      const at = a.draft ? timeValue(a.draft.updatedAt) : 0;
      const bt = b.draft ? timeValue(b.draft.updatedAt) : 0;
      if (at !== bt) return bt - at;
    }
    return catalogOrder(a, b);
  });
}

export interface PaperBookEntry {
  bookId: string;
  bookNumber: number;
  exam?: ExamId;
  year?: number;
  month?: number;
  variant?: number;
}

export function booksIn(groups: readonly QuestionGroup[]): PaperBookEntry[] {
  const map = new Map<string, PaperBookEntry>();
  for (const group of groups) {
    if (!map.has(group.bookId)) {
      map.set(group.bookId, {
        bookId: group.bookId,
        bookNumber: group.bookNumber,
        exam: group.exam,
        year: group.year,
        month: group.month,
        variant: group.variant,
      });
    }
  }
  return [...map.values()].sort((a, b) => b.bookNumber - a.bookNumber || a.bookId.localeCompare(b.bookId));
}

export function testsIn(groups: readonly QuestionGroup[], bookId: string): number[] {
  const tests = new Set<number>();
  for (const group of groups) {
    if (group.bookId === bookId) tests.add(group.test);
  }
  return [...tests].sort((a, b) => a - b);
}

export function partsIn(groups: readonly QuestionGroup[], kind: QuestionKind): number[] {
  const parts = new Set<number>();
  for (const group of groups) {
    if (group.kinds.includes(kind)) parts.add(group.part);
  }
  return [...parts].sort((a, b) => a - b);
}

function clamp(page: number, pages: number): number {
  if (pages <= 0) return 1;
  return Math.min(Math.max(1, page), pages);
}

/** 只改失效的册、Test 或 Part，不重置另一边的筛选。 */
export function correctPaperBrowse(
  preference: PaperBrowsePreference,
  groups: readonly QuestionGroup[],
): PaperBrowsePreference {
  const next: PaperBrowsePreference = {
    mode: preference.mode,
    type: { ...preference.type },
    book: { ...preference.book },
  };
  const kindParts = partsIn(groups, next.type.kind);
  if (next.type.part !== "all" && !kindParts.includes(next.type.part)) next.type.part = "all";

  const books = booksIn(groups);
  if (next.book.bookId !== null && !books.some((book) => book.bookId === next.book.bookId)) {
    next.book.bookId = books[0]?.bookId ?? null;
  }
  if (next.book.bookId === null) {
    next.book.test = null;
    next.book.page = 1;
    return next;
  }
  const tests = testsIn(groups, next.book.bookId);
  if (next.book.test !== null && !tests.includes(next.book.test)) {
    const clamped = clamp(next.book.page, tests.length);
    next.book.test = tests[clamped - 1] ?? null;
  }
  if (next.book.test !== null) {
    const index = tests.indexOf(next.book.test);
    next.book.page = index >= 0 ? index + 1 : clamp(next.book.page, tests.length);
  } else {
    next.book.page = clamp(next.book.page, tests.length);
  }
  return next;
}

export function continuePoint(
  groups: readonly QuestionGroup[],
  activity: PaperActivity,
): { bookId: string; test: number } | null {
  const current = pickContinue(joinGroups(groups, activity));
  return current ? { bookId: current.bookId, test: current.test } : null;
}

/** 还没选过册时，落到最近草稿所在的套；没有草稿就用最新一册的第一套。 */
export function withBookDefault(
  preference: PaperBrowsePreference,
  groups: readonly QuestionGroup[],
  fallback: { bookId: string; test: number } | null,
): PaperBrowsePreference {
  if (preference.book.bookId !== null) return preference;
  const books = booksIn(groups);
  const book = (fallback && books.find((item) => item.bookId === fallback.bookId)) || books[0];
  if (!book) return preference;
  const tests = testsIn(groups, book.bookId);
  const test =
    fallback && fallback.bookId === book.bookId && tests.includes(fallback.test) ? fallback.test : (tests[0] ?? null);
  return {
    ...preference,
    book: {
      bookId: book.bookId,
      test,
      page: test === null ? 1 : Math.max(1, tests.indexOf(test) + 1),
    },
  };
}
