import { copy, fillTemplate } from "../../copy";
import {
  DAILY_TOPIC_ENGLISH_NAMES,
  type DailyTopicId,
  type DailyTopicMeta,
} from "../../lib/daily/api";

export type { DailyTopicId };

export const DAILY_TOPIC_ORDER: readonly DailyTopicId[] = [
  "campus",
  "tech",
  "culture",
  "nature",
];

/**
 * 类型安全的琉璃主题图标映射。新增话题时仅需补充配置和图标文件，无需改写组件模板。
 */
export const DAILY_TOPIC_ICON_MAP: Record<DailyTopicId, string> = {
  campus: "/assets/daily/campus.png",
  tech: "/assets/daily/tech.png",
  culture: "/assets/daily/culture.png",
  nature: "/assets/daily/nature.png",
};

interface DailyTopicSurface {
  tint: string;
  glow: string;
  bloomPos: string;
}

const DAILY_TOPIC_SURFACE_MAP: Record<DailyTopicId, DailyTopicSurface> = {
  campus: {
    tint: "rgb(245 247 250 / 72%)",
    glow: "rgb(255 255 255 / 92%)",
    bloomPos: "78% 12%",
  },
  tech: {
    tint: "rgb(235 238 243 / 74%)",
    glow: "rgb(255 255 255 / 88%)",
    bloomPos: "72% 16%",
  },
  culture: {
    tint: "rgb(242 243 245 / 74%)",
    glow: "rgb(255 255 255 / 90%)",
    bloomPos: "82% 10%",
  },
  nature: {
    tint: "rgb(238 241 245 / 74%)",
    glow: "rgb(255 255 255 / 88%)",
    bloomPos: "74% 18%",
  },
};

/**
 * 每日精选已确认的统一题量规则（四级 / 六级 / 雅思均为每篇 3 道选择题）。
 * 当列表接口暂未返回 questionCount 时，在数据层统一回退到此值；接口返回真实值时优先使用真实值。
 */
export const DAILY_DEFAULT_QUESTION_COUNT = 3;

export interface DailyFeaturedCardItem {
  id: DailyTopicId;
  englishName: string;
  iconSrc: string;
  title?: string;
  summary?: string;
  day?: string;
  durationSec?: number | null;
  questionCount?: number | null;
  tint: string;
  glow: string;
  bloomPos: string;
}

export const DAILY_FEATURED_TOPICS: readonly DailyFeaturedCardItem[] = DAILY_TOPIC_ORDER.map(
  (id) => ({
    id,
    englishName: DAILY_TOPIC_ENGLISH_NAMES[id],
    iconSrc: DAILY_TOPIC_ICON_MAP[id],
    ...DAILY_TOPIC_SURFACE_MAP[id],
  }),
);

export function formatDailyDuration(seconds?: number | null): string | null {
  if (typeof seconds !== "number" || !Number.isFinite(seconds) || seconds <= 0) {
    return null;
  }
  const whole = Math.round(seconds);
  const mins = Math.floor(whole / 60);
  const secs = whole % 60;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

export function formatDailyQuestionCount(count?: number | null): string | null {
  if (typeof count !== "number" || !Number.isFinite(count) || count <= 0) {
    return null;
  }
  return fillTemplate(copy.dailyQuestionCount, { count: Math.round(count) });
}

export function buildDailyFeaturedItems(
  liveItems: readonly DailyTopicMeta[],
  defaultQuestionCount: number | null = DAILY_DEFAULT_QUESTION_COUNT,
): readonly DailyFeaturedCardItem[] {
  const byTopic = new Map(liveItems.map((item) => [item.topic, item]));
  return DAILY_FEATURED_TOPICS.map((base) => {
    const live = byTopic.get(base.id);
    if (!live) return base;

    const title = live.title.trim() || undefined;
    const summary = live.summary.trim() || undefined;
    const durationSec =
      typeof live.durationSec === "number" &&
      Number.isFinite(live.durationSec) &&
      live.durationSec > 0
        ? live.durationSec
        : undefined;
    const questionCount =
      typeof live.questionCount === "number" &&
      Number.isFinite(live.questionCount) &&
      live.questionCount > 0
        ? Math.round(live.questionCount)
        : defaultQuestionCount ?? undefined;

    return {
      ...base,
      day: live.day,
      title,
      summary,
      durationSec,
      questionCount,
    };
  });
}

export function buildDailyCardAriaLabel(item: DailyFeaturedCardItem): string {
  const parts = [item.englishName];
  if (item.title) {
    parts.push(item.title);
  }
  return parts.join("：");
}
