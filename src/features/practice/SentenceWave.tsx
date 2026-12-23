import type { CSSProperties } from "react";
import { barFill } from "./waveform";
import styles from "./SentenceWave.module.css";

type WaveBarStyle = CSSProperties & {
  "--bar-crest"?: string;
  "--bar-delay"?: string;
  "--bar-dur"?: string;
};

/** 播放头附近形成平滑声浪抬升，距播放头越近抬升越高。 */
function playheadCrest(index: number, count: number, progress: number, playing: boolean): number {
  if (!playing || count <= 0) return 1;
  const head = progress * count;
  const dist = Math.abs(index + 0.5 - head);
  if (dist >= 4.5) return 1;
  const falloff = Math.exp(-(dist * dist) / 4.2);
  return 1 + 0.28 * falloff;
}

export function SentenceWave({
  peaks,
  progress,
  dense = false,
  playing = false,
}: {
  peaks: readonly number[];
  progress: number;
  dense?: boolean;
  playing?: boolean;
}) {
  const waveClass = [
    styles.wave,
    dense ? styles.dense : "",
    playing ? styles.playing : "",
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <div className={waveClass} aria-hidden="true">
      {peaks.map((peak, index) => {
        const fill = barFill(index, peaks.length, progress);
        const played = `${fill * 100}%`;
        const crest = playheadCrest(index, peaks.length, progress, playing);
        const isHead = playing && crest > 1.12;
        const barStyle: WaveBarStyle = {
          height: `${Math.max(peak, playing ? 0.12 : 0.08) * 100}%`,
          background: `linear-gradient(to right, var(--wave-played) ${played}, var(--wave-unplayed) ${played})`,
          "--bar-crest": crest.toFixed(3),
          "--bar-delay": `${((index * 73) % 700) * -1}ms`,
          "--bar-dur": `${680 + (index % 5) * 110}ms`,
        };
        return (
          <span
            key={index}
            className={isHead ? `${styles.bar} ${styles.barActive}` : styles.bar}
            style={barStyle}
          />
        );
      })}
    </div>
  );
}
