import { DEFAULT_BOOK_ID } from "../../config";
import type { BookCatalogEntry, ContentIndex } from "../../content/types";
import { shanghaiDay } from "../calendar";
import {
  examOfBookId,
  formatBookTitle,
  formatTestLabel,
  isCetExam,
  parseCetBookMeta,
  type ExamId,
} from "../exam";
import type { PaperActivityStore } from "../papers/storage";
import type { QuestionGroup } from "../papers/types";
import type { ShadowingStore } from "../shadowing";
import type { ProgressStore, SectionProgress } from "../storage";
import type {
  LearningPreferences,
  PaperSetBookRow,
  PaperSetDescriptor,
  QuickReserveRange,
} from "./types";

const PAPER_SET_ID_RE = /^([a-z0-9_-]+):t(\d+)$/i;
const SECTION_ID_TEST_RE = /^t(\d+)s\d+$/i;
const GROUP_ID_SET_RE = /^([a-z0-9]+)-t(\d+)(?:-|$)/i;
const IELTS_BOOK_NUM_RE = /^cam(\d+)$/i;

export function getPaperSetId(bookId: string, test: number): string {
  return `${bookId.trim()}:t${test}`;
}

export function parsePaperSetId(
  paperSetId: string,
): { bookId: string; test: number; exam: ExamId } | null {
  const match = PAPER_SET_ID_RE.exec(paperSetId.trim());
  if (!match) return null;
  const bookId = match[1];
  const test = Number(match[2]);
  if (!Number.isInteger(test) || test < 1) return null;
  return { bookId, test, exam: examOfBookId(bookId) };
}

export function paperSetIdFromSection(
  bookId: string,
  sectionId: string,
  test?: number,
): string | null {
  const cleanBook = bookId.trim() || DEFAULT_BOOK_ID;
  if (typeof test === "number" && Number.isInteger(test) && test >= 1) {
    return getPaperSetId(cleanBook, test);
  }
  const match = SECTION_ID_TEST_RE.exec(sectionId.trim());
  if (!match) return null;
  const parsedTest = Number(match[1]);
  if (!Number.isInteger(parsedTest) || parsedTest < 1) return null;
  return getPaperSetId(cleanBook, parsedTest);
}

export function paperSetIdFromProgressKey(progressKey: string): string | null {
  const trimmed = progressKey.trim();
  if (!trimmed) return null;
  const sep = trimmed.indexOf(":");
  if (sep > 0) {
    const bookId = trimmed.slice(0, sep);
    const sectionId = trimmed.slice(sep + 1);
    return paperSetIdFromSection(bookId, sectionId);
  }
  return paperSetIdFromSection(DEFAULT_BOOK_ID, trimmed);
}

export function paperSetIdFromGroupId(
  groupId: string,
  groupLookup?: ReadonlyMap<string, Pick<QuestionGroup, "bookId" | "test">>,
): string | null {
  const found = groupLookup?.get(groupId);
  if (found) return getPaperSetId(found.bookId, found.test);
  const match = GROUP_ID_SET_RE.exec(groupId.trim());
  if (!match) return null;
  const test = Number(match[2]);
  if (!Number.isInteger(test) || test < 1) return null;
  return getPaperSetId(match[1], test);
}

export function isPaperReserved(
  paperSetId: string | null | undefined,
  prefs: Pick<LearningPreferences, "reservedPaperIds">,
): boolean {
  if (!paperSetId) return false;
  return prefs.reservedPaperIds.includes(paperSetId);
}

export function getReservedPaperSets(
  exam: ExamId,
  prefs: Pick<LearningPreferences, "reservedPaperIds">,
): string[] {
  return prefs.reservedPaperIds.filter((id) => {
    const parsed = parsePaperSetId(id);
    return parsed !== null && parsed.exam === exam;
  });
}

function extractIeltsBookNumber(bookId: string, fallback?: number): number {
  const match = IELTS_BOOK_NUM_RE.exec(bookId);
  if (match) return Number(match[1]);
  return fallback ?? 0;
}

