import { Button } from "../../components/Button";
import { GlassCarousel } from "../../components/GlassCarousel";
import { copy } from "../../copy";
import { DailyFeaturedCard } from "./DailyFeaturedCard";
import {
  DAILY_FEATURED_TOPICS,
  type DailyFeaturedCardItem,
  type DailyTopicId,
} from "./dailyFeaturedData";
import { PlusIcon } from "./icons";
import styles from "./DailyFeaturedCarousel.module.css";

export { DAILY_FEATURED_TOPICS, type DailyFeaturedCardItem, type DailyTopicId };
export type DailyFeaturedTopic = DailyFeaturedCardItem;

export function DailyFeaturedCarousel({
  topics = DAILY_FEATURED_TOPICS,
  onSelectTopic,
  onImportMaterial,
}: {
  topics?: readonly DailyFeaturedCardItem[];
  onSelectTopic: (topic: DailyFeaturedCardItem) => void;
  onImportMaterial?: () => void;
}) {
  return (
    <section className={styles.section} aria-label={copy.dailyFeaturedTitle}>
      <div className={styles.head}>
        <h2 className={styles.sectionTitle}>{copy.dailyFeaturedTitle}</h2>
        {onImportMaterial ? (
          <Button
            variant="local"
            size="compact"
            plain
            icon={<PlusIcon />}
            className={styles.importButton}
            onClick={onImportMaterial}
          >
            {copy.importMaterialAction}
          </Button>
        ) : null}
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
        renderItem={(topic, { active }) => (
          <DailyFeaturedCard
            item={topic}
            active={active}
            onSelect={onSelectTopic}
          />
        )}
      />
    </section>
  );
}
