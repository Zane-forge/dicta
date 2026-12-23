import { shanghaiDay } from "../calendar";
import type { ErrorType } from "../judge";
import { emptyListeningTimeStore } from "../listeningTime";
import { derivePaperItems, deriveWordItems } from "../notebook/viewModel";
import { paperErrorCounts, type PaperAttemptRecord } from "../papers/storage";
import { computeStreakStats, offsetDayKey } from "../points/rules";
import { emptyShadowingStore } from "../shadowing";
import type {
  ActivityHeatmapStats,
  AssetWallStats,
  ConquestStats,
  ErrorDiagnosisRow,
  ErrorDiagnosisStats,
  GrowthTrendPoint,
  GrowthTrendStats,
  HeatmapCell,
  NextTargetWordItem,
  PracticeMapRow,
  StatsInput,
  StatsRange,
  StatsSnapshot,
} from "./types";

const WEEKDAY_LABELS = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"] as const;
const CANONICAL_ERROR_ORDER: readonly ErrorType[] = ["misheard", "spelling", "plural", "wordCount", "empty"];
const HEATMAP_DAYS = 40;
const MAX_TREND_BUCKETS = 14;
/** 历史旧记录缺少真实播放埋点时的保底估算系数（方案 A） */
const FALLBACK_SEC_PER_PAPER_QUESTION = 35;
const FALLBACK_SEC_PER_INTENSIVE_BLANK = 18;
const FALLBACK_SEC_PER_SHADOWING_ATTEMPT = 10;