export function formatPaperSetLabel(paperSetId: string, bookTitle?: string): string {
  const parsed = parsePaperSetId(paperSetId);
  if (!parsed) return paperSetId;
  const resolvedBook =
    bookTitle ??
    formatBookTitle({
      bookId: parsed.bookId,
      bookNumber: extractIeltsBookNumber(parsed.bookId) || undefined,
      exam: parsed.exam,
    });
  const testLabel = formatTestLabel({ bookId: parsed.bookId, exam: parsed.exam }, parsed.test);
  return `${resolvedBook} · ${testLabel}`;
}

export function formatMatrixBookLabel(entry: Pick<BookCatalogEntry, "id" | "title" | "exam" | "year" | "month">): string {
  const cet = parseCetBookMeta({
    bookId: entry.id,
    exam: entry.exam,
    year: entry.year,
    month: entry.month,
  });
  if (cet) {
    return `${cet.year} 年 ${cet.month} 月`;
  }
  return entry.title;
}

export function buildPaperSetRowsFromCatalog(
  exam: ExamId,
  books: readonly { entry: BookCatalogEntry; index: ContentIndex }[],
): PaperSetBookRow[] {
  const rows: PaperSetBookRow[] = [];

  for (const { entry, index } of books) {
    const entryExam = examOfBookId(entry.id, entry.exam);
    if (entryExam !== exam) continue;

    const testNumbers = [...new Set(index.sections.map((section) => section.test))]
      .filter((n) => Number.isInteger(n) && n >= 1)
      .sort((a, b) => a - b);

    if (testNumbers.length === 0) continue;

    const cet = parseCetBookMeta({
      bookId: entry.id,
      exam: entryExam,
      year: entry.year,
      month: entry.month,
    });
    const bookNumber = isCetExam(entryExam)
      ? cet
        ? cet.year * 100 + cet.month
        : undefined
      : extractIeltsBookNumber(entry.id) || undefined;

    rows.push({
      bookId: entry.id,
      title: formatMatrixBookLabel(entry),
      exam: entryExam,
      bookNumber,
      year: cet?.year ?? entry.year,
      month: cet?.month ?? entry.month,
      sets: testNumbers.map((test) => ({
        id: getPaperSetId(entry.id, test),
        bookId: entry.id,
        test,
        exam: entryExam,
        year: cet?.year ?? entry.year,
        month: cet?.month ?? entry.month,
      })),
    });
  }

  return rows.sort((a, b) => {
    if (isCetExam(exam)) {
      const ya = a.year ?? 0;
      const yb = b.year ?? 0;
      if (ya !== yb) return yb - ya;
      const ma = a.month ?? 0;
      const mb = b.month ?? 0;
      if (ma !== mb) return mb - ma;
      return b.bookId.localeCompare(a.bookId);
    }
    const na = extractIeltsBookNumber(a.bookId, a.bookNumber);
    const nb = extractIeltsBookNumber(b.bookId, b.bookNumber);
    if (na !== nb) return nb - na;
    return b.bookId.localeCompare(a.bookId);
  });
}

/**
 * 计算「保留近一年 / 保留近两年」对应的完整套卷 ID 集合。
 * - 雅思：按当前题库最新可用册数映射（近一年 = 最新 1 册，近两年 = 最新 2 册）。
 * - 四六级：按北京时间过去完整自然年计算（如 2026 年：近一年 = 2025 年全部，近两年 = 2024–2025 年全部）。
 */
export function getQuickReservePaperSets(
  exam: ExamId,
  rows: readonly PaperSetBookRow[],
  range: QuickReserveRange,
  now: Date | number = Date.now(),
): string[] {
  const examRows = rows.filter((row) => row.exam === exam);
  if (examRows.length === 0) return [];

  if (!isCetExam(exam)) {
    const sorted = [...examRows].sort((a, b) => {
      const na = extractIeltsBookNumber(a.bookId, a.bookNumber);
      const nb = extractIeltsBookNumber(b.bookId, b.bookNumber);
      if (na !== nb) return nb - na;
      return b.bookId.localeCompare(a.bookId);
    });
    const bookCount = range === "1y" ? 1 : 2;
    return sorted.slice(0, bookCount).flatMap((row) => row.sets.map((s) => s.id));
  }

  const currentYear = Number(shanghaiDay(now).slice(0, 4));
  if (!Number.isInteger(currentYear)) return [];
  const targetYears =
    range === "1y"
      ? new Set([currentYear - 1])
      : new Set([currentYear - 1, currentYear - 2]);

  const result: string[] = [];
  for (const row of examRows) {
    const cet = parseCetBookMeta({
      bookId: row.bookId,
      exam: row.exam,
      year: row.year,
      month: row.month,
    });
    const year = row.year ?? cet?.year;
    if (year !== undefined && targetYears.has(year)) {
      for (const set of row.sets) {
        result.push(set.id);
      }
    }
  }
  return result;
}

