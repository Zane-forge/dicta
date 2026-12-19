import { Button } from "../../components/Button";
import { Tag } from "../../components/Tag";
import { copy, sentenceLabel } from "../../copy";
import type { MistakeItem } from "./summary";
import styles from "./MistakeList.module.css";

export function MistakeList({
  items,
  playingId,
  onPlay,
  recordedIds,
  selectedIds,
  onToggle,
  selectable = true,
}: {
  items: readonly MistakeItem[];
  playingId: string | null;
  onPlay: (item: MistakeItem) => void;
  recordedIds: ReadonlySet<string>;
  selectedIds: ReadonlySet<string>;
  onToggle: (blankId: string) => void;
  selectable?: boolean;
}) {
  return (
    <div className={styles.list}>
      {items.map((item) => {
        const playing = item.blankId === playingId;
        const recorded = recordedIds.has(item.blankId);
        return (
          <div
            key={item.blankId}
            className={`${styles.row} ${selectable ? "" : styles.rowPlain} ${playing ? styles.playing : ""}`}
          >
            {selectable ? (
              recorded ? (
                <Tag kind="added" />
              ) : (
                <input
                  className={styles.check}
                  type="checkbox"
                  checked={selectedIds.has(item.blankId)}
                  aria-label={item.answer}
                  onChange={() => onToggle(item.blankId)}
                />
              )
            ) : null}
            <span className={styles.sentence}>{sentenceLabel(item.sentenceIndex)}</span>
            <span className={styles.input}>{item.input}</span>
            <span className={styles.arrow} aria-hidden="true">
              →
            </span>
            <span className={styles.answer}>{item.answer}</span>
            <Tag kind={item.errorType} />
            <Button variant="local" onClick={() => onPlay(item)}>
              ▶
            </Button>
            {playing ? <span className={styles.live}>{copy.playing}</span> : null}
          </div>
        );
      })}
    </div>
  );
}
