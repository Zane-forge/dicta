import { shanghaiDay } from "../calendar";
import {
  cetMaterialForPart,
  cetMaterialLabel,
  examOfBookId,
  type CetMaterialType,
  type ExamId,
} from "../exam";
import type { ErrorType } from "../judge";
import { derivePaperItems, deriveWordItems } from "../notebook/viewModel";
import { paperErrorCounts, type PaperAttemptRecord } from "../papers/storage";
import type { QuestionGroup, QuestionKind } from "../papers/types";
import { computeStreakStats, offsetDayKey } from "../points/rules";
import { canonicalSectionKey } from "../storage/progress";
import type { BlankAttempt } from "../storage/types";
import type {
  AccuracyTrendPoint,
  AccuracyTrendStats,
  AccumulationStats,
  ActivityHeatmapStats,
  DigestionStats,
  ErrorDiagnosisRow,
  ErrorDiagnosisStats,
  HeatmapCell,
  StatsInput,
  StatsRange,
  StatsSnapshot,
  StrengthRow,
  StubbornWordItem,
} from "./types";

const WEEKDAY_LABELS = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"] as const;
const CANONICAL_ERROR_ORDER: readonly ErrorType[] = ["misheard", "spelling", "plural", "wordCount", "empty"];
const IELTS_KINDS: readonly { key: QuestionKind; label: string }[] = [
  { key: "completion", label: "填空" },
  { key: "choice", label: "选择" },
  { key: "matching", label: "匹配" },
  { key: "map", label: "地图" },
];
const CET4_MATERIALS: readonly CetMaterialType[] = ["news", "conversation", "passage"];
const CET6_MATERIALS: readonly CetMaterialType[] = ["conversation", "passage", "lecture"];
const HEATMAP_DAYS = 40;
const MAX_TREND_BUCKETS = 14;

function toDayKey(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return null;
  return shanghaiDay(ms);
}

function toTimestamp(iso: string | null | undefined): number | null {
  if (!iso) return null;
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? ms : null;
}

function weekdayLabel(dayKey: string): string {
  const dt = new Date(`${dayKey}T12:00:00Z`);
  return WEEKDAY_LABELS[dt.getUTCDay()] ?? dayKey.slice(5);
}

function shortDateLabel(dayKey: string): string {
  return `${dayKey.slice(5, 7)}/${dayKey.slice(8, 10)}`;
}

function isInDayRange(dayKey: string, startDay: string | null, endDay: string): boolean {
  if (dayKey > endDay) return false;
  if (startDay !== null && dayKey < startDay) return false;
  return true;
}

function rangeStartDay(range: StatsRange, today: string): string | null {
  if (range === "7d") return offsetDayKey(today, -6);
  if (range === "30d") return offsetDayKey(today, -29);
  return null;
}

function bookIdFromSectionKey(rawKey: string): string | null {
  const canonical = canonicalSectionKey(rawKey);
  if (!canonical) return null;
  const sep = canonical.indexOf(":");
  return sep > 0 ? canonical.slice(0, sep) : null;
}

function accuracyOfBlankMap(map: Record<string, BlankAttempt>): number | null {
  const entries = Object.values(map);
  if (entries.length === 0) return null;
  let correct = 0;
  for (const item of entries) {
    if (item.result.correct) correct += 1;
  }
  return Math.round((correct / entries.length) * 100);
}

interface TrendRecord {
  kind: "first" | "retry";
  accuracy: number;
  dayKey: string;
  ts: number;
}

function meanOf(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  let sum = 0;
  for (const v of values) sum += v;
  return sum / values.length;
}

