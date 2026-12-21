import type { DatabaseSync } from "node:sqlite";
import { shanghaiDay, untilShanghaiMidnight } from "../src/lib/calendar.ts";
import {
  DEFAULT_POINT_POLICY,
  POINT_LABELS,
  computeNextMilestone,
  computeStreakStats,
  evaluateCheckInAwards,
  replayCheckInDays,
  type PointAwardItem,
  type PointPolicy,
  type PointReason,
} from "../src/lib/points/rules.ts";
import { immediate } from "./db.ts";

interface LedgerDraft {
  dedupKey: string;
  reason: PointReason;
  milestoneId?: string;
  label: string;
  delta: number;
  dayKey?: string;
  streakDay?: number;
  isBackfill: boolean;
  createdAt: number;
}

const toIso = (ms: unknown) => new Date(Number(ms)).toISOString();

function awardToDraft(
  userId: string,
  dayKey: string,
  award: PointAwardItem,
  createdAt: number,
  isBackfill: boolean,
): LedgerDraft {
  const dedupKey =
    award.reason === "streak_milestone"
      ? `milestone:${userId}:${dayKey}:${award.milestoneId}`
      : `daily:${userId}:${dayKey}`;
  return {
    dedupKey,
    reason: award.reason,
    milestoneId: award.milestoneId,
    label: award.label,
    delta: award.points,
    dayKey,
    streakDay: award.streakDay,
    isBackfill,
    createdAt,
  };
}

export function getPointBalance(db: DatabaseSync, userId: string): number {
  const row = db
    .prepare("SELECT balance_after FROM point_ledger WHERE user_id=? ORDER BY id DESC LIMIT 1")
    .get(userId);
  return row ? Number(row.balance_after) : 0;
}

/** 必须在已开启的 immediate 事务内调用，保证并发下 balance_after 连续且幂等去重。 */
function appendLedgerEntries(db: DatabaseSync, userId: string, drafts: readonly LedgerDraft[]) {
  let balance = getPointBalance(db, userId);
  let grantedTotal = 0;
  const applied: PointAwardItem[] = [];
  if (!drafts.length) return { balance, grantedTotal, applied };

  const insert = db.prepare(`
    INSERT INTO point_ledger(
      user_id, dedup_key, reason, milestone_id, label,
      delta, balance_after, day_key, streak_day, is_backfill, created_at
    ) VALUES(?,?,?,?,?,?,?,?,?,?,?)
    ON CONFLICT(dedup_key) DO NOTHING
  `);

  for (const item of drafts) {
    if (item.delta === 0) continue;
    const nextBalance = balance + item.delta;
    const res = insert.run(
      userId,
      item.dedupKey,
      item.reason,
      item.milestoneId ?? null,
      item.label,
      item.delta,
      nextBalance,
      item.dayKey ?? null,
      item.streakDay ?? null,
      item.isBackfill ? 1 : 0,
      item.createdAt,
    );
    if (res.changes === 1) {
      balance = nextBalance;
      grantedTotal += item.delta;
      applied.push({
        reason: item.reason,
        ...(item.milestoneId ? { milestoneId: item.milestoneId } : {}),
        label: item.label,
        points: item.delta,
        ...(item.streakDay !== undefined ? { streakDay: item.streakDay } : {}),
      });
    }
  }
  return { balance, grantedTotal, applied };
}

/** 发放新用户注册积分（需在 immediate 事务内调用；通过 dedup_key 严格防重）。 */
export function grantRegistrationPoints(
  db: DatabaseSync,
  userId: string,
  createdAt: number,
  policy: PointPolicy = DEFAULT_POINT_POLICY,
  isBackfill = false,
) {
  if (policy.registerBonus <= 0) {
    return { granted: 0, balance: getPointBalance(db, userId) };
  }
  const result = appendLedgerEntries(db, userId, [
    {
      dedupKey: `register:${userId}`,
      reason: "register",
      label: POINT_LABELS.register,
      delta: policy.registerBonus,
      dayKey: shanghaiDay(createdAt),
      isBackfill,
      createdAt,
    },
  ]);
  return { granted: result.grantedTotal, balance: result.balance };
}

/** 发放有效建议采纳积分（需在 immediate 事务内调用；通过 dedup_key 严格防重）。 */
export function grantFeedbackAdoptedPoints(
  db: DatabaseSync,
  userId: string,
  feedbackId: string,
  now: number,
  policy: PointPolicy = DEFAULT_POINT_POLICY,
) {
  if (policy.feedbackAdoptedBonus <= 0) {
    return { granted: 0, balance: getPointBalance(db, userId) };
  }
  const result = appendLedgerEntries(db, userId, [
    {
      dedupKey: `feedback:${feedbackId}`,
      reason: "feedback_adopted",
      label: POINT_LABELS.feedbackAdopted,
      delta: policy.feedbackAdoptedBonus,
      dayKey: shanghaiDay(now),
      isBackfill: false,
      createdAt: now,
    },
  ]);
  return { granted: result.grantedTotal, balance: result.balance };
}

