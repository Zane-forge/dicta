import { useCallback, useEffect, useRef, useState } from "react";
import { WAVEFORM_BARS } from "../../config";
import { attachListeningTimeTracker } from "../../lib/listeningTime";
import type { MediaClipSpec } from "../../lib/notebook";
import { waveformPeaks } from "../practice/waveform";

interface DecodedAudio {
  channel: Float32Array;
  sampleRate: number;
  duration: number;
}

const decodedCache = new Map<string, Promise<DecodedAudio | null>>();

export function clipWaveKey(clip: Pick<MediaClipSpec, "src" | "startSec" | "endSec">): string {
  const start = clip.startSec !== undefined ? clip.startSec.toFixed(2) : "";
  const end = clip.endSec !== undefined ? clip.endSec.toFixed(2) : "";
  return `${clip.src}@${start}..${end}`;
}

function loadDecoded(src: string): Promise<DecodedAudio | null> {
  const cached = decodedCache.get(src);
  if (cached) return cached;
  const promise = (async () => {
    try {
      const response = await fetch(src);
      if (!response.ok) return null;
      const bytes = await response.arrayBuffer();
      const AudioCtx = window.AudioContext;
      if (!AudioCtx) return null;
      const ctx = new AudioCtx();
      try {
        const buffer = await ctx.decodeAudioData(bytes.slice(0));
        return {
          channel: buffer.getChannelData(0).slice(),
          sampleRate: buffer.sampleRate,
          duration: buffer.duration,
        };
      } finally {
        void ctx.close();
      }
    } catch {
      return null;
    }
  })();
  decodedCache.set(src, promise);
  return promise;
}

function slicePeaks(decoded: DecodedAudio, startSec?: number, endSec?: number): { peaks: number[]; duration: number } {
  const start = Math.max(0, startSec ?? 0);
  const end = endSec !== undefined && endSec > start ? Math.min(decoded.duration, endSec) : decoded.duration;
  const startIndex = Math.min(decoded.channel.length, Math.floor(start * decoded.sampleRate));
  const endIndex = Math.min(decoded.channel.length, Math.max(startIndex + 1, Math.ceil(end * decoded.sampleRate)));
  const slice = decoded.channel.subarray(startIndex, endIndex);
  return {
    peaks: waveformPeaks(slice, WAVEFORM_BARS),
    duration: Math.max(0, end - start),
  };
}

export interface MediaClipState {
  activeId: string | null;
  playing: boolean;
  progress: number;
  peaks: Readonly<Record<string, readonly number[]>>;
  durations: Readonly<Record<string, number>>;
  play: (clipId: string, fromStart?: boolean) => void;
  stop: () => void;
}

/**
 * 统一音频播放与波形提取：同时支持独立精听句 MP3 和长卷真题 MP3 的 [startSec, endSec] 区间。
 * 同一 MP3 按需解码一次并缓存，不同区间独立切片生成波形与时长。
 */
