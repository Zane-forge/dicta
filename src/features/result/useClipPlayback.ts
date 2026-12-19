import { useEffect, useRef, useState } from "react";
import { createBrowserAudio } from "../practice/useSentenceAudio";
import { SentencePlayer, type PlaybackPhase } from "../practice/player";

export function useClipPlayback(): {
  phase: PlaybackPhase;
  activeId: string | null;
  play: (id: string, src: string) => void;
  retry: () => void;
  start: () => void;
} {
  const playerRef = useRef<SentencePlayer | null>(null);
  if (playerRef.current === null) playerRef.current = new SentencePlayer(createBrowserAudio);
  const player = playerRef.current;
  const [phase, setPhase] = useState<PlaybackPhase>(player.phase);
  const [activeId, setActiveId] = useState<string | null>(null);

  useEffect(() => player.subscribe(() => setPhase(player.phase)), [player]);
  useEffect(() => () => player.dispose(), [player]);

  return {
    phase,
    activeId,
    play(id, src) {
      setActiveId(id);
      player.load(src);
    },
    retry() {
      player.retry();
    },
    start() {
      player.start();
    },
  };
}
