import { useEffect, useRef } from "react";
import type { Sentence as SentenceData } from "../../content/types";
import { BlankInput } from "./BlankInput";
import { splitSentence } from "./pieces";
import type { BlankView } from "./view";
import styles from "./Sentence.module.css";

export function Sentence({
  sentence,
  hiddenBlankIds,
  blanks,
  showTranscript,
  focusToken,
  onChange,
  compact = false,
  pickedBlankIds,
  onPickBlank,
  onPickArm,
}: {
  sentence: SentenceData;
  hiddenBlankIds: ReadonlySet<string>;
  blanks: readonly BlankView[];
  showTranscript: boolean;
  focusToken: string;
  onChange: (blankId: string, value: string) => void;
  /** 盲听挖空提示放在波形下面，用正文号，避免把整页撑出滚动。 */
  compact?: boolean;
  pickedBlankIds?: ReadonlySet<string>;
  onPickBlank?: (blankId: string) => void;
  onPickArm?: () => void;
}) {
  const focusRef = useRef<HTMLInputElement>(null);
  const byId = new Map(blanks.map((item) => [item.blank.id, item]));
  const pieces = splitSentence(sentence, hiddenBlankIds);
  const transcript = splitSentence(sentence, new Set());
  const firstEditable = pieces.find((piece) => piece.type === "blank" && byId.get(piece.blank.id)?.editable);
  const firstEditableId = firstEditable && firstEditable.type === "blank" ? firstEditable.blank.id : null;

  useEffect(() => {
    focusRef.current?.focus({ preventScroll: true });
  }, [focusToken]);

  return (
    <div className={compact ? `${styles.block} ${styles.compact}` : styles.block}>
      <p className={styles.line}>
        {pieces.map((piece, index) => {
          if (piece.type === "text") return <span key={`t-${index}`}>{piece.text}</span>;
          const view = byId.get(piece.blank.id);
          if (!view) return <span key={piece.blank.id}>{sentence.text.slice(piece.blank.charStart, piece.blank.charEnd)}</span>;
          return (
            <BlankInput
              key={piece.blank.id}
              blank={view.blank}
              value={view.value}
              editable={view.editable}
              attempt={view.attempt}
              inputRef={view.blank.id === firstEditableId ? focusRef : undefined}
              onChange={(value) => onChange(view.blank.id, value)}
              picked={pickedBlankIds?.has(view.blank.id) ?? false}
              onPick={onPickBlank && view.attempt?.result.correct ? () => onPickBlank(view.blank.id) : undefined}
              onPickArm={onPickArm}
            />
          );
        })}
      </p>
      {showTranscript ? (
        <p className={styles.transcript}>
          {transcript.map((piece, index) =>
            piece.type === "text" ? (
              <span key={`o-${index}`}>{piece.text}</span>
            ) : (
              <strong key={piece.blank.id}>{sentence.text.slice(piece.blank.charStart, piece.blank.charEnd)}</strong>
            ),
          )}
        </p>
      ) : null}
    </div>
  );
}
