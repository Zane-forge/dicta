import type { CSSProperties } from "react";
import { GlassCarousel } from "../../components/GlassCarousel";
import { copy } from "../../copy";
import styles from "./DailyFeaturedCarousel.module.css";

export type DailyTopicId = "campus" | "tech" | "culture" | "nature";

export interface DailyFeaturedTopic {
  id: DailyTopicId;
  englishName: string;
  summary: string;
  day?: string;
  tint: string;
  glow: string;
  bloomPos: string;
}

export const DAILY_FEATURED_TOPICS: readonly DailyFeaturedTopic[] = [
  {
    id: "campus",
    englishName: "Campus & Life",
    summary: copy.dailyTopicCampusSummary,
    tint: "rgb(245 247 250 / 72%)",
    glow: "rgb(255 255 255 / 92%)",
    bloomPos: "78% 12%",
  },
  {
    id: "tech",
    englishName: "Tech & Society",
    summary: copy.dailyTopicTechSummary,
    tint: "rgb(235 238 243 / 74%)",
    glow: "rgb(255 255 255 / 88%)",
    bloomPos: "72% 16%",
  },
  {
    id: "culture",
    englishName: "Culture & Humanities",
    summary: copy.dailyTopicCultureSummary,
    tint: "rgb(242 243 245 / 74%)",
    glow: "rgb(255 255 255 / 90%)",
    bloomPos: "82% 10%",
  },
  {
    id: "nature",
    englishName: "Nature & Health",
    summary: copy.dailyTopicNatureSummary,
    tint: "rgb(238 241 245 / 74%)",
    glow: "rgb(255 255 255 / 88%)",
    bloomPos: "74% 18%",
  },
];

export function DailyFeaturedCarousel({
  topics = DAILY_FEATURED_TOPICS,
  onSelectTopic,
}: {
  topics?: readonly DailyFeaturedTopic[];
  onSelectTopic: (topic: DailyFeaturedTopic) => void;
}) {
  return (
    <section className={styles.section} aria-label={copy.dailyFeaturedTitle}>
      <div className={styles.head}>
        <h2 className={styles.sectionTitle}>{copy.dailyFeaturedTitle}</h2>
      </div>

      <GlassCarousel
        items={topics}
        getKey={(item) => item.id}
        label={copy.dailyFeaturedCarouselLabel}
        labels={{
          previous: copy.carouselPrev,
          next: copy.carouselNext,
          pages: copy.carouselPages,
          page: copy.carouselPage,
          play: copy.carouselPlay,
          pause: copy.carouselPause,
        }}
        interval={4200}
        bend
        loop
        renderItem={(topic, { active }) => {
          const slideStyle = {
            "--slide-tint": topic.tint,
            "--slide-glow": topic.glow,
            "--slide-bloom-pos": topic.bloomPos,
          } as CSSProperties;

          return (
            <button
              type="button"
              className={styles.slideCard}
              style={slideStyle}
              tabIndex={active ? 0 : -1}
              aria-label={`${topic.englishName}：${topic.summary}`}
              onClick={() => onSelectTopic(topic)}
            >
              <div className={styles.fContent}>
                <strong className={styles.topicName}>{topic.englishName}</strong>
                <p className={styles.summary}>{topic.summary}</p>
              </div>
            </button>
          );
        }}
      />
    </section>
  );
}
