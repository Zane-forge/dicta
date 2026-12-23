import { Button } from "../../components/Button";
import { copy } from "../../copy";
import type { MediaClipSpec } from "../../lib/notebook";
import { PlayIcon } from "../home/icons";
import { SentenceWave } from "../practice/SentenceWave";
import { PauseIcon } from "./icons";
import { clipWaveKey, type MediaClipState } from "./useMediaClipPlayer";
import styles from "./ClipWavePlayer.module.css";

function formatClock(seconds: number | undefined): string {
  if (seconds === undefined || !Number.isFinite(seconds) || seconds <= 0) return "0:00";
  const total = Math.round(seconds);
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
}

export function ClipWavePlayer({
  clip,
  player,
  label,
}: {
  clip: MediaClipSpec | null;
  player: MediaClipState;
  label?: string;
}) {
  const key = clip ? clipWaveKey(clip) : "";
  const isActive = clip !== null && player.activeId === clip.id;
  const isPlaying = isActive && player.playing;
  const fallbackSpan =
    clip?.startSec !== undefined && clip.endSec !== undefined && clip.endSec > clip.startSec
      ? clip.endSec - clip.startSec
      : undefined;
  const seconds = (key ? player.durations[key] : undefined) ?? fallbackSpan;

  return (
    <div className={styles.row}>
      {label ? <span className={styles.label}>{label}</span> : null}
      <Button
        variant="local"
        className={styles.play}
        aria-label={isPlaying ? copy.pause : label ?? copy.startPlayback}
        disabled={!clip?.src}
        icon={isPlaying ? <PauseIcon /> : <PlayIcon />}
        onClick={() => {
          if (clip) player.play(clip.id);
        }}
      />
      <SentenceWave dense peaks={key ? (player.peaks[key] ?? []) : []} progress={isActive ? player.progress : 0} playing={isPlaying} />
      <span className={styles.time}>{formatClock(seconds)}</span>
    </div>
  );
}
