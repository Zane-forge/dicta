import { useCallback, useEffect, useRef, useState } from "react";

const PREFERRED_MIMES = [
  "audio/webm;codecs=opus",
  "audio/webm",
  "audio/mp4",
  "audio/ogg;codecs=opus",
  "audio/ogg",
] as const;

const MAX_RECORD_SECONDS = 30;

export interface RecordingClip {
  blob: Blob;
  url: string;
  durationSec: number;
  resetKey: string;
}

export interface RecorderControls {
  supported: boolean;
  recording: boolean;
  elapsedSec: number;
  clip: RecordingClip | null;
  playingSelf: boolean;
  error: string | null;
  start: () => Promise<void>;
  stop: () => void;
  clear: () => void;
  playSelf: () => void;
  stopSelf: () => void;
}

function pickSupportedMime(): string {
  if (typeof MediaRecorder === "undefined" || typeof MediaRecorder.isTypeSupported !== "function") {
    return "";
  }
  for (const mime of PREFERRED_MIMES) {
    if (MediaRecorder.isTypeSupported(mime)) return mime;
  }
  return "";
}

function describeMicError(err: unknown): string {
  if (err instanceof DOMException) {
    if (err.name === "NotAllowedError" || err.name === "PermissionDeniedError") {
      return "未获得麦克风权限，请在浏览器地址栏允许访问麦克风后重试";
    }
    if (err.name === "NotFoundError" || err.name === "DevicesNotFoundError") {
      return "未检测到可用的麦克风设备";
    }
    if (err.name === "NotReadableError") {
      return "麦克风正被其他应用占用，请关闭后重试";
    }
  }
  if (typeof window !== "undefined" && !window.isSecureContext) {
    return "当前页面未启用 HTTPS，浏览器禁止调用麦克风";
  }
  return "无法启动录音，请检查麦克风权限后重试";
}