function computeTrend(
  exam: ExamId,
  range: StatsRange,
  today: string,
  examAttempts: readonly PaperAttemptRecord[],
  progress: StatsInput["progress"],
): AccuracyTrendStats {
  const records: TrendRecord[] = [];

  // 1. Paper attempts: group by groupId, sort ascending by submittedAt -> 1st is first, 2nd+ is retry
  const byGroup = new Map<string, PaperAttemptRecord[]>();
  for (const attempt of examAttempts) {
    const list = byGroup.get(attempt.groupId);
    if (list) list.push(attempt);
    else byGroup.set(attempt.groupId, [attempt]);
  }
  for (const groupAttempts of byGroup.values()) {
    const sorted = [...groupAttempts].sort((a, b) => {
      const ta = toTimestamp(a.submittedAt) ?? 0;
      const tb = toTimestamp(b.submittedAt) ?? 0;
      return ta - tb || a.id.localeCompare(b.id);
    });
    sorted.forEach((attempt, idx) => {
      const ts = toTimestamp(attempt.submittedAt);
      const dayKey = toDayKey(attempt.submittedAt);
      if (ts === null || dayKey === null) return;
      records.push({
        kind: idx === 0 ? "first" : "retry",
        accuracy: attempt.accuracy,
        dayKey,
        ts,
      });
    });
  }

  // 2. Intensive sections: firstResults -> first, merged retryResults -> retry
  for (const [rawKey, sec] of Object.entries(progress.sections)) {
    const bookId = bookIdFromSectionKey(rawKey);
    if (!bookId || examOfBookId(bookId) !== exam) continue;
    if (!sec.completedAt) continue;
    const ts = toTimestamp(sec.completedAt);
    const dayKey = toDayKey(sec.completedAt);
    if (ts === null || dayKey === null) continue;

    const firstAcc = accuracyOfBlankMap(sec.firstResults);
    if (firstAcc !== null) {
      records.push({ kind: "first", accuracy: firstAcc, dayKey, ts });
    }
    if (Object.keys(sec.retryResults).length > 0) {
      const merged: Record<string, BlankAttempt> = { ...sec.firstResults, ...sec.retryResults };
      const retryAcc = accuracyOfBlankMap(merged);
      if (retryAcc !== null) {
        records.push({ kind: "retry", accuracy: retryAcc, dayKey, ts });
      }
    }
  }

  const startDay = rangeStartDay(range, today);
  const inRange = records.filter((r) => isInDayRange(r.dayKey, startDay, today));
  const currentMean = meanOf(inRange.map((r) => r.accuracy));
  const overallAccuracy = currentMean === null ? null : Math.round(currentMean);

  // Delta vs previous period
  let deltaPercent: number | null = null;
  if (range === "7d" && currentMean !== null) {
    const prevStart = offsetDayKey(today, -13);
    const prevEnd = offsetDayKey(today, -7);
    const prevMean = meanOf(
      records.filter((r) => isInDayRange(r.dayKey, prevStart, prevEnd)).map((r) => r.accuracy),
    );
    if (prevMean !== null) {
      deltaPercent = Math.round((currentMean - prevMean) * 10) / 10;
    }
  } else if (range === "30d" && currentMean !== null) {
    const prevStart = offsetDayKey(today, -59);
    const prevEnd = offsetDayKey(today, -30);
    const prevMean = meanOf(
      records.filter((r) => isInDayRange(r.dayKey, prevStart, prevEnd)).map((r) => r.accuracy),
    );
    if (prevMean !== null) {
      deltaPercent = Math.round((currentMean - prevMean) * 10) / 10;
    }
  } else if (range === "all") {
    const sortedAll = [...inRange].sort((a, b) => a.ts - b.ts);
    if (sortedAll.length >= 11) {
      const recentMean = meanOf(sortedAll.slice(-10).map((r) => r.accuracy));
      const earlierMean = meanOf(sortedAll.slice(0, -10).map((r) => r.accuracy));
      if (recentMean !== null && earlierMean !== null) {
        deltaPercent = Math.round((recentMean - earlierMean) * 10) / 10;
      }
    }
  }

  // Group in-range records by dayKey
  const byDay = new Map<string, { first: number[]; retry: number[] }>();
  for (const r of inRange) {
    const bucket = byDay.get(r.dayKey) ?? { first: [], retry: [] };
    if (r.kind === "first") bucket.first.push(r.accuracy);
    else bucket.retry.push(r.accuracy);
    byDay.set(r.dayKey, bucket);
  }

  let points: AccuracyTrendPoint[] = [];
  if (range === "7d") {
    points = Array.from({ length: 7 }, (_, i) => {
      const dayKey = offsetDayKey(today, i - 6);
      const bucket = byDay.get(dayKey);
      const firstMean = bucket ? meanOf(bucket.first) : null;
      const retryMean = bucket ? meanOf(bucket.retry) : null;
      return {
        label: weekdayLabel(dayKey),
        dayKey,
        firstAccuracy: firstMean === null ? null : Math.round(firstMean),
        retryAccuracy: retryMean === null ? null : Math.round(retryMean),
        firstCount: bucket?.first.length ?? 0,
        retryCount: bucket?.retry.length ?? 0,
      };
    });
  } else {
    const activeDays = [...byDay.keys()].sort();
    if (activeDays.length <= MAX_TREND_BUCKETS) {
      points = activeDays.map((dayKey) => {
        const bucket = byDay.get(dayKey)!;
        const firstMean = meanOf(bucket.first);
        const retryMean = meanOf(bucket.retry);
        return {
          label: shortDateLabel(dayKey),
          dayKey,
          firstAccuracy: firstMean === null ? null : Math.round(firstMean),
          retryAccuracy: retryMean === null ? null : Math.round(retryMean),
          firstCount: bucket.first.length,
          retryCount: bucket.retry.length,
        };
      });
    } else {
      // Evenly merge into MAX_TREND_BUCKETS buckets
      points = [];
      for (let b = 0; b < MAX_TREND_BUCKETS; b += 1) {
        const startIdx = Math.floor((b * activeDays.length) / MAX_TREND_BUCKETS);
        const endIdx = Math.floor(((b + 1) * activeDays.length) / MAX_TREND_BUCKETS);
        const slice = activeDays.slice(startIdx, Math.max(startIdx + 1, endIdx));
        const firstVals: number[] = [];
        const retryVals: number[] = [];
        for (const dayKey of slice) {
          const bucket = byDay.get(dayKey);
          if (!bucket) continue;
          firstVals.push(...bucket.first);
          retryVals.push(...bucket.retry);
        }
        const lastDay = slice[slice.length - 1]!;
        const firstMean = meanOf(firstVals);
        const retryMean = meanOf(retryVals);
        points.push({
          label: shortDateLabel(lastDay),
          dayKey: lastDay,
          firstAccuracy: firstMean === null ? null : Math.round(firstMean),
          retryAccuracy: retryMean === null ? null : Math.round(retryMean),
          firstCount: firstVals.length,
          retryCount: retryVals.length,
        });
      }
    }
  }

  return {
    overallAccuracy,
    deltaPercent,
    points,
    hasFirstData: points.some((p) => p.firstAccuracy !== null),
    hasRetryData: points.some((p) => p.retryAccuracy !== null),
  };
}

