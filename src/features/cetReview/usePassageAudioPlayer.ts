import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { PLAYBACK_RATES } from "../../config";
import { attachListeningTimeTracker } from "../../lib/listeningTime";
import type { ReviewSentence } from "../../lib/papers/reviewContent";
import type { PassageRange } from "./types";

export interface PassageAudioPlayer {
  active: string;
  currentSentenceIndex: number | undefined;
  /** 相对本篇起点的当前进度（秒） */
  relativeTime: number;
  /** 本篇音频总时长（秒） */
  passageDuration: number;
  rate: number;
  error: boolean;
  follow: boolean;
  resume: boolean;
  play: (id: string, clip: PassageRange) => void;
  stop: () => void;
  toggleFull: () => void;
  seekRelative: (relativeSeconds: number) => void;
  setPlaybackRate: (rate: number) => void;
  setFollow: (follow: boolean) => void;
}

/**
 * 限定在本篇 passageAudio [start, end] 区间内的音频播放器。
 * 所有音频时间均为音频文件的绝对秒数；进度条显示相对本篇的时间，定位只换算一次。
 */
export function usePassageAudioPlayer(
  src: string,
  passageStart: number,
  passageEnd: number,
  sentences: readonly ReviewSentence[],
): PassageAudioPlayer {
  const safeStart = Number.isFinite(passageStart) && passageStart >= 0 ? passageStart : 0;
  const fallbackEnd = sentences.length > 0 ? sentences[sentences.length - 1].end : safeStart + 1;
  const safeEnd = Number.isFinite(passageEnd) && passageEnd > safeStart ? passageEnd : Math.max(fallbackEnd, safeStart + 1);
  const passageDuration = Math.max(0.1, safeEnd - safeStart);

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const stopAtRef = useRef<number>(safeEnd);
  const serialRef = useRef(0);
  const rateRef = useRef<number>(1);

  const [active, setActive] = useState("");
  const [whole, setWhole] = useState(true);
  const [absTime, setAbsTime] = useState(safeStart);
  const [rate, setRate] = useState<number>(1);
  const [error, setError] = useState(false);
  const [follow, setFollow] = useState(true);

  useEffect(() => {
    rateRef.current = rate;
  }, [rate]);

  // 切篇或更换音频源时重置状态并停止旧音频
  useEffect(() => {
    serialRef.current += 1;
    stopAtRef.current = safeEnd;
    setActive("");
    setWhole(true);
    setAbsTime(safeStart);
    setError(false);
    setFollow(true);

    if (!src) {
      audioRef.current = null;
      return;
    }

    const node = new Audio(src);
    audioRef.current = node;
    node.preload = "metadata";
    const detachListening = attachListeningTimeTracker(node);
    let frame = 0;
    let last = -1;

    function tick() {
      const now = node.currentTime;
      if (now >= stopAtRef.current) {
        node.pause();
        const clamped = Math.min(Math.max(stopAtRef.current, safeStart), safeEnd);
        setAbsTime(clamped);
        setActive("");
        return;
      }
      if (Math.abs(now - last) > 0.08) {
        setAbsTime(now);
        last = now;
      }
      if (!node.paused) {
        frame = requestAnimationFrame(tick);
      }
    }

    node.onplay = () => {
      cancelAnimationFrame(frame);
      tick();
    };
    node.ontimeupdate = () => {
      if (!node.paused && node.currentTime >= stopAtRef.current) {
        tick();
      }
    };
    node.onerror = () => {
      setActive("");
      setError(true);
    };

    return () => {
      serialRef.current += 1;
      cancelAnimationFrame(frame);
      node.onplay = null;
      node.ontimeupdate = null;
      node.onerror = null;
      node.pause();
      detachListening();
      node.removeAttribute("src");
      node.load();
      audioRef.current = null;
    };
  }, [src, safeStart, safeEnd]);

  const stop = useCallback(() => {
    serialRef.current += 1;
    audioRef.current?.pause();
    setActive("");
  }, []);

  const start = useCallback(
    (id: string, clip: PassageRange) => {
      const node = audioRef.current;
      if (!node) return;
      const ticket = ++serialRef.current;
      if (node.error) node.load();
      setError(false);

      const begin = Math.max(0, clip.begin);
      const end = Math.max(begin + 0.05, clip.end);
      stopAtRef.current = end;
      setWhole(id === "all");
      node.currentTime = begin;
      node.playbackRate = rateRef.current;
      setAbsTime(begin);
      setActive(id);

      void node.play().catch(() => {
        if (serialRef.current === ticket) {
          setError(true);
          setActive("");
        }
      });
    },
    [],
  );

  const play = useCallback(
    (id: string, clip: PassageRange) => {
      if (active === id) {
        stop();
      } else {
        start(id, clip);
      }
    },
    [active, start, stop],
  );

  const toggleFull = useCallback(() => {
    if (active) {
      stop();
      return;
    }
    const canResume = whole && absTime > safeStart && absTime < safeEnd - 0.15;
    start("all", { begin: canResume ? absTime : safeStart, end: safeEnd });
  }, [active, absTime, safeEnd, safeStart, start, stop, whole]);

  const seekRelative = useCallback(
    (relativeSeconds: number) => {
      const node = audioRef.current;
      if (!node) return;
      const clampedRel = Math.min(Math.max(0, relativeSeconds), passageDuration);
      const targetAbs = safeStart + clampedRel;
      setWhole(true);
      setAbsTime(targetAbs);
      if (active) {
        start("all", { begin: targetAbs, end: safeEnd });
      } else {
        node.currentTime = targetAbs;
      }
    },
    [active, passageDuration, safeEnd, safeStart, start],
  );

  const setPlaybackRate = useCallback((value: number) => {
    if (!PLAYBACK_RATES.some((r) => r === value)) return;
    if (audioRef.current) {
      audioRef.current.playbackRate = value;
    }
    setRate(value);
  }, []);

  const relativeTime = Math.min(Math.max(0, absTime - safeStart), passageDuration);

  const currentSentenceIndex = useMemo(() => {
    if (!active) return undefined;
    const hit = sentences.find((s) => s.start <= absTime && absTime < s.end);
    return hit?.index;
  }, [active, absTime, sentences]);

  const resume = !active && whole && relativeTime > 0.1 && relativeTime < passageDuration - 0.15;

  return {
    active,
    currentSentenceIndex,
    relativeTime,
    passageDuration,
    rate,
    error,
    follow,
    resume,
    play,
    stop,
    toggleFull,
    seekRelative,
    setPlaybackRate,
    setFollow,
  };
}