/** 查询或执行每日打卡，并在首次打卡时原子发放基础分与所有命中的叠加连签奖励。 */
export function recordCheckInAndAwardPoints(
  db: DatabaseSync,
  userId: string,
  day: string,
  now: number,
  policy: PointPolicy = DEFAULT_POINT_POLICY,
  create: boolean,
) {
  return immediate(db, () => {
    const created =
      create &&
      Boolean(
        db
          .prepare(
            "INSERT INTO daily_check_ins(user_id,day_key,checked_at) VALUES(?,?,?) ON CONFLICT(user_id,day_key) DO NOTHING",
          )
          .run(userId, day, now).changes,
      );

    const rows = db
      .prepare("SELECT day_key FROM daily_check_ins WHERE user_id=? ORDER BY day_key ASC")
      .all(userId);
    const days = rows.map((row) => String(row.day_key));
    const checked = days.includes(day);
    const stats = computeStreakStats(days, day);

    let pointsBalance = getPointBalance(db, userId);
    let awardedPoints = 0;
    let awards: PointAwardItem[] = [];

    if (created) {
      const planned = evaluateCheckInAwards(stats.currentStreak, policy);
      const drafts = planned.map((award) => awardToDraft(userId, day, award, now, false));
      const applied = appendLedgerEntries(db, userId, drafts);
      pointsBalance = applied.balance;
      awardedPoints = applied.grantedTotal;
      awards = applied.applied;
    }

    return {
      day,
      checked,
      created,
      recentDays: days.slice(-120),
      totalDays: stats.totalDays,
      currentStreak: stats.currentStreak,
      longestStreak: stats.longestStreak,
      pointsBalance,
      awardedPoints,
      awards,
      nextMilestone: computeNextMilestone(stats.currentStreak, policy),
      refreshAfterMs: untilShanghaiMidnight(now),
    };
  });
}

/** 为升级前已存在的老账号一次性补发注册分，并按历史打卡日期顺序回放补发打卡与连签奖励。 */
export function backfillExistingUsersPoints(
  db: DatabaseSync,
  policy: PointPolicy = DEFAULT_POINT_POLICY,
) {
  const users = db.prepare("SELECT id, created_at FROM users ORDER BY created_at ASC").all();
  const selectCheckIns = db.prepare(
    "SELECT day_key, checked_at FROM daily_check_ins WHERE user_id=? ORDER BY day_key ASC",
  );
  for (const user of users) {
    const userId = String(user.id);
    const createdAt = Number(user.created_at);
    grantRegistrationPoints(db, userId, createdAt, policy, true);

    const checkIns = selectCheckIns.all(userId);
    if (!checkIns.length) continue;

    const checkedAtByDay = new Map<string, number>();
    const sortedDays: string[] = [];
    for (const row of checkIns) {
      const dayKey = String(row.day_key);
      checkedAtByDay.set(dayKey, Number(row.checked_at));
      sortedDays.push(dayKey);
    }

    const drafts: LedgerDraft[] = [];
    for (const step of replayCheckInDays(sortedDays, policy)) {
      const checkedAt = checkedAtByDay.get(step.dayKey) ?? createdAt;
      for (const award of step.awards) {
        drafts.push(awardToDraft(userId, step.dayKey, award, checkedAt, true));
      }
    }
    appendLedgerEntries(db, userId, drafts);
  }
}

/** 查询账号积分总览、连签统计、生效规则与倒序分页流水。 */
export function getPointsOverview(
  db: DatabaseSync,
  userId: string,
  today: string,
  policy: PointPolicy = DEFAULT_POINT_POLICY,
  options: { cursor?: number; limit?: number } = {},
) {
  const pageSize = Math.min(policy.maxPageSize, Math.max(1, options.limit ?? policy.pageSize));
  const days = db
    .prepare("SELECT day_key FROM daily_check_ins WHERE user_id=? ORDER BY day_key ASC")
    .all(userId)
    .map((row) => String(row.day_key));
  const stats = computeStreakStats(days, today);
  const balance = getPointBalance(db, userId);
  const earnedRow = db
    .prepare("SELECT COALESCE(SUM(CASE WHEN delta > 0 THEN delta ELSE 0 END), 0) AS total FROM point_ledger WHERE user_id=?")
    .get(userId);
  const totalEarned = Number(earnedRow?.total ?? 0);

  const rawRows =
    options.cursor !== undefined
      ? db
          .prepare(
            `SELECT id, reason, milestone_id, label, delta, balance_after, day_key, streak_day, is_backfill, created_at
             FROM point_ledger WHERE user_id=? AND id<? ORDER BY id DESC LIMIT ?`,
          )
          .all(userId, options.cursor, pageSize + 1)
      : db
          .prepare(
            `SELECT id, reason, milestone_id, label, delta, balance_after, day_key, streak_day, is_backfill, created_at
             FROM point_ledger WHERE user_id=? ORDER BY id DESC LIMIT ?`,
          )
          .all(userId, pageSize + 1);

  const hasMore = rawRows.length > pageSize;
  const pageRows = hasMore ? rawRows.slice(0, pageSize) : rawRows;
  const entries = pageRows.map((row) => ({
    id: Number(row.id),
    reason: String(row.reason) as PointReason,
    milestoneId: row.milestone_id ? String(row.milestone_id) : null,
    label: String(row.label),
    delta: Number(row.delta),
    balanceAfter: Number(row.balance_after),
    dayKey: row.day_key ? String(row.day_key) : null,
    streakDay: row.streak_day !== null ? Number(row.streak_day) : null,
    isBackfill: Boolean(row.is_backfill),
    createdAt: toIso(row.created_at),
  }));
  const nextCursor = hasMore && entries.length ? entries[entries.length - 1].id : null;

  return {
    balance,
    totalEarned,
    totalDays: stats.totalDays,
    currentStreak: stats.currentStreak,
    longestStreak: stats.longestStreak,
    nextMilestone: computeNextMilestone(stats.currentStreak, policy),
    policy,
    entries,
    nextCursor,
  };
}