function computeStrengths(
  exam: ExamId,
  range: StatsRange,
  today: string,
  examAttempts: readonly PaperAttemptRecord[],
  groupById: ReadonlyMap<string, QuestionGroup>,
): StrengthRow[] {
  const startDay = rangeStartDay(range, today);
  const inRangeAttempts = examAttempts.filter((a) => {
    const dayKey = toDayKey(a.submittedAt);
    return dayKey !== null && isInDayRange(dayKey, startDay, today);
  });

  if (exam === "ielts") {
    const totals = new Map<QuestionKind, { correct: number; total: number }>();
    for (const { key } of IELTS_KINDS) totals.set(key, { correct: 0, total: 0 });
    for (const attempt of inRangeAttempts) {
      const group = groupById.get(attempt.groupId);
      const primaryKind = group?.kinds[0];
      if (!primaryKind) continue;
      const acc = totals.get(primaryKind);
      if (!acc) continue;
      acc.correct += attempt.correct;
      acc.total += attempt.total;
    }
    return IELTS_KINDS.map(({ key, label }) => {
      const acc = totals.get(key)!;
      return {
        key,
        label,
        accuracy: acc.total > 0 ? Math.round((acc.correct / acc.total) * 100) : null,
        correct: acc.correct,
        total: acc.total,
      };
    });
  }

  const materials = exam === "cet4" ? CET4_MATERIALS : CET6_MATERIALS;
  const totals = new Map<CetMaterialType, { correct: number; total: number }>();
  for (const m of materials) totals.set(m, { correct: 0, total: 0 });

  for (const attempt of inRangeAttempts) {
    const group = groupById.get(attempt.groupId);
    if (!group) continue;
    const mat = group.materialType ?? cetMaterialForPart(exam, group.part);
    if (!mat) continue;
    const acc = totals.get(mat);
    if (!acc) continue;
    acc.correct += attempt.correct;
    acc.total += attempt.total;
  }

  return materials.map((key) => {
    const acc = totals.get(key)!;
    return {
      key,
      label: cetMaterialLabel(key),
      accuracy: acc.total > 0 ? Math.round((acc.correct / acc.total) * 100) : null,
      correct: acc.correct,
      total: acc.total,
    };
  });
}