function toDayKey(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return null;
  return shanghaiDay(ms);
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

function secondsToDisplayMinutes(seconds: number): number {
  if (!Number.isFinite(seconds) || seconds <= 0) return 0;
  return Math.max(1, Math.round(seconds / 60));
}

function isDailyGroupId(groupId: string): boolean {
  return groupId.startsWith("daily-");
}

function attemptFallbackDurationSec(attempt: PaperAttemptRecord): number {
  return Math.max(1, attempt.total) * FALLBACK_SEC_PER_PAPER_QUESTION;
}

function computeGrowth(input: StatsInput, today: string): GrowthTrendStats {
  const listeningTime = input.listeningTime ?? emptyListeningTimeStore();
  const shadowing = input.shadowing ?? emptyShadowingStore();

  const fallbackSecByDay = new Map<string, number>();
  const activitiesByDay = new Map<string, number>();

  const bumpMap = (map: Map<string, number>, dayKey: string | null, delta: number) => {
    if (!dayKey || delta <= 0) return;
    map.set(dayKey, (map.get(dayKey) ?? 0) + delta);
  };

  // 1. 刷题 / 每日精听 / 导入听力
  for (const attempt of input.paperActivity.attempts) {
    const dayKey = toDayKey(attempt.submittedAt);
    if (!dayKey) continue;
    bumpMap(activitiesByDay, dayKey, 1);
    bumpMap(fallbackSecByDay, dayKey, attemptFallbackDurationSec(attempt));
  }

  // 2. 逐句精听完成节
  for (const sec of Object.values(input.progress.sections)) {
    const dayKey = toDayKey(sec.completedAt);
    if (!dayKey) continue;
    bumpMap(activitiesByDay, dayKey, 1);
    const blankCount = Math.max(1, Object.keys(sec.firstResults).length);
    bumpMap(fallbackSecByDay, dayKey, blankCount * FALLBACK_SEC_PER_INTENSIVE_BLANK);
  }

  // 3. 开口跟读
  for (const sec of Object.values(shadowing.sections)) {
    for (const sentence of Object.values(sec.sentences)) {
      const dayKey = toDayKey(sentence.updatedAt);
      if (!dayKey) continue;
      const attempts = Math.max(1, sentence.attempts);
      bumpMap(activitiesByDay, dayKey, attempts);
      bumpMap(fallbackSecByDay, dayKey, attempts * FALLBACK_SEC_PER_SHADOWING_ATTEMPT);
    }
  }

  // 4. 错词重练
  for (const redo of input.links.redos) {
    const dayKey = toDayKey(redo.createdAt);
    if (!dayKey) continue;
    bumpMap(activitiesByDay, dayKey, 1);
  }

  // 合并所有出现过的自然日（含真实播放时长记录日）
  const allDaySet = new Set<string>();
  for (const dayKey of Object.keys(listeningTime.byDay)) allDaySet.add(dayKey);
  for (const dayKey of fallbackSecByDay.keys()) allDaySet.add(dayKey);
  for (const dayKey of activitiesByDay.keys()) allDaySet.add(dayKey);

  // 方案 A：每天有效磨耳朵时长 = max(真实播放秒数, 历史完成素材原音频时长保底)
  const effectiveSecByDay = new Map<string, number>();
  for (const dayKey of allDaySet) {
    const tracked = listeningTime.byDay[dayKey] ?? 0;
    const fallback = fallbackSecByDay.get(dayKey) ?? 0;
    const effective = Math.max(tracked, fallback);
    if (effective > 0) effectiveSecByDay.set(dayKey, effective);
  }

  const startDay = rangeStartDay(input.range, today);
  const inRangeDays = [...allDaySet]
    .filter((dayKey) => isInDayRange(dayKey, startDay, today))
    .sort();

  let totalSeconds = 0;
  let totalActivities = 0;
  for (const dayKey of inRangeDays) {
    totalSeconds += effectiveSecByDay.get(dayKey) ?? 0;
    totalActivities += activitiesByDay.get(dayKey) ?? 0;
  }
  const totalMinutes = secondsToDisplayMinutes(totalSeconds);
  const hasData = totalSeconds > 0 || totalActivities > 0;

  let points: GrowthTrendPoint[] = [];
  if (input.range === "7d") {
    let runningSec = 0;
    let runningAct = 0;
    points = Array.from({ length: 7 }, (_, i) => {
      const dayKey = offsetDayKey(today, i - 6);
      const daySec = effectiveSecByDay.get(dayKey) ?? 0;
      const dayAct = activitiesByDay.get(dayKey) ?? 0;
      runningSec += daySec;
      runningAct += dayAct;
      return {
        label: weekdayLabel(dayKey),
        dayKey,
        dailyMinutes: secondsToDisplayMinutes(daySec),
        cumulativeMinutes: secondsToDisplayMinutes(runningSec),
        dailyActivities: dayAct,
        cumulativeActivities: runningAct,
      };
    });
  } else if (inRangeDays.length > 0) {
    if (inRangeDays.length <= MAX_TREND_BUCKETS) {
      let runningSec = 0;
      let runningAct = 0;
      points = inRangeDays.map((dayKey) => {
        const daySec = effectiveSecByDay.get(dayKey) ?? 0;
        const dayAct = activitiesByDay.get(dayKey) ?? 0;
        runningSec += daySec;
        runningAct += dayAct;
        return {
          label: shortDateLabel(dayKey),
          dayKey,
          dailyMinutes: secondsToDisplayMinutes(daySec),
          cumulativeMinutes: secondsToDisplayMinutes(runningSec),
          dailyActivities: dayAct,
          cumulativeActivities: runningAct,
        };
      });
    } else {
      let runningSec = 0;
      let runningAct = 0;
      points = [];
      for (let b = 0; b < MAX_TREND_BUCKETS; b += 1) {
        const startIdx = Math.floor((b * inRangeDays.length) / MAX_TREND_BUCKETS);
        const endIdx = Math.floor(((b + 1) * inRangeDays.length) / MAX_TREND_BUCKETS);
        const slice = inRangeDays.slice(startIdx, Math.max(startIdx + 1, endIdx));
        let bucketSec = 0;
        let bucketAct = 0;
        for (const dayKey of slice) {
          bucketSec += effectiveSecByDay.get(dayKey) ?? 0;
          bucketAct += activitiesByDay.get(dayKey) ?? 0;
        }
        runningSec += bucketSec;
        runningAct += bucketAct;
        const lastDay = slice[slice.length - 1]!;
        points.push({
          label: shortDateLabel(lastDay),
          dayKey: lastDay,
          dailyMinutes: secondsToDisplayMinutes(bucketSec),
          cumulativeMinutes: secondsToDisplayMinutes(runningSec),
          dailyActivities: bucketAct,
          cumulativeActivities: runningAct,
        });
      }
    }

    // 只有 1 个数据点时，前置一个“起步”点，视觉上呈现清晰的向上爬坡感
    if (points.length === 1 && hasData) {
      const only = points[0]!;
      const prevDay = offsetDayKey(only.dayKey, -1);
      points = [
        {
          label: "起步",
          dayKey: prevDay,
          dailyMinutes: 0,
          cumulativeMinutes: 0,
          dailyActivities: 0,
          cumulativeActivities: 0,
        },
        only,
      ];
    }
  }

  return {
    totalSeconds,
    totalMinutes,
    totalActivities,
    points,
    hasData,
  };
}

function computePracticeMap(input: StatsInput, today: string): PracticeMapRow[] {
  const startDay = rangeStartDay(input.range, today);
  const shadowing = input.shadowing ?? emptyShadowingStore();

  let paperQuestions = 0;
  let dailyCount = 0;
  for (const attempt of input.paperActivity.attempts) {
    const dayKey = toDayKey(attempt.submittedAt);
    if (!dayKey || !isInDayRange(dayKey, startDay, today)) continue;
    if (isDailyGroupId(attempt.groupId)) {
      dailyCount += 1;
    } else {
      paperQuestions += attempt.total;
    }
  }

  let intensiveBlanks = 0;
  for (const sec of Object.values(input.progress.sections)) {
    const dayKey = toDayKey(sec.completedAt);
    if (!dayKey || !isInDayRange(dayKey, startDay, today)) continue;
    intensiveBlanks += Object.keys(sec.firstResults).length;
  }

  let shadowingSentences = 0;
  for (const sec of Object.values(shadowing.sections)) {
    for (const sentence of Object.values(sec.sentences)) {
      const dayKey = toDayKey(sentence.updatedAt);
      if (!dayKey || !isInDayRange(dayKey, startDay, today)) continue;
      shadowingSentences += 1;
    }
  }

  let redoCount = 0;
  for (const redo of input.links.redos) {
    const dayKey = toDayKey(redo.createdAt);
    if (!dayKey || !isInDayRange(dayKey, startDay, today)) continue;
    redoCount += 1;
  }

  const rawRows = [
    { key: "paper" as const, label: "真题刷题", count: paperQuestions, unit: "题" },
    { key: "intensive" as const, label: "逐句精听", count: intensiveBlanks, unit: "词" },
    { key: "daily" as const, label: "每日精听", count: dailyCount, unit: "篇" },
    { key: "shadowing" as const, label: "开口跟读", count: shadowingSentences, unit: "句" },
    { key: "redo" as const, label: "错词巩固", count: redoCount, unit: "次" },
  ];

  const maxCount = Math.max(0, ...rawRows.map((r) => r.count));
  return rawRows.map((row) => ({
    ...row,
    percent: maxCount > 0 && row.count > 0 ? Math.max(12, Math.round((row.count / maxCount) * 100)) : 0,
  }));
}

function computeErrors(input: StatsInput, today: string): ErrorDiagnosisStats {
  const startDay = rangeStartDay(input.range, today);
  const counts = new Map<ErrorType, number>();
  for (const t of CANONICAL_ERROR_ORDER) counts.set(t, 0);

  for (const sec of Object.values(input.progress.sections)) {
    const dayKey = toDayKey(sec.completedAt);
    if (!dayKey || !isInDayRange(dayKey, startDay, today)) continue;
    for (const attempt of Object.values(sec.firstResults)) {
      if (!attempt.result.correct && attempt.result.errorType) {
        counts.set(attempt.result.errorType, (counts.get(attempt.result.errorType) ?? 0) + 1);
      }
    }
  }

  for (const attempt of input.paperActivity.attempts) {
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
  const shadowing = input.shadowing ?? emptyShadowingStore();
  const listeningTime = input.listeningTime ?? emptyListeningTimeStore();
  const countsByDay = new Map<string, number>();

  const bump = (iso: string | null | undefined, delta = 1) => {
    const dayKey = toDayKey(iso);
    if (!dayKey) return;
    countsByDay.set(dayKey, (countsByDay.get(dayKey) ?? 0) + delta);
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
  for (const sec of Object.values(shadowing.sections)) {
    for (const sentence of Object.values(sec.sentences)) {
      bump(sentence.updatedAt);
    }
  }
  for (const [dayKey, sec] of Object.entries(listeningTime.byDay)) {
    if (sec > 0 && /^\d{4}-\d{2}-\d{2}$/.test(dayKey)) {
      countsByDay.set(dayKey, Math.max(1, countsByDay.get(dayKey) ?? 0));
    }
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
      isToday: dayKey === today,
    };
  });

  const sortedActiveDays = [...countsByDay.keys()].sort();
  const monthPrefix = today.slice(0, 7);
  let monthActiveDays = 0;
  for (const dayKey of sortedActiveDays) {
    if (dayKey.startsWith(monthPrefix)) monthActiveDays += 1;
  }

  const localStreak = computeStreakStats(sortedActiveDays, today);
  const streakDays = input.cloudCheckIn
    ? Math.max(input.cloudCheckIn.currentStreak, localStreak.currentStreak)
    : localStreak.currentStreak;
  const longestStreak = input.cloudCheckIn
    ? Math.max(input.cloudCheckIn.longestStreak, localStreak.longestStreak)
    : localStreak.longestStreak;
  const totalActiveDays = input.cloudCheckIn
    ? Math.max(sortedActiveDays.length, input.cloudCheckIn.totalDays)
    : sortedActiveDays.length;

  return {
    cells,
    streakDays,
    longestStreak,
    monthActiveDays,
    totalActiveDays,
  };
}

function computeAssets(input: StatsInput, today: string): AssetWallStats {
  const startDay = rangeStartDay(input.range, today);
  const shadowing = input.shadowing ?? emptyShadowingStore();

  let intensiveCorrectWords = 0;
  let intensiveSections = 0;
  for (const sec of Object.values(input.progress.sections)) {
    const dayKey = toDayKey(sec.completedAt);
    if (!dayKey || !isInDayRange(dayKey, startDay, today)) continue;
    intensiveSections += 1;
    const merged = { ...sec.firstResults, ...sec.retryResults };
    for (const attempt of Object.values(merged)) {
      if (attempt.result.correct) intensiveCorrectWords += 1;
    }
  }

  let paperCorrectQuestions = 0;
  let stamps = 0;
  for (const attempt of input.paperActivity.attempts) {
    const dayKey = toDayKey(attempt.submittedAt);
    if (!dayKey || !isInDayRange(dayKey, startDay, today)) continue;
    paperCorrectQuestions += attempt.correct;
    if (attempt.stamped === true) stamps += 1;
  }

  let shadowingSentences = 0;
  let shadowingAttempts = 0;
  for (const sec of Object.values(shadowing.sections)) {
    for (const sentence of Object.values(sec.sentences)) {
      const dayKey = toDayKey(sentence.updatedAt);
      if (!dayKey || !isInDayRange(dayKey, startDay, today)) continue;
      shadowingSentences += 1;
      shadowingAttempts += Math.max(1, sentence.attempts);
    }
  }

  const totalPoints =
    input.cloudPointsTotal !== undefined && input.cloudPointsTotal !== null
      ? input.cloudPointsTotal
      : input.cloudCheckIn
        ? input.cloudCheckIn.pointsBalance
        : null;

  return {
    conqueredItems: intensiveCorrectWords + paperCorrectQuestions,
    shadowingSentences,
    shadowingAttempts,
    intensiveSections,
    stamps,
    totalPoints,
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

function computeConquest(input: StatsInput): ConquestStats {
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

  interface WordStat {
    wordId: string;
    answer: string;
    wrongCount: number;
    latestAt: string;
    mastered: boolean;
    errorTypes: ErrorType[];
  }

  const wrongWords: WordStat[] = [];
  for (const item of wordItems) {
    const wrongOccs = item.occurrences.filter((occ) => occ.kind === "wrong");
    if (wrongOccs.length === 0) continue;
    const mastered = item.redos.length > 0 && item.redos[0]?.correct === true;
    const latestAt = wrongOccs.reduce(
      (max, occ) => (occ.createdAt > max ? occ.createdAt : max),
      wrongOccs[0]!.createdAt,
    );
    wrongWords.push({
      wordId: item.id,
      answer: item.answer,
      wrongCount: wrongOccs.length,
      latestAt,
      mastered,
      errorTypes: topErrorTypesForOccurrences(wrongOccs.map((o) => o.errorType)),
    });
  }

  const wrongPapers = paperItems.filter((item) => item.wrongCount > 0);

  const conqueredCount =
    wrongWords.filter((w) => w.mastered).length +
    wrongPapers.filter((p) => p.mastered).length;
  const pendingCount =
    wrongWords.filter((w) => !w.mastered).length +
    wrongPapers.filter((p) => !p.mastered).length;

  // 重练逆袭次数：精听中首刷错、重练改对的空 + 错词本重做答对的次数
  let retryComebackCount = 0;
  for (const sec of Object.values(input.progress.sections)) {
    for (const [blankId, retryAttempt] of Object.entries(sec.retryResults)) {
      const first = sec.firstResults[blankId];
      if (retryAttempt.result.correct && first && !first.result.correct) {
        retryComebackCount += 1;
      }
    }
  }
  for (const redo of input.links.redos) {
    if (redo.correct) retryComebackCount += 1;
  }

  const nextTargets: NextTargetWordItem[] = wrongWords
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
    conqueredCount,
    retryComebackCount,
    pendingCount,
    nextTargets,
  };
}

export function computeStats(input: StatsInput): StatsSnapshot {
  const now = input.now ?? new Date();
  const today = shanghaiDay(now);

  const growth = computeGrowth(input, today);
  const practiceMap = computePracticeMap(input, today);
  const errors = computeErrors(input, today);
  const heatmap = computeHeatmap(input, today);
  const assets = computeAssets(input, today);
  const conquest = computeConquest(input);

  const hasAnyActivity =
    growth.hasData ||
    heatmap.totalActiveDays > 0 ||
    assets.conqueredItems > 0 ||
    assets.shadowingSentences > 0 ||
    assets.intensiveSections > 0 ||
    conquest.conqueredCount > 0 ||
    conquest.pendingCount > 0;

  return {
    range: input.range,
    hasAnyActivity,
    growth,
    practiceMap,
    errors,
    heatmap,
    assets,
    conquest,
  };
}
