export type PointReason = "register" | "daily_check_in" | "streak_milestone" | "feedback_adopted";

export interface PointMilestoneRule {
  readonly id: string;
  readonly days: number;
  readonly points: number;
  readonly label: string;
  readonly description: string;
}

export interface PointPolicy {
  readonly registerBonus: number;
  readonly dailyCheckIn: number;
  readonly feedbackAdoptedBonus: number;
  readonly milestones: readonly PointMilestoneRule[];
  readonly pageSize: number;
  readonly maxPageSize: number;
}

export interface PointAwardItem {
  readonly reason: PointReason;
  readonly milestoneId?: string;
  readonly label: string;
  readonly points: number;
  readonly streakDay?: number;
}

export interface NextMilestoneInfo {
  readonly targetStreak: number;
  readonly daysRemaining: number;
  readonly bonusPoints: number;
  readonly labels: readonly string[];
}

export interface StreakStats {
  readonly totalDays: number;
  readonly currentStreak: number;
  readonly longestStreak: number;
}

export interface ReplayCheckInDay {
  readonly dayKey: string;
  readonly streak: number;
  readonly awards: readonly PointAwardItem[];
}

export const POINT_LABELS = {
  register: "新用户注册",
  dailyCheckIn: "每日打卡",
  feedbackAdopted: "建议判定成功",
} as const;

export const DEFAULT_POINT_POLICY: PointPolicy = {
  registerBonus: 100,
  dailyCheckIn: 10,
  feedbackAdoptedBonus: 100,
  milestones: [
    { id: "streak_7", days: 7, points: 20, label: "连续满 7 天", description: "每连续打卡满 7 天额外奖励" },
    { id: "streak_30", days: 30, points: 100, label: "月度全勤", description: "每连续打卡满 30 天额外奖励" },
    { id: "streak_90", days: 90, points: 300, label: "季度全勤", description: "每连续打卡满 90 天额外奖励" },
    { id: "streak_180", days: 180, points: 700, label: "半年全勤", description: "每连续打卡满 180 天额外奖励" },
    { id: "streak_365", days: 365, points: 1500, label: "年度全勤", description: "每连续打卡满 365 天额外奖励" },
  ],
  pageSize: 20,
  maxPageSize: 50,
};

function isPositiveInt(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}

function isNonNegativeInt(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function isValidMilestone(item: unknown): item is PointMilestoneRule {
  if (!item || typeof item !== "object" || Array.isArray(item)) return false;
  const m = item as Record<string, unknown>;
  return (
    typeof m.id === "string" &&
    m.id.trim().length > 0 &&
    isPositiveInt(m.days) &&
    isPositiveInt(m.points) &&
    typeof m.label === "string" &&
    m.label.trim().length > 0 &&
    typeof m.description === "string"
  );
}

/** 校验并规范化外部传入的积分规则配置（未提供时回落到默认方案 A）。 */
export function resolvePointPolicy(rawJson?: string): PointPolicy {
  if (!rawJson || !rawJson.trim()) return DEFAULT_POINT_POLICY;
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    throw new Error("Invalid POINTS_POLICY_JSON: malformed JSON");
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("Invalid POINTS_POLICY_JSON: must be an object");
  }
  const obj = parsed as Record<string, unknown>;
  const registerBonus = obj.registerBonus ?? DEFAULT_POINT_POLICY.registerBonus;
  const dailyCheckIn = obj.dailyCheckIn ?? DEFAULT_POINT_POLICY.dailyCheckIn;
  const feedbackAdoptedBonus = obj.feedbackAdoptedBonus ?? DEFAULT_POINT_POLICY.feedbackAdoptedBonus;
  const pageSize = obj.pageSize ?? DEFAULT_POINT_POLICY.pageSize;
  const maxPageSize = obj.maxPageSize ?? DEFAULT_POINT_POLICY.maxPageSize;
  const rawMilestones = obj.milestones ?? DEFAULT_POINT_POLICY.milestones;

  if (!isNonNegativeInt(registerBonus)) throw new Error("Invalid POINTS_POLICY_JSON: registerBonus");
  if (!isNonNegativeInt(dailyCheckIn)) throw new Error("Invalid POINTS_POLICY_JSON: dailyCheckIn");
  if (!isNonNegativeInt(feedbackAdoptedBonus)) throw new Error("Invalid POINTS_POLICY_JSON: feedbackAdoptedBonus");
  if (!isPositiveInt(pageSize) || !isPositiveInt(maxPageSize) || pageSize > maxPageSize) {
    throw new Error("Invalid POINTS_POLICY_JSON: pageSize/maxPageSize");
  }
  if (!Array.isArray(rawMilestones) || !rawMilestones.every(isValidMilestone)) {
    throw new Error("Invalid POINTS_POLICY_JSON: milestones");
  }
  const seenIds = new Set<string>();
  const milestones = rawMilestones
    .map((m) => {
      const id = m.id.trim();
      if (seenIds.has(id)) throw new Error(`Invalid POINTS_POLICY_JSON: duplicate milestone id ${id}`);
      seenIds.add(id);
      return {
        id,
        days: m.days,
        points: m.points,
        label: m.label.trim(),
        description: m.description.trim(),
      };
    })
    .sort((a, b) => a.days - b.days);

  return { registerBonus, dailyCheckIn, feedbackAdoptedBonus, milestones, pageSize, maxPageSize };
}

