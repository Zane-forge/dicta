import { useEffect, useRef, useState } from "react";
import { PLAYBACK_RATES } from "../../config";
import { attachListeningTimeTracker } from "../../lib/listeningTime";
import { lesson, type Passage } from "./model";

export type Player = ReturnType<typeof useReviewPlayer>;
const full = { begin: 0, end: lesson.sentences.at(-1)!.end };

export function useReviewPlayer(src: string) {
  const audio = useRef<HTMLAudioElement | null>(null);
  const [range, setRange] = useState(full);
  const stopAt = useRef(full.end);
  const [whole, setWhole] = useState(true);
  const [active, setActive] = useState("");
  const [time, setTime] = useState(0);
  const [rate, setRate] = useState<number>(1);
  const [error, setError] = useState(false);
  const [follow, setFollow] = useState(true);
  const serial = useRef(0);

  useEffect(() => {
    const node = new Audio(src);
    audio.current = node;
    node.preload = "metadata";
    const detachListening = attachListeningTimeTracker(node);
    let frame = 0;
    let last = -1;
    function tick() {
      const now = node.currentTime;
      if (now >= stopAt.current) {
        node.pause();
        setTime(stopAt.current > full.end ? 0 : stopAt.current);
        if (stopAt.current > full.end) setRange(full);
        setActive("");
        return;
      }
      if (Math.abs(now - last) > 0.08) {
        setTime(now);
        last = now;
      }
      if (!node.paused) frame = requestAnimationFrame(tick);
    }
    node.onplay = () => { cancelAnimationFrame(frame); tick(); };
    node.ontimeupdate = () => { if (!node.paused && node.currentTime >= stopAt.current) tick(); };
    node.onerror = () => { setActive(""); setError(true); };
    return () => {
      serial.current++;
      cancelAnimationFrame(frame);
      node.onplay = node.ontimeupdate = node.onerror = null;
      node.pause();
      detachListening();
      node.removeAttribute("src");
      node.load();
      audio.current = null;
    };
  }, [src]);

  function stop() {
    serial.current++;
    audio.current?.pause();
    if (stopAt.current > full.end) { setRange(full); setTime(0); }
    setActive("");
  }

  function start(id: string, clip: Passage) {
    const node = audio.current;
    if (!node) return;
    const ticket = ++serial.current;
    if (node.error) node.load();
    setError(false);
    setRange(clip);
    stopAt.current = clip.end;
    setWhole(id === "all");
    node.currentTime = clip.begin;
    node.playbackRate = rate;
    setTime(clip.begin);
    setActive(id);
    void node.play().catch(() => {
      if (serial.current === ticket) { setError(true); setActive(""); }
    });
  }

  function play(id: string, clip: Passage) {
    if (active === id) stop();
    else start(id, clip);
  }

  function toggleFull() {
    if (active) return stop();
    start("all", { ...full, begin: whole && time < full.end ? time : 0 });
  }

  function seek(value: number) {
    if (!audio.current) return;
    if (range.begin >= full.end) {
      audio.current.currentTime = range.begin + value;
      setTime(range.begin + value);
      return;
    }
    if (active) start("all", { begin: value, end: full.end });
    else audio.current.currentTime = value;
    setWhole(true);
    setTime(value);
  }

  function speed(value: number) {
    if (!audio.current || !PLAYBACK_RATES.some(r => r === value)) return;
    audio.current.playbackRate = value;
    setRate(value);
  }

  const prompt = range.begin >= full.end;
  const current = active ? lesson.sentences.find(s => s.start <= time && s.end > time)?.index : undefined;
  return { active, current, time: prompt ? time - range.begin : time,
    duration: prompt ? range.end - range.begin : full.end, play, stop, toggleFull, seek, rate, speed, error,
    follow, setFollow, resume: !active && time > 0 && time < full.end && whole };
}