export function useRecorder(
  resetKey: string,
  onRecorded?: (clip: RecordingClip) => void,
): RecorderControls {
  const supported =
    typeof window !== "undefined" &&
    typeof navigator !== "undefined" &&
    Boolean(navigator.mediaDevices?.getUserMedia) &&
    typeof MediaRecorder !== "undefined";

  const [recording, setRecording] = useState(false);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [clip, setClip] = useState<RecordingClip | null>(null);
  const [playingSelf, setPlayingSelf] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const startedAtRef = useRef<number>(0);
  const timerRef = useRef<number | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const clipUrlRef = useRef<string | null>(null);
  const sessionIdRef = useRef(0);
  const unmountedRef = useRef(false);
  const resetKeyRef = useRef(resetKey);
  resetKeyRef.current = resetKey;
  const onRecordedRef = useRef(onRecorded);
  onRecordedRef.current = onRecorded;

  const stopTimer = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const releaseStream = useCallback(() => {
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
  }, []);

  const stopSelf = useCallback(() => {
    const el = audioRef.current;
    if (el) {
      el.pause();
      el.currentTime = 0;
    }
    setPlayingSelf(false);
  }, []);

  const revokeClip = useCallback(() => {
    if (clipUrlRef.current) {
      URL.revokeObjectURL(clipUrlRef.current);
      clipUrlRef.current = null;
    }
  }, []);

  const stop = useCallback(() => {
    stopTimer();
    const rec = recorderRef.current;
    if (rec && rec.state !== "inactive") {
      try {
        rec.stop();
      } catch {
        releaseStream();
        setRecording(false);
      }
    } else {
      releaseStream();
      setRecording(false);
    }
  }, [releaseStream, stopTimer]);

  const clear = useCallback(() => {
    sessionIdRef.current += 1;
    stop();
    stopSelf();
    revokeClip();
    setClip(null);
    setElapsedSec(0);
    setError(null);
  }, [revokeClip, stop, stopSelf]);

  useEffect(() => {
    clear();
  }, [resetKey, clear]);

  useEffect(() => {
    unmountedRef.current = false;
    return () => {
      unmountedRef.current = true;
      sessionIdRef.current += 1;
      stopTimer();
      const rec = recorderRef.current;
      if (rec && rec.state !== "inactive") {
        try {
          rec.stop();
        } catch {
          // ignore
        }
      }
      releaseStream();
      if (audioRef.current) {
        audioRef.current.pause();
        audioRef.current = null;
      }
      revokeClip();
    };
  }, [releaseStream, revokeClip, stopTimer]);

  const start = useCallback(async () => {
    if (typeof window !== "undefined" && !window.isSecureContext) {
      setError("当前网址未启用 HTTPS，浏览器已禁止调用麦克风（本地 localhost 或开启 HTTPS 后即可正常跟读）");
      return;
    }
    if (!supported) {
      setError("当前浏览器不支持录音功能，请更换新版 Chrome、Edge 或 Safari");
      return;
    }
    const mySessionId = ++sessionIdRef.current;
    const myResetKey = resetKeyRef.current;
    stopSelf();
    setError(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (unmountedRef.current || sessionIdRef.current !== mySessionId) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      streamRef.current = stream;
      const mimeType = pickSupportedMime();
      const recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
      recorderRef.current = recorder;
      chunksRef.current = [];
      startedAtRef.current = Date.now();

      recorder.ondataavailable = (event) => {
        if (sessionIdRef.current !== mySessionId) return;
        if (event.data && event.data.size > 0) {
          chunksRef.current.push(event.data);
        }
      };

      recorder.onstop = () => {
        stopTimer();
        releaseStream();
        if (unmountedRef.current || sessionIdRef.current !== mySessionId) {
          chunksRef.current = [];
          setRecording(false);
          return;
        }
        setRecording(false);
        const durationSec = Math.max(0.2, (Date.now() - startedAtRef.current) / 1000);
        const type = recorder.mimeType || mimeType || "audio/webm";
        const blob = new Blob(chunksRef.current, { type });
        chunksRef.current = [];
        if (blob.size === 0) {
          setError("录音太短，请按住或点击重新读一遍");
          return;
        }
        revokeClip();
        const url = URL.createObjectURL(blob);
        clipUrlRef.current = url;
        const nextClip: RecordingClip = { blob, url, durationSec, resetKey: myResetKey };
        setClip(nextClip);
        setElapsedSec(durationSec);
        onRecordedRef.current?.(nextClip);
      };

      recorder.onerror = () => {
        stopTimer();
        releaseStream();
        if (unmountedRef.current || sessionIdRef.current !== mySessionId) {
          chunksRef.current = [];
          return;
        }
        setRecording(false);
        setError("录音过程中出现异常，请重试");
      };

      recorder.start();
      setRecording(true);
      setElapsedSec(0);
      timerRef.current = window.setInterval(() => {
        if (sessionIdRef.current !== mySessionId) {
          stopTimer();
          return;
        }
        const sec = (Date.now() - startedAtRef.current) / 1000;
        setElapsedSec(sec);
        if (sec >= MAX_RECORD_SECONDS) {
          stop();
        }
      }, 150);
    } catch (err) {
      if (unmountedRef.current || sessionIdRef.current !== mySessionId) return;
      releaseStream();
      setRecording(false);
      setError(describeMicError(err));
    }
  }, [releaseStream, revokeClip, stop, stopSelf, stopTimer, supported]);

  const playSelf = useCallback(() => {
    if (!clip) return;
    stopSelf();
    const audio = new Audio(clip.url);
    audioRef.current = audio;
    audio.onended = () => setPlayingSelf(false);
    audio.onerror = () => setPlayingSelf(false);
    setPlayingSelf(true);
    void audio.play().catch(() => {
      setPlayingSelf(false);
      setError("无法回放刚录制的声音，请重试");
    });
  }, [clip, stopSelf]);

  return {
    supported,
    recording,
    elapsedSec,
    clip,
    playingSelf,
    error,
    start,
    stop,
    clear,
    playSelf,
    stopSelf,
  };
}
