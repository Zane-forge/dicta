import { useRef, useState } from "react";
import { Button } from "../../components/Button";
import { Toaster, type ToastNotice } from "../../components/Toaster";
import { copy, notebookAddLabel } from "../../copy";
import {
  epochOf,
  hasFirstWrong,
  loadNotebook,
  saveNotebook,
  supplementWrongs,
  type NotebookStore,
} from "../../lib/notebook";
import { getLearningStorage } from "../../lib/sync/scopedStorage";
import { MistakeList } from "./MistakeList";
import type { MistakeItem } from "./summary";
import styles from "./ResultMistakes.module.css";

export function ResultMistakes({
  bookId,
  sectionId,
  items,
  playingId,
  onPlay,
  capture = true,
  reviewTitle,
}: {
  bookId: string;
  sectionId: string;
  items: readonly MistakeItem[];
  playingId: string | null;
  onPlay: (item: MistakeItem) => void;
  /** 错词听力的词本来就在错题本里，再记一次会把同一批词重复抽进练习。 */
  capture?: boolean;
  reviewTitle?: string;
}) {
  const [store, setStore] = useState<NotebookStore>(() => loadNotebook(getLearningStorage()));
  const [selected, setSelected] = useState<string[]>([]);
  const [notice, setNotice] = useState<ToastNotice | null>(null);
  const saving = useRef(false);
  const epoch = epochOf(store, bookId, sectionId);
  const recordedIds = new Set(
    items.filter((item) => hasFirstWrong(store, epoch, bookId, sectionId, item.blankId)).map((item) => item.blankId),
  );
  const selectedIds = new Set(selected.filter((id) => !recordedIds.has(id)));
  const allIn = items.length > 0 && items.every((item) => recordedIds.has(item.blankId));

  function flash(tone: ToastNotice["tone"], message: string) {
    setNotice((current) => {
      if (current && current.tone === tone && current.message === message) return current;
      return { tone, message, token: Date.now() };
    });
  }

  function add() {
    if (saving.current || selectedIds.size === 0) return;
    saving.current = true;
    try {
      const storage = getLearningStorage();
      const current = loadNotebook(storage);
      const epochNow = epochOf(current, bookId, sectionId);
      const createdAt = new Date().toISOString();
      const drafts = items
        .filter((item) => selectedIds.has(item.blankId) && !hasFirstWrong(current, epochNow, bookId, sectionId, item.blankId))
        .map((item) => ({
          bookId,
          sectionId,
          sentenceIndex: item.sentenceIndex,
          blankId: item.blankId,
          answer: item.answer,
          input: item.input,
          errorType: item.errorType,
          epoch: epochNow,
          createdAt,
        }));
      const result = supplementWrongs(current, drafts);
      if (result.added.length === 0) return;
      if (!saveNotebook(result.store, storage)) {
        flash("error", copy.notebookWriteFailed);
        return;
      }
      setStore(result.store);
      setSelected([]);
      flash("success", copy.notebookAdded);
    } finally {
      saving.current = false;
    }
  }

  return (
    <div className={styles.panel}>
      {reviewTitle ? <h2 className={styles.reviewTitle}>{reviewTitle}</h2> : null}
      <MistakeList
        items={items}
        playingId={playingId}
        onPlay={onPlay}
        recordedIds={recordedIds}
        selectedIds={selectedIds}
        selectable={capture}
        onToggle={(blankId) => {
          if (!capture) return;
          setSelected((current) => (current.includes(blankId) ? current.filter((id) => id !== blankId) : [...current, blankId]));
        }}
      />
      {capture ? <div className={styles.add}>
        <Button variant="accent" disabled={allIn || selectedIds.size === 0} onClick={add}>
          {allIn ? copy.notebookAddAll : notebookAddLabel(selectedIds.size)}
        </Button>
      </div> : null}
      <Toaster notice={notice} onClose={() => setNotice(null)} />
    </div>
  );
}
