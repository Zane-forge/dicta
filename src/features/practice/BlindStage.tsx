import { useState } from "react";
import { Button } from "../../components/Button";
import { GlassTabs } from "../../components/GlassTabs";
import type { Sentence as SentenceData } from "../../content/types";
import { copy, playbackRateLabel } from "../../copy";
import { PlayIcon } from "../home/icons";
import { EyeOffIcon, HintIcon, PauseIcon, TranscriptIcon } from "./icons";
import type { PlaybackPhase } from "./player";
import { Sentence } from "./Sentence";
import type { BlankView } from "./view";
import { SentenceWave } from "./SentenceWave";
import styles from "./BlindStage.module.css";

type Reveal = "blind" | "hint" | "full";

export function BlindStage({
  sentence,
  phase,
  progress,
  peaks,
  rate,
  onToggle,
  onCycleRate,
  onRetry,
}: {
  sentence: SentenceData;
  phase: PlaybackPhase;
  progress: number;
  peaks: readonly number[];
  rate: number;
  onToggle: () => void;
  onCycleRate: () => void;
  onRetry: () => void;
}) {
  const [trackedIndex, setTrackedIndex] = useState(sentence.index);
  const [reveal, setReveal] = useState<Reveal>("blind");
  if (trackedIndex !== sentence.index) {
    setTrackedIndex(sentence.index);
    setReveal("blind");
  }

  const hintDisabled = sentence.blanks.length === 0;
  const blanks: BlankView[] = sentence.blanks.map((blank) => ({
    blank,
    editable: false,
    value: "",
    attempt: undefined,
  }));
  const playing = phase === "playing";
  const transportLabel = playing ? copy.pause : phase === "blocked" ? copy.startPlayback : copy.resume;
  const rateLabel = playbackRateLabel(rate);

  return (
    <div className={styles.panel}>
      {phase === "error" ? (
        <div className={styles.audioError}>
          <p>{copy.audioFailed}</p>
          <Button variant="local" onClick={onRetry}>
            {copy.retry}
          </Button>
        </div>
      ) : null}
      <div className={styles.transport}>
        <span className={playing ? `${styles.roundWrap} ${styles.roundPlaying}` : styles.roundWrap}>
          <Button
            variant="local"
            className={styles.round}
            aria-label={transportLabel}
            aria-pressed={playing}
            disabled={phase === "error"}
            icon={playing ? <PauseIcon /> : <PlayIcon />}
            onClick={onToggle}
          />
        </span>
        <SentenceWave peaks={peaks} progress={progress} playing={playing} />
        <Button
          variant="local"
          className={styles.rate}
          aria-label={`${copy.playbackRate} ${rateLabel}`}
          onClick={onCycleRate}
        >
          {rateLabel}
        </Button>
      </div>
      <div className={styles.tabs}>
        <GlassTabs
          label={copy.blindReveal}
          size="lg"
          fullWidth
          value={reveal}
          onChange={setReveal}
          options={[
            { value: "blind", label: copy.modeBlind, icon: <EyeOffIcon /> },
            { value: "hint", label: copy.blankHint, icon: <HintIcon />, disabled: hintDisabled },
            { value: "full", label: copy.fullTranscript, icon: <TranscriptIcon /> },
          ]}
        />
      </div>
      {reveal === "hint" && !hintDisabled ? (
        <Sentence
          compact
          sentence={sentence}
          hiddenBlankIds={new Set()}
          blanks={blanks}
          showTranscript={false}
          focusToken={`${sentence.index}:hint`}
          onChange={() => undefined}
        />
      ) : null}
      {reveal === "full" ? <p className={styles.full}>{sentence.text}</p> : null}
    </div>
  );
}
