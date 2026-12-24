import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { randomUUID } from "node:crypto";
import { createInterface } from "node:readline";
import { resolve } from "node:path";
import type { DialogueSentence, VoiceCast } from "./types.ts";

export const VOICE_POOLS = {
  "en-gb": { female: ["bf_emma", "bf_isabella"], male: ["bm_george", "bm_lewis"] },
  "en-us": { female: ["af_heart", "af_bella"], male: ["am_michael", "am_fenrir"] },
} as const;

export function pickVoiceCast(previous?: VoiceCast, random: () => number = Math.random): VoiceCast {
  const langs = Object.keys(VOICE_POOLS) as (keyof typeof VOICE_POOLS)[];
  const pick = <T,>(arr: readonly T[]) => arr[Math.floor(random() * arr.length) % arr.length]!;
  for (let attempt = 0; attempt < 16; attempt++) {
    const lang = pick(langs);
    const female = pick(VOICE_POOLS[lang].female);
    const male = pick(VOICE_POOLS[lang].male);
    const flip = random() < 0.5;
    const cast: VoiceCast = { lang, A: flip ? female : male, B: flip ? male : female };
    if (!previous || cast.A !== previous.A) {
      return cast;
    }
  }
  const altLang = previous?.lang === "en-gb" ? "en-us" : "en-gb";
  const flipFallback = previous ? /^[ab]f_/i.test(previous.A) : false;
  return flipFallback
    ? { lang: altLang, A: VOICE_POOLS[altLang].male[0], B: VOICE_POOLS[altLang].female[0] }
    : { lang: altLang, A: VOICE_POOLS[altLang].female[0], B: VOICE_POOLS[altLang].male[0] };
}

export interface TtsSynthesizeRequest {
  outDir: string;
  partNo: number;
  voice: VoiceCast;
  sentences: readonly DialogueSentence[];
  lane?: "fast_cloud" | "bg_local";
  speed?: number;
  minDurationSec?: number;
  maxDurationSec?: number;
  targetMinSec?: number;
  targetMaxSec?: number;
}

export interface TtsSentenceTiming {
  index: number;
  audio: string;
  start: number;
  end: number;
}

export interface TtsSynthesizeResult {
  provider: string;
  audio: string;
  sha256: string;
  bytes: number;
  durationSec: number;
  initialDurationSec: number;
  speed: number;
  tempo: number;
  inferenceMs: number;
  encodeMs: number;
  totalMs: number;
  sentences: TtsSentenceTiming[];
}

export interface TtsProvider {
  readonly name: string;
  synthesize(req: TtsSynthesizeRequest): Promise<TtsSynthesizeResult>;
  close(): Promise<void>;
}

export interface KokoroProviderOptions {
  pythonPath: string;
  modelDir: string;
  scriptPath?: string;
  threads?: number;
  startupTimeoutMs?: number;
  requestTimeoutMs?: number;
}

interface PendingCall {
  resolve: (value: Record<string, unknown>) => void;
  reject: (err: Error) => void;
  timer: NodeJS.Timeout;
}

export class KokoroLocalTtsProvider implements TtsProvider {
  readonly name = "kokoro_local";
  private readonly opts: Required<KokoroProviderOptions>;
  private proc: ChildProcessWithoutNullStreams | null = null;
  private readyPromise: Promise<void> | null = null;
  private pending = new Map<string, PendingCall>();
  private queue: Promise<void> = Promise.resolve();
  private closed = false;
  private stderrTail: string[] = [];

  constructor(opts: KokoroProviderOptions) {
    this.opts = {
      pythonPath: opts.pythonPath,
      modelDir: opts.modelDir,
      scriptPath: opts.scriptPath ?? resolve("server/dialogue/kokoro_worker.py"),
      threads: opts.threads ?? 2,
      startupTimeoutMs: opts.startupTimeoutMs ?? 45_000,
      requestTimeoutMs: opts.requestTimeoutMs ?? 300_000,
    };
  }

  private async ensureStarted(): Promise<void> {
    if (this.closed) throw new Error("Kokoro TTS provider is closed");
    if (this.proc && !this.proc.killed && this.proc.exitCode === null && this.readyPromise) {
      return this.readyPromise;
    }
    this.stderrTail = [];
    const child = spawn(this.opts.pythonPath, ["-u", this.opts.scriptPath], {
      stdio: ["pipe", "pipe", "pipe"],
      env: {
        ...process.env,
        KOKORO_MODEL_DIR: resolve(this.opts.modelDir),
        KOKORO_THREADS: String(this.opts.threads),
        OMP_NUM_THREADS: String(this.opts.threads),
        OPENBLAS_NUM_THREADS: String(this.opts.threads),
      },
    });
    this.proc = child;

    const failAll = (reason: string) => {
      for (const [id, entry] of this.pending) {
        clearTimeout(entry.timer);
        entry.reject(new Error(reason));
        this.pending.delete(id);
      }
    };

    child.stderr.setEncoding("utf8");
    child.stderr.on("data", (chunk: string) => {
      for (const line of chunk.split(/\r?\n/)) {
        if (line.trim()) {
          this.stderrTail.push(line.trim());
          if (this.stderrTail.length > 20) this.stderrTail.shift();
        }
      }
    });

    const rl = createInterface({ input: child.stdout, crlfDelay: Infinity });
    this.readyPromise = new Promise<void>((resolveReady, rejectReady) => {
      let settled = false;
      const startupTimer = setTimeout(() => {
        if (!settled) {
          settled = true;
          child.kill("SIGKILL");
          rejectReady(new Error(`Kokoro worker startup timed out after ${this.opts.startupTimeoutMs}ms`));
        }
      }, this.opts.startupTimeoutMs);

      rl.on("line", (line) => {
        let msg: Record<string, unknown>;
        try {
          msg = JSON.parse(line);
        } catch {
          return;
        }
        if (msg.event === "ready") {
          if (!settled) {
            settled = true;
            clearTimeout(startupTimer);
            resolveReady();
          }
          return;
        }
        const id = typeof msg.id === "string" ? msg.id : "";
        const entry = this.pending.get(id);
        if (!entry) return;
        clearTimeout(entry.timer);
        this.pending.delete(id);
        entry.resolve(msg);
      });

      child.once("error", (err) => {
        if (!settled) {
          settled = true;
          clearTimeout(startupTimer);
          rejectReady(err);
        }
        if (this.proc === child) {
          this.proc = null;
          this.readyPromise = null;
        }
        failAll(`Kokoro worker error: ${err.message}`);
      });

      child.once("exit", (code, signal) => {
        const detail = this.stderrTail.slice(-3).join(" | ");
        const msg = `Kokoro worker exited (code=${code}, signal=${signal})${detail ? `: ${detail}` : ""}`;
        if (!settled) {
          settled = true;
          clearTimeout(startupTimer);
          rejectReady(new Error(msg));
        }
        if (this.proc === child) {
          this.proc = null;
          this.readyPromise = null;
        }
        failAll(msg);
      });
    });

    return this.readyPromise;
  }