/** 对 YYYY-MM-DD 格式自然日进行按天偏移（基于 UTC 正午，避免时区夏令时误差）。 */
export function offsetDayKey(dayKey: string, deltaDays: number): string {
  const [y, m, d] = dayKey.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays, 12));
  const year = String(dt.getUTCFullYear()).padStart(4, "0");
  const month = String(dt.getUTCMonth() + 1).padStart(2, "0");
  const day = String(dt.getUTCDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export function isConsecutiveDay(prevDay: string, nextDay: string): boolean {
  return offsetDayKey(prevDay, 1) === nextDay;
}

/** 计算某一天达到指定连续天数时应发放的全部积分（基础分 + 全部命中的叠加里程碑）。 */
export function evaluateCheckInAwards(
  streak: number,
  policy: PointPolicy = DEFAULT_POINT_POLICY,
): PointAwardItem[] {
  const awards: PointAwardItem[] = [];
  if (policy.dailyCheckIn > 0) {
    awards.push({
      reason: "daily_check_in",
      label: POINT_LABELS.dailyCheckIn,
      points: policy.dailyCheckIn,
      streakDay: streak,
    });
  }
  if (streak > 0) {
    for (const milestone of policy.milestones) {
      if (milestone.days > 0 && streak % milestone.days === 0) {
        awards.push({
          reason: "streak_milestone",
          milestoneId: milestone.id,
          label: milestone.label,
          points: milestone.points,
          streakDay: streak,
        });
      }
    }
  }
  return awards;
}

/** 按升序去重日期列表统计总天数、当前有效连签天数（今日或昨日有打卡）和历史最长连签。 */
export function computeStreakStats(sortedDays: readonly string[], today: string): StreakStats {
  if (!sortedDays.length) {
    return { totalDays: 0, currentStreak: 0, longestStreak: 0 };
  }
  let longest = 0;
  let run = 0;
  let totalDays = 0;
  let prev = "";
  for (const day of sortedDays) {
    if (day === prev) continue;
    totalDays += 1;
    run = prev && isConsecutiveDay(prev, day) ? run + 1 : 1;
    if (run > longest) longest = run;
    prev = day;
  }
  const yesterday = offsetDayKey(today, -1);
  const currentStreak = prev === today || prev === yesterday ? run : 0;
  return { totalDays, currentStreak, longestStreak: longest };
}

/** 计算当前连签进度对应的下一档额外奖励（多档落在同一天时自动合并预告）。 */
export function computeNextMilestone(
  currentStreak: number,
  policy: PointPolicy = DEFAULT_POINT_POLICY,
): NextMilestoneInfo | null {
  if (!policy.milestones.length) return null;
  const base = Math.max(0, currentStreak);
  let target = Number.POSITIVE_INFINITY;
  for (const m of policy.milestones) {
    const next = (Math.floor(base / m.days) + 1) * m.days;
    if (next < target) target = next;
  }
  if (!Number.isFinite(target)) return null;
  const matched = policy.milestones.filter((m) => target % m.days === 0);
  return {
    targetStreak: target,
    daysRemaining: target - base,
    bonusPoints: matched.reduce((sum, m) => sum + m.points, 0),
    labels: matched.map((m) => m.label),
  };
}

/** 按时间升序回放历史打卡记录，逐日生成连签天数与应发积分项（用于历史补发与核验）。 */
export function replayCheckInDays(
  sortedDays: readonly string[],
  policy: PointPolicy = DEFAULT_POINT_POLICY,
): ReplayCheckInDay[] {
  const result: ReplayCheckInDay[] = [];
  let streak = 0;
  let prev = "";
  for (const dayKey of sortedDays) {
    if (dayKey === prev) continue;
    streak = prev && isConsecutiveDay(prev, dayKey) ? streak + 1 : 1;
    result.push({ dayKey, streak, awards: evaluateCheckInAwards(streak, policy) });
    prev = dayKey;
  }
  return result;
}
