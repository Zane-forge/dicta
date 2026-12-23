import { addListeningSeconds } from "./store";

const FLUSH_THRESHOLD_SEC = 5;
const MAX_TICK_DELTA_SEC = 10;

export interface ListeningTrackerOptions {
  /** 测试注入用：当前毫秒时间戳 */
  now?: () => number;
  /** 测试注入用：提交累计秒数回调 */
  onCommit?: (wholeSeconds: number) => void;
}

/**
 * 监听 HTMLAudioElement 的真实播放时长：
 * - 仅在音频实际播放推进时按墙钟秒数累计（暂停、拖动进度条、休眠唤醒不虚增）
 * - 攒够 5 秒或在暂停/播完/销毁时自动落盘，小数部分保留继续累计
 */
export function attachListeningTimeTracker(
  audio: HTMLAudioElement,
  options: ListeningTrackerOptions = {},
): () => void {
  const now = options.now ?? (() => Date.now());
  const commit = options.onCommit ?? ((sec: number) => addListeningSeconds(sec));

  let active = false;
  let lastTickMs: number | null = null;
  let pendingSec = 0;

  const flush = (force: boolean) => {
    const whole = Math.floor(pendingSec);
    if (whole <= 0) return;
    if (!force && whole < FLUSH_THRESHOLD_SEC) return;
    pendingSec -= whole;
    commit(whole);
  };

  const accumulate = () => {
    if (!active || lastTickMs === null) return;
    const currentMs = now();
    const deltaSec = (currentMs - lastTickMs) / 1000;
    lastTickMs = currentMs;
    if (deltaSec > 0 && deltaSec <= MAX_TICK_DELTA_SEC) {
      pendingSec += deltaSec;
      flush(false);
    }
  };

  const startTracking = () => {
    if (audio.paused || audio.ended) return;
    active = true;
    lastTickMs = now();
  };

  const stopTracking = () => {
    accumulate();
    active = false;
    lastTickMs = null;
    flush(true);
  };

  const handleSeeking = () => {
    accumulate();
    lastTickMs = active ? now() : null;
  };

  const handleTimeUpdate = () => {
    if (audio.paused || audio.ended) return;
    if (!active) {
      startTracking();
      return;
    }
    accumulate();
  };

  const handleVisibilityChange = () => {
    if (typeof document !== "undefined" && document.hidden) {
      accumulate();
      flush(true);
    } else if (active) {
      lastTickMs = now();
    }
  };

  audio.addEventListener("play", startTracking);
  audio.addEventListener("playing", startTracking);
  audio.addEventListener("timeupdate", handleTimeUpdate);
  audio.addEventListener("pause", stopTracking);
  audio.addEventListener("ended", stopTracking);
  audio.addEventListener("emptied", stopTracking);
  audio.addEventListener("seeking", handleSeeking);
  audio.addEventListener("seeked", handleSeeking);

  if (typeof document !== "undefined") {
    document.addEventListener("visibilitychange", handleVisibilityChange);
  }

  return () => {
    stopTracking();
    audio.removeEventListener("play", startTracking);
    audio.removeEventListener("playing", startTracking);
    audio.removeEventListener("timeupdate", handleTimeUpdate);
    audio.removeEventListener("pause", stopTracking);
    audio.removeEventListener("ended", stopTracking);
    audio.removeEventListener("emptied", stopTracking);
    audio.removeEventListener("seeking", handleSeeking);
    audio.removeEventListener("seeked", handleSeeking);
    if (typeof document !== "undefined") {
      document.removeEventListener("visibilitychange", handleVisibilityChange);
    }
  };
}
