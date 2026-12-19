import { useEffect, useRef, useState } from "react";
import { Button } from "../../components/Button";
import { NOTEBOOK_AUTO_NOTE_MS, NOTEBOOK_UNDO_NOTE_MS } from "../../config";
import { copy, notebookAutoNoted } from "../../copy";
import styles from "./NotebookHint.module.css";

/** 与 `--motion-normal` 一致，淡出结束后再卸下。 */
const FADE_MS = 300;

type Shown =
  | { key: string; kind: "noted"; count: number }
  | { key: string; kind: "undone" }
  | { key: string; kind: "failed" };

export function NotebookHint({
  token,
  count,
  failed,
  onUndo,
}: {
  token: number | null;
  count: number | null;
  failed: boolean;
  onUndo: () => void;
}) {
  const [shown, setShown] = useState<Shown | null>(null);
  const [leaving, setLeaving] = useState(false);
  const generation = useRef(0);
  const timers = useRef<number[]>([]);
  const seenNote = useRef<string | null>(null);

  function clearTimers() {
    for (const id of timers.current) window.clearTimeout(id);
    timers.current = [];
  }

  function hold(next: Shown, ms: number) {
    const ticket = generation.current + 1;
    generation.current = ticket;
    clearTimers();
    setLeaving(false);
    setShown(next);
    timers.current.push(
      window.setTimeout(() => {
        if (generation.current !== ticket) return;
        setLeaving(true);
      }, ms),
    );
    timers.current.push(
      window.setTimeout(() => {
        if (generation.current !== ticket) return;
        setShown(null);
      }, ms + FADE_MS),
    );
  }

  useEffect(() => {
    if (token === null || count === null || seenNote.current === String(token)) return;
    seenNote.current = String(token);
    hold({ key: String(token), kind: "noted", count }, NOTEBOOK_AUTO_NOTE_MS);
  }, [token, count]);

  useEffect(() => {
    if (!failed) return;
    hold({ key: "failed", kind: "failed" }, NOTEBOOK_AUTO_NOTE_MS);
  }, [failed]);

  useEffect(() => () => clearTimers(), []);

  if (!shown) return null;
  const className = leaving ? `${styles.bubble} ${styles.out}` : styles.bubble;
  return (
    <div className={styles.dock}>
      {shown.kind === "noted" ? (
        <p className={`${className} ${styles.noted}`} role="status">
          <span>{notebookAutoNoted(shown.count)}</span>
          <Button
            variant="text"
            size="compact"
            onClick={() => {
              onUndo();
              hold({ key: `${shown.key}:undo`, kind: "undone" }, NOTEBOOK_UNDO_NOTE_MS);
            }}
          >
            {copy.notebookUndo}
          </Button>
        </p>
      ) : (
        <p className={`${className} ${shown.kind === "failed" ? styles.failed : styles.noted}`} role="status">
          {shown.kind === "failed" ? copy.notebookWriteFailed : copy.notebookUndone}
        </p>
      )}
    </div>
  );
}
