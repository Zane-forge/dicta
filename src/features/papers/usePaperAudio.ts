import { useCallback, useEffect, useRef, useState } from "react";
import { PLAYBACK_RATES } from "../../config";
import { attachListeningTimeTracker } from "../../lib/listeningTime";

export interface PaperAudioController {
  playing: boolean;
  currentTime: number;
  duration: number;
  rate: number;
  error: boolean;
  toggle: () => void;
  seek: (seconds: number) => void;
  rewind: (seconds: number) => void;
  restart: () => void;
  cycleRate: () => void;
  retry: () => void;
}

export function formatClock(seconds: number): string {
  const safe = Number.isFinite(seconds) && seconds > 0 ? Math.floor(seconds) : 0;
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

export function usePaperAudio(
  src: string,
  fallbackDuration: number,
  initialTime = 0,
  onTimePause?: (seconds: number) => void,
): PaperAudioController {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const initialApplied = useRef(false);
  const onTimePauseRef = useRef(onTimePause);
  onTimePauseRef.current = onTimePause;

  const [playing, setPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(initialTime);
  const [duration, setDuration] = useState(fallbackDuration);
  const [rateIndex, setRateIndex] = useState(1);
  const [error, setError] = useState(false);

  const rate = PLAYBACK_RATES[rateIndex] ?? 1;

  useEffect(() => {
    const audio = new Audio(src);
    audio.preload = "metadata";
    audioRef.current = audio;
    const detachListening = attachListeningTimeTracker(audio);
    initialApplied.current = false;
    setError(false);
    setPlaying(false);
    setCurrentTime(initialTime);
    setDuration(fallbackDuration);

    const onLoaded = () => {
      if (Number.isFinite(audio.duration) && audio.duration > 0) {
        setDuration(audio.duration);
      }
      if (!initialApplied.current && initialTime > 0 && initialTime < (audio.duration || fallbackDuration)) {
        audio.currentTime = initialTime;
        initialApplied.current = true;
      }
    };
    const onTimeUpdate = () => setCurrentTime(audio.currentTime);
    const onPlay = () => setPlaying(true);
    const onPause = () => {
      setPlaying(false);
      onTimePauseRef.current?.(audio.currentTime);
    };
    const onEnded = () => {
      setPlaying(false);
      onTimePauseRef.current?.(audio.currentTime);
    };
    const onError = () => {
      setPlaying(false);
      setError(true);
    };

    audio.addEventListener("loadedmetadata", onLoaded);
    audio.addEventListener("timeupdate", onTimeUpdate);
    audio.addEventListener("play", onPlay);
    audio.addEventListener("pause", onPause);
    audio.addEventListener("ended", onEnded);
    audio.addEventListener("error", onError);

    return () => {
      onTimePauseRef.current?.(audio.currentTime);
      audio.pause();
      detachListening();
      audio.removeEventListener("loadedmetadata", onLoaded);
      audio.removeEventListener("timeupdate", onTimeUpdate);
      audio.removeEventListener("play", onPlay);
      audio.removeEventListener("pause", onPause);
      audio.removeEventListener("ended", onEnded);
      audio.removeEventListener("error", onError);
      audio.src = "";
      audioRef.current = null;
    };
  }, [src, fallbackDuration, initialTime]);

  useEffect(() => {
    if (audioRef.current) audioRef.current.playbackRate = rate;
  }, [rate]);

  const toggle = useCallback(() => {
    const audio = audioRef.current;
    if (!audio) return;
    if (audio.paused) {
      setError(false);
      void audio.play().catch(() => setPlaying(false));
    } else {
      audio.pause();
    }
  }, []);

  const seek = useCallback((seconds: number) => {
    const audio = audioRef.current;
    if (!audio) return;
    const cap = Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : fallbackDuration;
    const clamped = Math.max(0, Math.min(seconds, cap));
    audio.currentTime = clamped;
    setCurrentTime(clamped);
  }, [fallbackDuration]);

  const rewind = useCallback((seconds: number) => {
    const audio = audioRef.current;
    if (!audio) return;
    const target = Math.max(0, audio.currentTime - seconds);
    audio.currentTime = target;
    setCurrentTime(target);
  }, []);

  const restart = useCallback(() => {
    const audio = audioRef.current;
    if (!audio) return;
    audio.currentTime = 0;
    setCurrentTime(0);
    setError(false);
    void audio.play().catch(() => setPlaying(false));
  }, []);

  const cycleRate = useCallback(() => {
    setRateIndex((current) => (current + 1) % PLAYBACK_RATES.length);
  }, []);

  const retry = useCallback(() => {
    const audio = audioRef.current;
    if (!audio) return;
    setError(false);
    audio.load();
    void audio.play().catch(() => setPlaying(false));
  }, []);

  return { playing, currentTime, duration, rate, error, toggle, seek, rewind, restart, cycleRate, retry };
}
