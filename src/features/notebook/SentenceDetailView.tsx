import { useEffect, useState } from "react";
import { Button } from "../../components/Button";
import { Tag } from "../../components/Tag";
import { copy } from "../../copy";
import type { RemoveAction, SentenceViewItem } from "../../lib/notebook";
import { HeadphonesIcon, PaperIcon } from "../home/icons";
import { ClipWavePlayer } from "./ClipWavePlayer";
import { TrashIcon } from "./icons";
import type { MediaClipState } from "./useMediaClipPlayer";
import styles from "./NotebookCards.module.css";

export function SentenceDetailView({
  item,
  practicing,
  player,
  onRemove,
  onOpenPaper,
}: {
  item: SentenceViewItem;
  practicing: boolean;
  player: MediaClipState;
  onRemove: (action: RemoveAction) => void;
  onOpenPaper: (groupId: string, questionNumber: number) => void;
}) {
  const [revealed, setRevealed] = useState(false);

  useEffect(() => {
    setRevealed(false);
  }, [item.id, practicing]);

  if (practicing) {
    return (
      <div className={styles.practiceBox}>
        <ClipWavePlayer clip={item.clip} player={player} />

        {revealed ? (
          item.text ? (
            <p className={styles.line}>{item.text}</p>
          ) : (
            <p className={styles.missing}>{copy.notebookMissing}</p>
          )
        ) : (
          <p className={styles.hiddenText}>{copy.listenOnlyPlaceholder}</p>
        )}

        <div className={styles.practiceActions}>
          <Button variant="local" size="compact" onClick={() => setRevealed((prev) => !prev)}>
            {revealed ? copy.notebookHideSentence : copy.notebookRevealSentence}
          </Button>
        </div>
      </div>
    );
  }

  return (
    <article className={styles.card}>
      <div className={styles.metaRow}>
        <div className={styles.originGroup}>
          <span className={styles.originIcon} aria-hidden>
            {item.source === "paper" ? <PaperIcon /> : <HeadphonesIcon />}
          </span>
          <Tag kind={item.source === "paper" ? "sourcePaper" : "sourceIntensive"} />
          <p className={styles.originText}>{item.locationLabel}</p>
          {item.isExcerpt ? <Tag kind="excerpt" /> : null}
        </div>

        <div className={styles.cardActions}>
          {item.paperRef ? (
            <Button
              variant="text"
              size="compact"
              className={styles.linkBtn}
              onClick={() => onOpenPaper(item.paperRef!.groupId, item.paperRef!.questionNumber)}
            >
              {`${copy.notebookViewOriginal} ›`}
            </Button>
          ) : null}
          <Button
            variant="text"
            size="compact"
            className={styles.iconAction}
            aria-label={copy.notebookRemove}
            onClick={() => onRemove(item.removeAction)}
          >
            <TrashIcon />
          </Button>
        </div>
      </div>

      {item.text ? <p className={styles.line}>{item.text}</p> : <p className={styles.missing}>{copy.notebookMissing}</p>}

      <ClipWavePlayer clip={item.clip} player={player} />
    </article>
  );
}
