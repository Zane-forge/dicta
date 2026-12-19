import type { CSSProperties } from "react";
import { Button } from "../../components/Button";
import { GlassPopover } from "../../components/GlassPopover";
import { copy, playbackRateLabel } from "../../copy";
import { formatClock, type PaperAudioController } from "./usePaperAudio";
import styles from "./PaperAudioBar.module.css";

export function PaperAudioBar({ audio }: { audio: PaperAudioController }) {
  const max = Math.max(audio.duration, 1);
  const progressPct = Math.min(100, Math.max(0, (audio.currentTime / max) * 100));

  return (
    <GlassPopover padding="sm">
      <div className={styles.bar}>
        <div className={styles.controls}>
          <Button
            variant="local"
            size="compact"
            aria-label={audio.playing ? copy.paperPauseAudio : copy.paperPlayAudio}
            onClick={audio.toggle}
          >
            {audio.playing ? `❚❚ ${copy.pause}` : `▶ ${copy.startPlayback}`}
          </Button>
          <Button variant="nav" size="compact" onClick={() => audio.rewind(5)}>
            {copy.paperRewind5s}
          </Button>
          <Button variant="nav" size="compact" onClick={audio.restart}>
            {copy.paperRestartAudio}
          </Button>
        </div>

        <div className={styles.scrubber}>
          <span className={styles.time}>{formatClock(audio.currentTime)}</span>
          <input
            type="range"
            className={styles.range}
            min={0}
            max={max}
            step={0.5}
            value={Math.min(audio.currentTime, max)}
            aria-label={copy.paperAudioScrub}
            style={{ "--paper-audio-pct": `${progressPct}%` } as CSSProperties}
            onChange={(event) => audio.seek(Number(event.target.value))}
          />
          <span className={styles.time}>{formatClock(audio.duration)}</span>
        </div>

        <div className={styles.tail}>
          <Button variant="nav" size="compact" aria-label={copy.playbackRate} onClick={audio.cycleRate}>
            {playbackRateLabel(audio.rate)}
          </Button>
        </div>
      </div>
      {audio.error ? (
        <div className={styles.error}>
          <span>{copy.audioFailed}</span>
          <Button variant="local" size="compact" onClick={audio.retry}>
            {copy.retry}
          </Button>
        </div>
      ) : null}
    </GlassPopover>
  );
}
