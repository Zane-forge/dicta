import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { PLAYBACK_RATES, WAVEFORM_BARS } from "../../config";
import { attachListeningTimeTracker } from "../../lib/listeningTime";
import { type AudioLike, SentencePlayer, type PlaybackPhase } from "./player";
import { waveformPeaks } from "./waveform";

let playbackArmed = false;

function armPlayback(): void {
  playbackArmed = true;
}

if (typeof window !== "undefined") {
  window.addEventListener("pointerdown", armPlayback, true);
}

/** 只有这次打开里点过页面，并且练习页正显示在前台，才自动播放。 */
export function browserCanAutoplay(): boolean {
  return playbackArmed && document.visibilityState === "visible" && document.hasFocus();
}

export function createBrowserAudio(): AudioLike {
  const audio = new Audio();
  attachListeningTimeTracker(audio);
  return {
    get src() {
      return audio.src;
    },
    set src(value: string) {
      audio.src = value;
    },
    get currentTime() {
      return audio.currentTime;
    },
    set currentTime(value: number) {
      audio.currentTime = value;
    },
    get playbackRate() {
      return audio.playbackRate;
    },
    set playbackRate(value: number) {
      audio.playbackRate = value;
    },
    get duration() {
      return audio.duration;
    },
    play: () => audio.play(),
    pause: () => audio.pause(),
    addEventListener: (type, listener) => {
      audio.addEventListener(type, listener);
    },
    removeEventListener: (type, listener) => {
      audio.removeEventListener(type, listener);
    },
  };
}

function isAbort(error: unknown): boolean {
  return typeof error === "object" && error !== null && "name" in error && error.name === "AbortError";
}

async function readPeaks(src: string, signal: AbortSignal): Promise<number[]> {
  const response = await fetch(src, { signal });
  if (!response.ok) throw new Error("waveform");
  const bytes = await response.arrayBuffer();
  if (signal.aborted) return [];
  const context = new AudioContext();
  try {
    const decoded = await context.decodeAudioData(bytes.slice(0));
    return waveformPeaks(decoded.getChannelData(0), WAVEFORM_BARS);
  } finally {
    void context.close();
  }
}

export function useSentenceAudio(src: string | null): {
  phase: PlaybackPhase;
  progress: number;
  peaks: readonly number[];
  rate: number;
  replay: () => void;
  retry: () => void;
  start: () => void;
  halt: () => void;
  toggle: () => void;
  cycleRate: () => void;
} {
  const playerRef = useRef<SentencePlayer | null>(null);
  if (playerRef.current === null) playerRef.current = new SentencePlayer(createBrowserAudio, browserCanAutoplay);
  const player = playerRef.current;
  const [phase, setPhase] = useState<PlaybackPhase>(player.phase);
  const [progress, setProgress] = useState(0);
  const [rate, setRate] = useState(player.playbackRate);
  const [wave, setWave] = useState<{ src: string; peaks: number[] } | null>(null);

  useEffect(() => {
    const sync = () => {
      setPhase(player.phase);
      setRate(player.playbackRate);
      const next = player.progress;
      setProgress((prev) => (Math.abs(prev - next) < 0.001 ? prev : next));
    };
    const unsubscribe = player.subscribe(sync);
    let frame = 0;
    let stopped = false;
    const tick = () => {
      if (stopped) return;
      if (player.phase === "playing") {
        const next = player.progress;
        setProgress((prev) => (Math.abs(prev - next) < 0.001 ? prev : next));
      }
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => {
      stopped = true;
      cancelAnimationFrame(frame);
      unsubscribe();
    };
  }, [player]);

  useLayoutEffect(() => {
    if (src) player.load(src);
  }, [player, src]);

  useEffect(() => {
    if (!src) return;
    const controller = new AbortController();
    let cancelled = false;
    readPeaks(src, controller.signal)
      .then((peaks) => {
        if (!cancelled) setWave({ src, peaks });
      })
      .catch((error: unknown) => {
        if (cancelled || isAbort(error)) return;
        setWave({ src, peaks: [] });
      });
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [src]);

  useEffect(() => () => player.dispose(), [player]);

  const replay = useCallback(() => player.replay(), [player]);
  const retry = useCallback(() => player.retry(), [player]);
  const start = useCallback(() => player.start(), [player]);
  const halt = useCallback(() => player.halt(), [player]);
  const toggle = useCallback(() => player.toggle(), [player]);
  const cycleRate = useCallback(() => player.cycleRate(PLAYBACK_RATES), [player]);
  const peaks = wave?.src === src ? wave.peaks : [];

  return { phase, progress, peaks, rate, replay, retry, start, halt, toggle, cycleRate };
}
