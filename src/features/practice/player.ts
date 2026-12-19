export type PlaybackPhase = "idle" | "playing" | "paused" | "blocked" | "error";

export interface AudioLike {
  src: string;
  currentTime: number;
  playbackRate: number;
  readonly duration: number;
  play(): Promise<void>;
  pause(): void;
  addEventListener(type: string, listener: () => void): void;
  removeEventListener(type: string, listener: () => void): void;
}

export type CreateAudio = () => AudioLike;

/** 这次加载要不要出声。页面自己决定，播放器只负责遵守。 */
export type CanAutoplay = () => boolean;

function isAutoplayBlocked(error: unknown): boolean {
  return typeof error === "object" && error !== null && "name" in error && error.name === "NotAllowedError";
}

/**
 * 单句音频。token 用来丢掉过期的 play()：切句或重听时 pause 会让上一次 play 以 AbortError 结束，
 * 不能把新的一句标成失败。
 */
export class SentencePlayer {
  phase: PlaybackPhase = "idle";
  private mediaFailed = false;
  private token = 0;
  private rate = 1;
  private src: string | null = null;
  private audio: AudioLike | null = null;
  private readonly listeners = new Set<() => void>();
  private readonly createAudio: CreateAudio;
  private readonly canAutoplay: CanAutoplay;

  constructor(createAudio: CreateAudio, canAutoplay: CanAutoplay = () => true) {
    this.createAudio = createAudio;
    this.canAutoplay = canAutoplay;
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  load(src: string): void {
    this.src = src;
    this.mediaFailed = false;
    this.stop();
    this.phase = "idle";
    const token = this.token;
    const audio = this.createAudio();
    this.audio = audio;
    audio.addEventListener("ended", this.onEnded);
    audio.addEventListener("error", this.onError);
    audio.src = src;
    audio.playbackRate = this.rate;
    this.publish();
    if (this.canAutoplay()) {
      void this.playCurrent(token);
      return;
    }
    // 窗口没被点过或不在前台时停在「开始」，避免编辑器恢复练习页就出声。
    this.setPhase("blocked");
  }

  get playbackRate(): number {
    return this.rate;
  }

  get currentTime(): number {
    return this.audio?.currentTime ?? 0;
  }

  get duration(): number {
    const value = this.audio?.duration ?? 0;
    return Number.isFinite(value) ? value : 0;
  }

  /** 0–1。没有时长时当作还没开始。 */
  get progress(): number {
    const duration = this.duration;
    if (duration <= 0) return 0;
    return Math.min(1, Math.max(0, this.currentTime / duration));
  }

  setPlaybackRate(rate: number): void {
    this.rate = rate;
    if (this.audio) this.audio.playbackRate = rate;
    this.publish();
  }

  cycleRate(rates: readonly number[]): void {
    if (rates.length === 0) return;
    const index = rates.indexOf(this.rate);
    const next = rates[(index + 1) % rates.length] ?? rates[0];
    if (next === undefined) return;
    this.setPlaybackRate(next);
  }

  /** 停在当前位置。进行中的 play() 过期后不能再把状态改回播放。 */
  pause(): void {
    if (this.phase !== "playing" || !this.audio) return;
    this.token += 1;
    this.audio.pause();
    this.setPhase("paused");
  }

  resume(): void {
    if (this.phase !== "paused" || !this.audio) return;
    this.token += 1;
    void this.playCurrent(this.token);
  }

  /** 播放中暂停，暂停后续播；播完或还没播则从头开始。 */
  toggle(): void {
    if (this.phase === "playing") {
      this.pause();
      return;
    }
    if (this.phase === "paused") {
      this.resume();
      return;
    }
    if (this.phase === "blocked") {
      this.start();
      return;
    }
    if (this.phase === "error") return;
    this.replay();
  }

  replay(): void {
    const audio = this.audio;
    if (!audio) return;
    this.token += 1;
    audio.pause();
    audio.currentTime = 0;
    void this.playCurrent(this.token);
  }

  retry(): void {
    if (this.src === null) return;
    this.load(this.src);
  }

  start(): void {
    if (!this.audio) return;
    this.token += 1;
    void this.playCurrent(this.token);
  }

  /** 停在当前句，不卸掉音频：弹窗盖住练习页时用，关掉后还能重听。 */
  halt(): void {
    this.token += 1;
    this.audio?.pause();
    this.setPhase("idle");
  }

  dispose(): void {
    this.stop();
  }

  private stop(): void {
    this.token += 1;
    const audio = this.audio;
    this.audio = null;
    if (!audio) return;
    audio.removeEventListener("ended", this.onEnded);
    audio.removeEventListener("error", this.onError);
    audio.pause();
  }

  private onEnded = (): void => {
    this.setPhase("idle");
  };

  private onError = (): void => {
    this.mediaFailed = true;
    this.setPhase("error");
  };

  private async playCurrent(token: number): Promise<void> {
    const audio = this.audio;
    if (!audio || token !== this.token) return;
    audio.playbackRate = this.rate;
    try {
      await audio.play();
      if (token !== this.token) return;
      this.setPhase("playing");
    } catch (error) {
      if (token !== this.token) return;
      // 文件已经加载失败时，自动播放被拦截不能把失败提示盖掉。
      if (this.mediaFailed) {
        this.setPhase("error");
        return;
      }
      this.setPhase(isAutoplayBlocked(error) ? "blocked" : "error");
    }
  }

  private setPhase(phase: PlaybackPhase): void {
    if (this.phase === phase) return;
    this.phase = phase;
    this.publish();
  }

  private publish(): void {
    for (const listener of this.listeners) listener();
  }
}