export function hasMeaningfulSectionProgress(progress: SectionProgress | undefined): boolean {
  if (!progress) return false;
  if (progress.completedAt !== null) return true;
  if (Object.keys(progress.firstResults).length > 0) return true;
  if (Object.keys(progress.retryResults).length > 0) return true;
  if (progress.revealed.length > 0) return true;
  if (progress.currentIndex > 0) return true;
  return Object.values(progress.inputs).some((v) => v.trim().length > 0);
}

export function getHeardPaperSetIds(
  exam: ExamId,
  progress: ProgressStore,
  paperActivity: PaperActivityStore,
  options?: {
    groups?: readonly Pick<QuestionGroup, "id" | "bookId" | "test">[];
    shadowing?: ShadowingStore;
  },
): Set<string> {
  const heard = new Set<string>();
  const addIfExam = (setId: string | null) => {
    if (!setId) return;
    const parsed = parsePaperSetId(setId);
    if (parsed && parsed.exam === exam) {
      heard.add(setId);
    }
  };

  for (const [key, secProgress] of Object.entries(progress.sections)) {
    if (!hasMeaningfulSectionProgress(secProgress)) continue;
    addIfExam(paperSetIdFromProgressKey(key));
  }

  const groupLookup = options?.groups
    ? new Map(options.groups.map((g) => [g.id, g]))
    : undefined;

  for (const attempt of paperActivity.attempts) {
    addIfExam(paperSetIdFromGroupId(attempt.groupId, groupLookup));
  }
  for (const draft of Object.values(paperActivity.drafts)) {
    if (draft.filled > 0 || draft.audioTime > 0) {
      addIfExam(paperSetIdFromGroupId(draft.groupId, groupLookup));
    }
  }

  if (options?.shadowing) {
    for (const [key, secShadow] of Object.entries(options.shadowing.sections)) {
      if (Object.keys(secShadow.sentences).length === 0) continue;
      addIfExam(paperSetIdFromProgressKey(key));
    }
  }

  return heard;
}

export function isPaperSetHeard(
  paperSetId: string,
  progress: ProgressStore,
  paperActivity: PaperActivityStore,
  options?: {
    groups?: readonly Pick<QuestionGroup, "id" | "bookId" | "test">[];
    shadowing?: ShadowingStore;
  },
): boolean {
  const parsed = parsePaperSetId(paperSetId);
  if (!parsed) return false;
  return getHeardPaperSetIds(parsed.exam, progress, paperActivity, options).has(paperSetId);
}

export function getUnheardPaperSetCount(
  exam: ExamId,
  sets: readonly PaperSetDescriptor[],
  progress: ProgressStore,
  paperActivity: PaperActivityStore,
  options?: {
    groups?: readonly Pick<QuestionGroup, "id" | "bookId" | "test">[];
    shadowing?: ShadowingStore;
  },
): number {
  const heard = getHeardPaperSetIds(exam, progress, paperActivity, options);
  const uniqueIds = new Set<string>();
  for (const set of sets) {
    if (set.exam !== exam) continue;
    uniqueIds.add(set.id);
  }
  let unheard = 0;
  for (const id of uniqueIds) {
    if (!heard.has(id)) unheard += 1;
  }
  return unheard;
}

/**
 * 为今日练习卡（buildPracticeCard）提供统一的真题过滤能力：
 * 排除已留作模考的完整套卷下的所有篇目。
 */
export function filterEligiblePracticeCards<T extends { bookId: string; test: number }>(
  cards: readonly T[],
  reservedPaperIds: readonly string[],
): T[] {
  if (reservedPaperIds.length === 0) return [...cards];
  const reserved = new Set(reservedPaperIds);
  return cards.filter((card) => !reserved.has(getPaperSetId(card.bookId, card.test)));
}