export function useMediaClipPlayer(clips: readonly MediaClipSpec[]): MediaClipState {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const detachListeningRef = useRef<(() => void) | null>(null);
  const activeClipRef = useRef<MediaClipSpec | null>(null);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [playing, setPlaying] = useState(false);
  const [progress, setProgress] = useState(0);
  const [peaks, setPeaks] = useState<Record<string, readonly number[]>>({});
  const [durations, setDurations] = useState<Record<string, number>>({});

  const clipSignature = clips.map((clip) => `${clip.id}:${clipWaveKey(clip)}`).join("|");

  const stop = useCallback(() => {
    const audio = audioRef.current;
    if (audio) audio.pause();
    activeClipRef.current = null;
    setActiveId(null);
    setPlaying(false);
    setProgress(0);
  }, []);

  useEffect(() => {
    return () => {
      const audio = audioRef.current;
      if (audio) {
        audio.pause();
        detachListeningRef.current?.();
        detachListeningRef.current = null;
        audio.src = "";
        audioRef.current = null;
      }
      activeClipRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (activeId && !clips.some((clip) => clip.id === activeId)) {
      stop();
    }
  }, [activeId, clipSignature, clips, stop]);

  useEffect(() => {
    let cancelled = false;
    for (const clip of clips) {
      if (!clip.src) continue;
      const key = clipWaveKey(clip);
      if (clip.startSec !== undefined && clip.endSec !== undefined && clip.endSec > clip.startSec) {
        const span = clip.endSec - clip.startSec;
        setDurations((prev) => (prev[key] !== undefined ? prev : { ...prev, [key]: span }));
      }
      void loadDecoded(clip.src).then((decoded) => {
        if (cancelled) return;
        if (!decoded) {
          setPeaks((prev) => (prev[key] ? prev : { ...prev, [key]: [] }));
          return;
        }
        const computed = slicePeaks(decoded, clip.startSec, clip.endSec);
        setPeaks((prev) => (prev[key] ? prev : { ...prev, [key]: computed.peaks }));
        setDurations((prev) => (prev[key] !== undefined ? prev : { ...prev, [key]: computed.duration }));
      });
    }
    return () => {
      cancelled = true;
    };
  }, [clipSignature, clips]);

  useEffect(() => {
    if (!playing) return;
    let raf = 0;
    let live = true;
    const tick = () => {
      if (!live) return;
      const audio = audioRef.current;
      const clip = activeClipRef.current;
      if (audio && clip) {
        const start = clip.startSec ?? 0;
        const rawEnd = clip.endSec ?? (Number.isFinite(audio.duration) ? audio.duration : 0);
        const span = Math.max(0.05, rawEnd - start);
        if (clip.endSec !== undefined && audio.currentTime >= clip.endSec) {
          audio.pause();
          setPlaying(false);
          setProgress(1);
          return;
        }
        const ratio = Math.min(1, Math.max(0, (audio.currentTime - start) / span));
        setProgress((prev) => (Math.abs(prev - ratio) < 0.004 ? prev : ratio));
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => {
      live = false;
      cancelAnimationFrame(raf);
    };
  }, [playing]);

  const play = useCallback(
    (clipId: string, fromStart = false) => {
      const clip = clips.find((item) => item.id === clipId);
      if (!clip?.src) return;
      if (!audioRef.current) {
        const created = new Audio();
        created.preload = "metadata";
        created.addEventListener("ended", () => {
          setPlaying(false);
          setProgress(1);
        });
        created.addEventListener("error", () => {
          setPlaying(false);
        });
        detachListeningRef.current?.();
        detachListeningRef.current = attachListeningTimeTracker(created);
        audioRef.current = created;
      }
      const audio = audioRef.current;
      const start = Math.max(0, clip.startSec ?? 0);

      if (activeId === clipId && !fromStart) {
        if (!audio.paused) {
          audio.pause();
          setPlaying(false);
          return;
        }
        const atEnd =
          (clip.endSec !== undefined && audio.currentTime >= clip.endSec - 0.05) ||
          (Number.isFinite(audio.duration) && audio.currentTime >= audio.duration - 0.05);
        if (atEnd) {
          audio.currentTime = start;
          setProgress(0);
        }
        setPlaying(true);
        void audio.play().catch(() => setPlaying(false));
        return;
      }

      audio.pause();
      activeClipRef.current = clip;
      setActiveId(clipId);
      setProgress(0);

      const startPlayback = () => {
        if (activeClipRef.current?.id !== clipId) return;
        audio.currentTime = start;
        setPlaying(true);
        void audio.play().catch(() => setPlaying(false));
      };

      const targetUrl = new URL(clip.src, window.location.href).href;
      if (audio.src !== targetUrl) {
        audio.src = clip.src;
        const onReady = () => {
          audio.removeEventListener("loadedmetadata", onReady);
          startPlayback();
        };
        audio.addEventListener("loadedmetadata", onReady);
        audio.load();
      } else if (audio.readyState >= 1) {
        startPlayback();
      } else {
        const onReady = () => {
          audio.removeEventListener("loadedmetadata", onReady);
          startPlayback();
        };
        audio.addEventListener("loadedmetadata", onReady);
        audio.load();
      }
    },
    [activeId, clips],
  );

  return { activeId, playing, progress, peaks, durations, play, stop };
}