function computeErrors(
  exam: ExamId,
  range: StatsRange,
  today: string,
  examAttempts: readonly PaperAttemptRecord[],
  progress: StatsInput["progress"],
): ErrorDiagnosisStats {
  const startDay = rangeStartDay(range, today);
  const counts = new Map<ErrorType, number>();
  for (const t of CANONICAL_ERROR_ORDER) counts.set(t, 0);

  // Intensive completed sections in range
  for (const [rawKey, sec] of Object.entries(progress.sections)) {
    const bookId = bookIdFromSectionKey(rawKey);
    if (!bookId || examOfBookId(bookId) !== exam) continue;
    const dayKey = toDayKey(sec.completedAt);
    if (!dayKey || !isInDayRange(dayKey, startDay, today)) continue;
    for (const attempt of Object.values(sec.firstResults)) {
      if (!attempt.result.correct && attempt.result.errorType) {
        counts.set(attempt.result.errorType, (counts.get(attempt.result.errorType) ?? 0) + 1);
      }
    }
  }

  // Paper attempts in range
  for (const attempt of examAttempts) {
    const dayKey = toDayKey(attempt.submittedAt);
    if (!dayKey || !isInDayRange(dayKey, startDay, today)) continue;
    for (const item of paperErrorCounts(attempt.items)) {
      counts.set(item.type, (counts.get(item.type) ?? 0) + item.count);
    }
  }

  let totalErrors = 0;
  for (const c of counts.values()) totalErrors += c;

  const orderIndex = new Map<ErrorType, number>(CANONICAL_ERROR_ORDER.map((t, i) => [t, i]));
  const rows: ErrorDiagnosisRow[] = CANONICAL_ERROR_ORDER.map((type) => {
    const count = counts.get(type) ?? 0;
    return {
      type,
      count,
      percent: totalErrors > 0 ? Math.round((count / totalErrors) * 100) : 0,
    };
  }).sort((a, b) => b.count - a.count || (orderIndex.get(a.type) ?? 0) - (orderIndex.get(b.type) ?? 0));

  return { totalErrors, rows };
}

function heatmapLevel(count: number): HeatmapCell["level"] {
  if (count <= 0) return 0;
  if (count === 1) return 1;
  if (count <= 3) return 2;
  if (count <= 6) return 3;
  return 4;
}

function computeHeatmap(input: StatsInput, today: string): ActivityHeatmapStats {
  const countsByDay = new Map<string, number>();
  const bump = (iso: string | null | undefined) => {
    const dayKey = toDayKey(iso);
    if (!dayKey) return;
    countsByDay.set(dayKey, (countsByDay.get(dayKey) ?? 0) + 1);
  };

  for (const sec of Object.values(input.progress.sections)) {
    bump(sec.completedAt);
  }
  for (const attempt of input.paperActivity.attempts) {
    bump(attempt.submittedAt);
  }
  for (const entry of input.notebook.entries) {
    bump(entry.createdAt);
  }
  for (const redo of input.links.redos) {
    bump(redo.createdAt);
  }

  if (input.cloudCheckIn?.recentDays) {
    for (const dayKey of input.cloudCheckIn.recentDays) {
      if (/^\d{4}-\d{2}-\d{2}$/.test(dayKey)) {
        countsByDay.set(dayKey, Math.max(1, countsByDay.get(dayKey) ?? 0));
      }
    }
  }

  const cells: HeatmapCell[] = Array.from({ length: HEATMAP_DAYS }, (_, i) => {
    const dayKey = offsetDayKey(today, i - (HEATMAP_DAYS - 1));
    const count = countsByDay.get(dayKey) ?? 0;
    return {
      dayKey,
      count,
      level: heatmapLevel(count),
    };
  });

  const sortedActiveDays = [...countsByDay.keys()].sort();
  const monthPrefix = today.slice(0, 7);
  let monthActiveDays = 0;
  for (const dayKey of sortedActiveDays) {
    if (dayKey.startsWith(monthPrefix)) monthActiveDays += 1;
  }

  const streakDays = input.cloudCheckIn
    ? input.cloudCheckIn.currentStreak
    : computeStreakStats(sortedActiveDays, today).currentStreak;

  const totalActiveDays = input.cloudCheckIn
    ? Math.max(sortedActiveDays.length, input.cloudCheckIn.totalDays)
    : sortedActiveDays.length;

  return {
    cells,
    streakDays,
    monthActiveDays,
    totalActiveDays,
  };
}

