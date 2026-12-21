import { Tag } from "../../components/Tag";
import { copy, fillTemplate } from "../../copy";
import { formatTestLabel } from "../../lib/exam";
import { getPaperSetId } from "../../lib/preferences";
import { useOptionalLearningSettings } from "../settings/LearningSettingsProvider";
import { ChevronIcon, HeadphonesIcon } from "./icons";
import { PracticePieceRow, type PracticePieceEntry } from "./PracticePieceRow";
import type { HomeCard, LibraryTest } from "./sectionState";
import styles from "./SectionBucketRow.module.css";

function statusText(group: LibraryTest): { text: string; tone: "idle" | "active" | "done" } {
  if (group.total === 0) return { text: copy.progressNew, tone: "idle" };
  const text = fillTemplate(copy.sectionBucketCount, { done: group.done, total: group.total });
  if (group.done === group.total) return { text, tone: "done" };
  if (group.active > 0) return { text, tone: "active" };
  return { text, tone: "idle" };
}

export function SectionBucketRow({
  bookId,
  group,
  expanded,
  onToggle,
  onOpenCard,
}: {
  bookId?: string;
  group: LibraryTest;
  expanded: boolean;
  onToggle: () => void;
  onOpenCard: (card: HomeCard, entry?: PracticePieceEntry) => void;
}) {
  const status = statusText(group);
  const iconTone =
    status.tone === "done" ? styles.iconDone : status.tone === "active" ? styles.iconActive : "";
  const statusTone =
    status.tone === "done" ? styles.statusDone : status.tone === "active" ? styles.statusActive : "";
  const label = formatTestLabel({ bookId }, group.test);
  const settings = useOptionalLearningSettings();
  const reserved = bookId ? (settings?.isSetReserved(getPaperSetId(bookId, group.test)) ?? false) : false;

  return (
    <div className={styles.wrap}>
      <button
        type="button"
        className={styles.row}
        aria-expanded={expanded}
        data-neu-press=""
        onClick={onToggle}
      >
        <span className={`${styles.icon} ${iconTone}`} aria-hidden>
          <HeadphonesIcon />
        </span>
        <span className={styles.meta}>
          <span className={styles.nameLine}>
            <p className={styles.name}>{label}</p>
            {reserved ? <Tag kind="reservedMock" /> : null}
          </span>
          <p className={`${styles.status} ${statusTone}`}>{status.text}</p>
        </span>
        <span className={`${styles.arrow} ${expanded ? styles.arrowOpen : ""}`} aria-hidden>
          <ChevronIcon />
        </span>
      </button>

      {expanded ? (
        <div className={styles.pieces} role="group" aria-label={label}>
          {group.sections.map((card) => (
            <PracticePieceRow key={card.id} card={card} onOpen={onOpenCard} />
          ))}
        </div>
      ) : null}
    </div>
  );
}
