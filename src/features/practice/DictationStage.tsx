import { Button } from "../../components/Button";
import { ScrollArea } from "../../components/ScrollArea";
import { copy } from "../../copy";
import { ListenOnlyHint } from "./ListenOnlyHint";
import { SaveActionButton } from "./SaveActionButton";
import { Sentence } from "./Sentence";
import type { PlaybackPhase } from "./player";
import type { PracticeView } from "./view";
import styles from "./PracticeSession.module.css";

export function DictationStage({
  view,
  phase,
  onStart,
  onRetry,
  onChange,
  onRedo,
  onReveal,
  onCancelCountdown,
  favorite,
}: {
  view: PracticeView;
  phase: PlaybackPhase;
  onStart: () => void;
  onRetry: () => void;
  onChange: (blankId: string, value: string) => void;
  onRedo: () => void;
  onReveal: () => void;
  onCancelCountdown: () => void;
  favorite: {
    multi: boolean;
    picked: ReadonlySet<string>;
    saved: boolean;
    disabled: boolean;
    resetKey: string;
    togglePick: (blankId: string) => void;
    commit: () => boolean;
  } | null;
}) {
  const sentence = view.sentence;
  return (
    <div className={styles.column}>
      <ScrollArea className={styles.sentenceSlot} resetKey={sentence?.index ?? phase}>
        {phase === "playing" ? (
          <p className={styles.playing} aria-label={copy.playing}>
            🔊
          </p>
        ) : null}
        {phase === "blocked" ? (
          <Button variant="local" onClick={onStart}>{`▶ ${copy.startPlayback}`}</Button>
        ) : null}
        {phase === "error" ? (
          <div className={styles.audioError}>
            <p>{copy.audioFailed}</p>
            <Button variant="local" onClick={onRetry}>
              {copy.retry}
            </Button>
          </div>
        ) : null}
        {sentence && view.listenOnly && !view.revealed ? <ListenOnlyHint onReveal={onReveal} /> : null}
        {sentence && (!view.listenOnly || view.revealed) ? (
          <Sentence
            sentence={sentence}
            hiddenBlankIds={view.hiddenBlankIds}
            blanks={view.blanks}
            showTranscript={view.showTranscript}
            focusToken={`${sentence.index}:${view.redoing ? "redo" : "answer"}`}
            onChange={onChange}
            pickedBlankIds={favorite?.picked}
            onPickBlank={
              favorite?.multi
                ? (blankId) => {
                    onCancelCountdown();
                    favorite.togglePick(blankId);
                  }
                : undefined
            }
            onPickArm={favorite?.multi ? onCancelCountdown : undefined}
          />
        ) : null}
      </ScrollArea>
      {view.showRedo || favorite ? (
        <div className={styles.actions}>
          {view.showRedo ? (
            <Button variant="local" onClick={onRedo}>
              {copy.retrySentence}
            </Button>
          ) : null}
          {favorite ? (
            <SaveActionButton
              saved={favorite.saved}
              idleFresh={copy.favorite}
              idleSaved={copy.saved}
              resetKey={favorite.resetKey}
              disabled={favorite.disabled}
              onArm={onCancelCountdown}
              onClick={() => {
                onCancelCountdown();
                return favorite.commit();
              }}
            />
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
