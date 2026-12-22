import type { CSSProperties } from "react";
import {
  buildDailyCardAriaLabel,
  formatDailyDuration,
  formatDailyQuestionCount,
  type DailyFeaturedCardItem,
} from "./dailyFeaturedData";
import styles from "./DailyFeaturedCard.module.css";

export interface DailyFeaturedCardProps {
  item: DailyFeaturedCardItem;
  active: boolean;
  onSelect: (item: DailyFeaturedCardItem) => void;
}

function HeadphonesIcon() {
  return (
    <svg
      className={styles.metaIcon}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      aria-hidden="true"
    >
      <path d="M3 16v-4a9 9 0 1 1 18 0v4" />
      <rect x="3" y="12" width="5" height="9" rx="2" />
      <rect x="16" y="12" width="5" height="9" rx="2" />
    </svg>
  );
}

export function DailyFeaturedCard({ item, active, onSelect }: DailyFeaturedCardProps) {
  const durationLabel = formatDailyDuration(item.durationSec);
  const questionCountLabel = formatDailyQuestionCount(item.questionCount);
  const hasMeta = Boolean(durationLabel || questionCountLabel);

  const cardStyle = {
    "--slide-tint": item.tint,
    "--slide-glow": item.glow,
    "--slide-bloom-pos": item.bloomPos,
  } as CSSProperties;

  return (
    <div className={styles.cardSlot}>
      <button
        type="button"
        className={styles.card}
        style={cardStyle}
        tabIndex={active ? 0 : -1}
        aria-label={buildDailyCardAriaLabel(item)}
        onClick={() => onSelect(item)}
      >
        <span className={styles.heading}>
          <img
            className={styles.topicIcon}
            src={item.iconSrc}
            alt=""
            width={48}
            height={48}
            decoding="async"
            aria-hidden="true"
          />
          <span className={styles.topicName} lang="en">
            {item.englishName}
          </span>
        </span>

        {item.title ? (
          <span className={styles.articleTitle} lang="en" title={item.title}>
            {item.title}
          </span>
        ) : null}

        {hasMeta ? (
          <span className={styles.meta}>
            {durationLabel ? (
              <span className={styles.metaTime}>
                <HeadphonesIcon />
                <span>{durationLabel}</span>
              </span>
            ) : null}
            {durationLabel && questionCountLabel ? (
              <span className={styles.metaDot} aria-hidden="true">
                ·
              </span>
            ) : null}
            {questionCountLabel ? (
              <span className={styles.metaCount}>{questionCountLabel}</span>
            ) : null}
          </span>
        ) : null}
      </button>
    </div>
  );
}