function computeAccumulation(
  exam: ExamId,
  examAttempts: readonly PaperAttemptRecord[],
  progress: StatsInput["progress"],
): AccumulationStats {
  let intensiveSections = 0;
  for (const [rawKey, sec] of Object.entries(progress.sections)) {
    const bookId = bookIdFromSectionKey(rawKey);
    if (!bookId || examOfBookId(bookId) !== exam) continue;
    if (sec.completedAt !== null) intensiveSections += 1;
  }

  let paperQuestions = 0;
  let stamps = 0;
  for (const attempt of examAttempts) {
    paperQuestions += attempt.total;
    if (attempt.stamped === true) stamps += 1;
  }

  return {
    intensiveSections,
    paperQuestions,
    stamps,
  };
}

function topErrorTypesForOccurrences(errorTypes: readonly (ErrorType | null)[]): ErrorType[] {
  const counts = new Map<ErrorType, number>();
  for (const et of errorTypes) {
    if (!et) continue;
    counts.set(et, (counts.get(et) ?? 0) + 1);
  }
  const orderIndex = new Map<ErrorType, number>(CANONICAL_ERROR_ORDER.map((t, i) => [t, i]));
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || (orderIndex.get(a[0]) ?? 0) - (orderIndex.get(b[0]) ?? 0))
    .slice(0, 2)
    .map(([type]) => type);
}

function computeDigestion(input: StatsInput): DigestionStats {
  const emptySources = { sections: new Map(), papers: new Map() };
  const wordItems = deriveWordItems({
    notebook: input.notebook,
    links: input.links,
    sources: emptySources,
    sourceFilter: "all",
    query: "",
  });
  const paperItems = derivePaperItems({
    activity: input.paperActivity,
    links: input.links,
    sources: emptySources,
    kindFilter: "all",
    query: "",
  });

  interface ExamWordStat {
    wordId: string;
    answer: string;
    wrongCount: number;
    latestAt: string;
    mastered: boolean;
    errorTypes: ErrorType[];
  }

  const examWrongWords: ExamWordStat[] = [];
  for (const item of wordItems) {
    const examWrongOccs = item.occurrences.filter(
      (occ) => occ.kind === "wrong" && examOfBookId(occ.bookId) === input.exam,
    );
    if (examWrongOccs.length === 0) continue;
    const mastered = item.redos.length > 0 && item.redos[0]?.correct === true;
    const latestAt = examWrongOccs.reduce(
      (max, occ) => (occ.createdAt > max ? occ.createdAt : max),
      examWrongOccs[0]!.createdAt,
    );
    examWrongWords.push({
      wordId: item.id,
      answer: item.answer,
      wrongCount: examWrongOccs.length,
      latestAt,
      mastered,
      errorTypes: topErrorTypesForOccurrences(examWrongOccs.map((o) => o.errorType)),
    });
  }

  const examWrongPapers = paperItems.filter(
    (item) => examOfBookId(item.bookId) === input.exam && item.wrongCount > 0,
  );

  const totalCount = examWrongWords.length + examWrongPapers.length;
  const masteredCount =
    examWrongWords.filter((w) => w.mastered).length +
    examWrongPapers.filter((p) => p.mastered).length;
  const percent = totalCount > 0 ? Math.round((masteredCount / totalCount) * 100) : 0;

  const topStubborn: StubbornWordItem[] = examWrongWords
    .filter((w) => !w.mastered)
    .sort((a, b) => b.wrongCount - a.wrongCount || b.latestAt.localeCompare(a.latestAt) || a.wordId.localeCompare(b.wordId))
    .slice(0, 3)
    .map((w) => ({
      wordId: w.wordId,
      answer: w.answer,
      wrongCount: w.wrongCount,
      errorTypes: w.errorTypes,
    }));

  return {
    masteredCount,
    totalCount,
    percent,
    topStubborn,
  };
}

export function computeStats(input: StatsInput): StatsSnapshot {
  const now = input.now ?? new Date();
  const today = shanghaiDay(now);

  const groupById = new Map<string, QuestionGroup>();
  for (const group of input.catalog) {
    groupById.set(group.id, group);
  }

  const examAttempts = input.paperActivity.attempts.filter((attempt) => {
    const group = groupById.get(attempt.groupId);
    if (!group) return false;
    return examOfBookId(group.bookId, group.exam) === input.exam;
  });

  return {
    exam: input.exam,
    range: input.range,
    trend: computeTrend(input.exam, input.range, today, examAttempts, input.progress),
    strengths: computeStrengths(input.exam, input.range, today, examAttempts, groupById),
    errors: computeErrors(input.exam, input.range, today, examAttempts, input.progress),
    heatmap: computeHeatmap(input, today),
    accumulation: computeAccumulation(input.exam, examAttempts, input.progress),
    digestion: computeDigestion(input),
  };
}