  private async sendOnce(payload: Record<string, unknown>): Promise<Record<string, unknown>> {
    await this.ensureStarted();
    const child = this.proc;
    if (!child || child.exitCode !== null || child.killed) {
      throw new Error("Kokoro worker process is not running");
    }
    const id = randomUUID();
    return new Promise<Record<string, unknown>>((resolveCall, rejectCall) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        child.kill("SIGKILL");
        rejectCall(new Error(`Kokoro synthesis timed out after ${this.opts.requestTimeoutMs}ms`));
      }, this.opts.requestTimeoutMs);
      this.pending.set(id, { resolve: resolveCall, reject: rejectCall, timer });
      child.stdin.write(JSON.stringify({ ...payload, id }) + "\n", (err) => {
        if (err) {
          clearTimeout(timer);
          this.pending.delete(id);
          rejectCall(err);
        }
      });
    });
  }

  private killCurrent(): void {
    const child = this.proc;
    this.proc = null;
    this.readyPromise = null;
    if (child && child.exitCode === null && !child.killed) {
      child.kill("SIGKILL");
    }
  }

  synthesize(req: TtsSynthesizeRequest): Promise<TtsSynthesizeResult> {
    // Enforce concurrency = 1 for CPU-bound Kokoro synthesis.
    const run = async (): Promise<TtsSynthesizeResult> => {
      const payload = {
        outDir: resolve(req.outDir),
        partNo: req.partNo,
        voice: req.voice,
        speed: req.speed ?? 0.85,
        minDurationSec: req.minDurationSec ?? 40,
        maxDurationSec: req.maxDurationSec ?? 60,
        targetMinSec: req.targetMinSec ?? 45,
        targetMaxSec: req.targetMaxSec ?? 55,
        sentences: req.sentences.map((s) => ({
          index: s.index,
          speaker: s.speaker,
          turn: s.turn,
          text: s.text,
        })),
      };

      let lastErr: Error | null = null;
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          const msg = await this.sendOnce(payload);
          if (!msg.ok) {
            throw new Error(String(msg.error || "Kokoro synthesis failed"));
          }
          return {
            provider: this.name,
            audio: String(msg.audio),
            sha256: String(msg.sha256),
            bytes: Number(msg.bytes),
            durationSec: Number(msg.durationSec),
            initialDurationSec: Number(msg.initialDurationSec),
            speed: Number(msg.speed),
            tempo: Number(msg.tempo),
            inferenceMs: Number(msg.inferenceMs),
            encodeMs: Number(msg.encodeMs),
            totalMs: Number(msg.totalMs),
            sentences: msg.sentences as TtsSentenceTiming[],
          };
        } catch (err) {
          lastErr = err instanceof Error ? err : new Error(String(err));
          // Restart worker process once on crash/timeout/IPC error, not on pure validation errors if worker is healthy.
          if (attempt === 0 && (!this.proc || this.proc.exitCode !== null || /exited|timed out|EPIPE|not running/i.test(lastErr.message))) {
            this.killCurrent();
            continue;
          }
          throw lastErr;
        }
      }
      throw lastErr ?? new Error("Kokoro synthesis failed");
    };

    const next = this.queue.then(run, run);
    this.queue = next.then(() => undefined, () => undefined);
    return next;
  }

  async close(): Promise<void> {
    this.closed = true;
    const child = this.proc;
    this.proc = null;
    this.readyPromise = null;
    if (!child || child.exitCode !== null || child.killed) return;
    await new Promise<void>((resolveClose) => {
      const killer = setTimeout(() => {
        if (child.exitCode === null) child.kill("SIGKILL");
        resolveClose();
      }, 2000);
      child.once("exit", () => {
        clearTimeout(killer);
        resolveClose();
      });
      try {
        child.stdin.write(JSON.stringify({ id: "shutdown", cmd: "shutdown" }) + "\n");
        child.stdin.end();
      } catch {
        child.kill("SIGKILL");
      }
    });
  }
}
