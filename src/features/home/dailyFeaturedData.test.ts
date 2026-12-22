import { describe, expect, it } from "vitest";
import type { DailyTopicMeta } from "../../lib/daily/api";
import {
  buildDailyCardAriaLabel,
  buildDailyFeaturedItems,
  DAILY_DEFAULT_QUESTION_COUNT,
  DAILY_TOPIC_ICON_MAP,
  formatDailyDuration,
  formatDailyQuestionCount,
} from "./dailyFeaturedData";

function makeLiveItem(overrides: Partial<DailyTopicMeta> = {}): DailyTopicMeta {
  return {
    day: "2026-12-24",
    exam: "cet4",
    topic: "campus",
    title: "The Unofficial Lost and Found",
    summary: "一段中文概括，不应替代英文篇名",
    difficulty: "B1",
    durationSec: 125.710583,
    status: "draft",
    ...overrides,
  };
}

describe("dailyFeaturedData", () => {
  it("maps all four topics to their glass icon assets", () => {
    expect(DAILY_TOPIC_ICON_MAP).toEqual({
      campus: "/assets/daily/campus.png",
      tech: "/assets/daily/tech.png",
      culture: "/assets/daily/culture.png",
      nature: "/assets/daily/nature.png",
    });
  });

  it("rounds duration seconds to mm:ss and hides invalid values", () => {
    expect(formatDailyDuration(125.710583)).toBe("02:06");
    expect(formatDailyDuration(137.245333)).toBe("02:17");
    expect(formatDailyDuration(170.977)).toBe("02:51");
    expect(formatDailyDuration(59.6)).toBe("01:00");
    expect(formatDailyDuration(0)).toBeNull();
    expect(formatDailyDuration(-5)).toBeNull();
    expect(formatDailyDuration(Number.NaN)).toBeNull();
    expect(formatDailyDuration(undefined)).toBeNull();
    expect(formatDailyDuration(null)).toBeNull();
  });

  it("formats positive question counts and hides missing values", () => {
    expect(formatDailyQuestionCount(3)).toBe("3 道题");
    expect(formatDailyQuestionCount(0)).toBeNull();
    expect(formatDailyQuestionCount(null)).toBeNull();
    expect(formatDailyQuestionCount(undefined)).toBeNull();
  });

  it("keeps title and summary separate and never substitutes summary for missing title", () => {
    const items = buildDailyFeaturedItems([
      makeLiveItem({ topic: "campus", title: "The Quiet Power of a Campus Garden", summary: "校园菜园的静谧力量" }),
      makeLiveItem({ topic: "tech", title: "   ", summary: "只有中文概括但缺少英文篇名" }),
    ]);

    const campus = items.find((i) => i.id === "campus")!;
    expect(campus.title).toBe("The Quiet Power of a Campus Garden");
    expect(campus.summary).toBe("校园菜园的静谧力量");
    expect(campus.durationSec).toBeCloseTo(125.710583);
    expect(campus.questionCount).toBe(DAILY_DEFAULT_QUESTION_COUNT);

    const tech = items.find((i) => i.id === "tech")!;
    expect(tech.title).toBeUndefined();
    expect(tech.summary).toBe("只有中文概括但缺少英文篇名");
  });

  it("prefers live questionCount when returned and hides it when unpublished or unconfirmed", () => {
    const items = buildDailyFeaturedItems(
      [makeLiveItem({ topic: "nature", questionCount: 4, durationSec: 0 })],
      null,
    );

    const nature = items.find((i) => i.id === "nature")!;
    expect(nature.questionCount).toBe(4);
    expect(nature.durationSec).toBeUndefined();

    const unpublished = items.find((i) => i.id === "culture")!;
    expect(unpublished.day).toBeUndefined();
    expect(unpublished.title).toBeUndefined();
    expect(unpublished.durationSec).toBeUndefined();
    expect(unpublished.questionCount).toBeUndefined();
  });

  it("builds accessible label covering topic and title without summary", () => {
    const [campus, tech] = buildDailyFeaturedItems([
      makeLiveItem({ topic: "campus", title: "A Garden in the Rain" }),
    ]);
    expect(buildDailyCardAriaLabel(campus)).toBe("Campus & Life：A Garden in the Rain");
    expect(buildDailyCardAriaLabel(tech)).toBe("Tech & Society");
  });
});
