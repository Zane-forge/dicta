import { useCallback, useEffect, useRef, useState } from "react";
import { attachListeningTimeTracker } from "../../lib/listeningTime";

/** 在整段真题 MP3 上精准播放单题对应的 [start, end] 音频片段。 */
export function useSegmentPlayer(src: string): {
  activeId: string | null;
  error: boolean;
  playSegment: (clipId: string, startSec: number, endSec: number) => void;
  stop: () => void;
} {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const stopAtRef = useRef<number | null>(null);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [error, setError] = useState(false);

  useEffect(() => {
    const audio = new Audio(src);
    audio.preload = "metadata";
    audioRef.current = audio;
    const detachListening = attachListeningTimeTracker(audio);
    setActiveId(null);
    setError(false);

    const onTimeUpdate = () => {
      const end = stopAtRef.current;
      if (end !== null && audio.currentTime >= end) {
        audio.pause();
        stopAtRef.current = null;
        setActiveId(null);
      }
    };
    const onEnded = () => {
      stopAtRef.current = null;
      setActiveId(null);
    };
    const onError = () => {
      stopAtRef.current = null;
      setActiveId(null);
      setError(true);
    };

    audio.addEventListener("timeupdate", onTimeUpdate);
    audio.addEventListener("ended", onEnded);
    audio.addEventListener("error", onError);

    return () => {
      audio.pause();
      detachListening();
      audio.removeEventListener("timeupdate", onTimeUpdate);
      audio.removeEventListener("ended", onEnded);
      audio.removeEventListener("error", onError);
      audio.src = "";
      audioRef.current = null;
    };
  }, [src]);

  const stop = useCallback(() => {
    const audio = audioRef.current;
    if (audio) audio.pause();
    stopAtRef.current = null;
    setActiveId(null);
  }, []);

  const playSegment = useCallback(
    (clipId: string, startSec: number, endSec: number) => {
      const audio = audioRef.current;
      if (!audio) return;
      if (activeId === clipId && !audio.paused) {
        stop();
        return;
      }
      setError(false);
      stopAtRef.current = endSec;
      const begin = () => {
        audio.currentTime = Math.max(0, startSec);
        setActiveId(clipId);
        void audio.play().catch(() => {
          stopAtRef.current = null;
          setActiveId(null);
        });
      };
      if (audio.readyState >= 1) {
        begin();
      } else {
        const onReady = () => {
          audio.removeEventListener("loadedmetadata", onReady);
          begin();
        };
        audio.addEventListener("loadedmetadata", onReady);
        audio.load();
      }
    },
    [activeId, stop],
  );

  return { activeId, error, playSegment, stop };
}
