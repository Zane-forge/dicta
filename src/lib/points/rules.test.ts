import { describe, expect, it } from "vitest";
import {
  DEFAULT_POINT_POLICY,
  computeNextMilestone,
  computeStreakStats,
  evaluateCheckInAwards,
  isConsecutiveDay,
  offsetDayKey,
  replayCheckInDays,
  resolvePointPolicy,
} from "./rules";

function consecutiveDays(start: string, count: number): string[] {
  return Array.from({ length: count }, (_, idx) => offsetDayKey(start, idx));
}

describe("points rules & streak engine", () => {
  it("handles calendar day offsets across month, year and leap-year boundaries", () => {
    expect(offsetDayKey("2024-02-28", 1)).toBe("2024-02-29");
    expect(offsetDayKey("2024-02-29", 1)).toBe("2024-03-01");
    expect(offsetDayKey("2026-12-31", 1)).toBe("2027-01-01");
    expect(offsetDayKey("2027-01-01", -1)).toBe("2026-12-31");
    expect(isConsecutiveDay("2024-02-28", "2024-02-29")).toBe(true);
    expect(isConsecutiveDay("2026-12-31", "2027-01-01")).toBe(true);
    expect(isConsecutiveDay("2026-12-30", "2027-01-01")).toBe(false);
  });

  it("evaluates base daily award and stacks all matching rolling milestones", () => {
    expect(evaluateCheckInAwards(1).map((a) => a.points)).toEqual([10]);
    expect(evaluateCheckInAwards(7).map((a) => [a.milestoneId ?? a.reason, a.points])).toEqual([
      ["daily_check_in", 10],
      ["streak_7", 20],
    ]);
    expect(evaluateCheckInAwards(30).map((a) => [a.milestoneId ?? a.reason, a.points])).toEqual([
      ["daily_check_in", 10],
      ["streak_30", 100],
    ]);
    expect(evaluateCheckInAwards(90).map((a) => [a.milestoneId ?? a.reason, a.points])).toEqual([
      ["daily_check_in", 10],
      ["streak_30", 100],
      ["streak_90", 300],
    ]);
    expect(evaluateCheckInAwards(180).map((a) => [a.milestoneId ?? a.reason, a.points])).toEqual([
      ["daily_check_in", 10],
      ["streak_30", 100],
      ["streak_90", 300],
      ["streak_180", 700],
    ]);
    expect(evaluateCheckInAwards(365).map((a) => [a.milestoneId ?? a.reason, a.points])).toEqual([
      ["daily_check_in", 10],
      ["streak_365", 1500],
    ]);
    // 超过 365 天后按同一周期继续循环发奖
    expect(evaluateCheckInAwards(371).map((a) => [a.milestoneId ?? a.reason, a.points])).toEqual([
      ["daily_check_in", 10],
      ["streak_7", 20],
    ]);
    expect(evaluateCheckInAwards(730).map((a) => [a.milestoneId ?? a.reason, a.points])).toEqual([
      ["daily_check_in", 10],
      ["streak_365", 1500],
    ]);
  });

  it("matches plan A totals over 30 / 90 / 180 / 365 consecutive days", () => {
    const sumDays = (count: number) =>
      replayCheckInDays(consecutiveDays("2026-01-01", count))
        .flatMap((d) => d.awards)
        .reduce((sum, a) => sum + a.points, 0);

    expect(sumDays(30)).toBe(480);
    expect(sumDays(90)).toBe(1740);
    expect(sumDays(180)).toBe(4200);
    expect(sumDays(365)).toBe(9990);
    expect(DEFAULT_POINT_POLICY.registerBonus + sumDays(365)).toBe(10090);
  });

  it("computes active streak, longest streak and reset after a gap", () => {
    const days = [...consecutiveDays("2026-12-01", 5), ...consecutiveDays("2026-12-10", 3)];
    expect(computeStreakStats(days, "2026-12-12")).toEqual({
      totalDays: 8,
      currentStreak: 3,
      longestStreak: 5,
    });
    expect(computeStreakStats(days, "2026-12-13")).toEqual({
      totalDays: 8,
      currentStreak: 3,
      longestStreak: 5,
    });
    expect(computeStreakStats(days, "2026-12-14")).toEqual({
      totalDays: 8,
      currentStreak: 0,
      longestStreak: 5,
    });
  });

  it("predicts the nearest upcoming milestone including stacked milestones", () => {
    expect(computeNextMilestone(0)).toEqual({
      targetStreak: 7,
      daysRemaining: 7,
      bonusPoints: 20,
      labels: ["连续满 7 天"],
    });
    expect(computeNextMilestone(28)).toEqual({
      targetStreak: 30,
      daysRemaining: 2,
      bonusPoints: 100,
      labels: ["月度全勤"],
    });
    expect(computeNextMilestone(84)).toEqual({
      targetStreak: 90,
      daysRemaining: 6,
      bonusPoints: 400,
      labels: ["月度全勤", "季度全勤"],
    });
    expect(computeNextMilestone(359)).toEqual({
      targetStreak: 360,
      daysRemaining: 1,
      bonusPoints: 1100,
      labels: ["月度全勤", "季度全勤", "半年全勤"],
    });
    expect(computeNextMilestone(364)).toEqual({
      targetStreak: 365,
      daysRemaining: 1,
      bonusPoints: 1500,
      labels: ["年度全勤"],
    });
    expect(computeNextMilestone(365)).toEqual({
      targetStreak: 371,
      daysRemaining: 6,
      bonusPoints: 20,
      labels: ["连续满 7 天"],
    });
  });

  it("supports overriding policy values via JSON config and rejects invalid payloads", () => {
    const custom = resolvePointPolicy(
      JSON.stringify({
        registerBonus: 50,
        dailyCheckIn: 5,
        milestones: [
          { id: "m10", days: 10, points: 40, label: "10 天奖", description: "每 10 天" },
          { id: "m3", days: 3, points: 10, label: "3 天奖", description: "每 3 天" },
        ],
      }),
    );
    expect(custom.registerBonus).toBe(50);
    expect(custom.milestones.map((m) => m.id)).toEqual(["m3", "m10"]);
    expect(evaluateCheckInAwards(30, custom).map((a) => a.points)).toEqual([5, 10, 40]);

    expect(() => resolvePointPolicy("{bad json")).toThrow();
    expect(() => resolvePointPolicy(JSON.stringify({ dailyCheckIn: -1 }))).toThrow();
    expect(() =>
      resolvePointPolicy(
        JSON.stringify({
          milestones: [
            { id: "dup", days: 7, points: 20, label: "A", description: "" },
            { id: "dup", days: 30, points: 100, label: "B", description: "" },
          ],
        }),
      ),
    ).toThrow();
  });
});
