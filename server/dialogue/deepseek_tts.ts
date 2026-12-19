import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, statSync, unlinkSync } from "node:fs";
import { join, resolve } from "node:path";
import type { TtsProvider, TtsSentenceTiming, TtsSynthesizeRequest, TtsSynthesizeResult } from "./tts.ts";
import type { VoiceCast } from "./types.ts";

const RATE = 24000;
const PCM_ARGS = ["-f", "f32le", "-ar", String(RATE), "-ac", "1"];

export interface DeepSeekTtsOptions {
  apiKey: string;
  endpoint?: string;
  femaleVoice?: string;
  maleVoice?: string;
  concurrency?: number;
  fetchImpl?: typeof fetch;
  ffmpegPath?: string;
  maxRetries?: number;
}

function resolveDeepSeekVoice(kokoroVoiceId: string, femaleVoice: string, maleVoice: string): string {
  if (/^[ab]m_/i.test(kokoroVoiceId) || kokoroVoiceId === maleVoice) return maleVoice;
  return femaleVoice;
}

function runFfmpeg(ffmpegPath: string, args: string[], input?: Buffer): Promise<Buffer> {
  return new Promise((resolveBuf, reject) => {
    const child = execFile(
      ffmpegPath,
      args,
      { encoding: "buffer", maxBuffer: 64 * 1024 * 1024, timeout: 60_000 },
      (err, stdout, stderr) => {
        if (err) {
          const detail = stderr ? Buffer.from(stderr).toString("utf8").trim().slice(0, 240) : err.message;
          reject(new Error(`ffmpeg failed: ${detail}`));
          return;
        }
        resolveBuf(Buffer.from(stdout));
      },
    );
    if (input && child.stdin) {
      child.stdin.end(input);
    }
  });
}

function peakAbs(samples: Float32Array): number {
  let max = 0;
  for (let i = 0; i < samples.length; i++) {
    const v = Math.abs(samples[i]!);
    if (!Number.isFinite(v)) return Number.NaN;
    if (v > max) max = v;
  }
  return max;
}

function bufferToFloat32(buf: Buffer): Float32Array {
  const count = Math.floor(buf.byteLength / 4);
  const out = new Float32Array(count);
  for (let i = 0; i < count; i++) out[i] = buf.readFloatLE(i * 4);
  return out;
}

function float32ToBuffer(samples: Float32Array): Buffer {
  const buf = Buffer.allocUnsafe(samples.length * 4);
  for (let i = 0; i < samples.length; i++) buf.writeFloatLE(samples[i]!, i * 4);
  return buf;
}

async function decodeWavToPcm(ffmpegPath: string, wavBytes: Buffer): Promise<Float32Array> {
  const pcmBuf = await runFfmpeg(ffmpegPath, ["-v", "error", "-nostdin", "-i", "pipe:0", ...PCM_ARGS, "pipe:1"], wavBytes);
  return bufferToFloat32(pcmBuf);
}

async function encodeAndVerifyMp3(ffmpegPath: string, samples: Float32Array, outPath: string): Promise<Float32Array> {
  const tmpPath = outPath.replace(/\.mp3$/i, ".partial.mp3");
  try {
    await runFfmpeg(
      ffmpegPath,
      ["-v", "error", "-nostdin", "-y", ...PCM_ARGS, "-i", "pipe:0", "-c:a", "libmp3lame", "-b:a", "64k", tmpPath],
      float32ToBuffer(samples),
    );
    const decodedBuf = await runFfmpeg(ffmpegPath, ["-v", "error", "-nostdin", "-i", tmpPath, ...PCM_ARGS, "pipe:1"]);
    const pcm = bufferToFloat32(decodedBuf);
    const pk = peakAbs(pcm);
    if (!pcm.length || !Number.isFinite(pk) || pk < 0.005 || Math.abs(pcm.length - samples.length) > RATE * 0.06) {
      throw new Error(`MP3 decode verification failed for ${outPath}`);
    }
    renameSync(tmpPath, outPath);
    return pcm;
  } finally {
    try {
      unlinkSync(tmpPath);
    } catch {
      /* already renamed or not created */
    }
  }
}

function concatFloat32(chunks: readonly Float32Array[]): Float32Array {
  const total = chunks.reduce((sum, c) => sum + c.length, 0);
  const out = new Float32Array(total);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.length;
  }
  return out;
}

async function mapWithConcurrency<T, R>(items: readonly T[], limit: number, fn: (item: T, idx: number) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length);
  let cursor = 0;
  async function worker() {
    while (cursor < items.length) {
      const idx = cursor++;
      out[idx] = await fn(items[idx]!, idx);
    }
  }
  await Promise.all(Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, () => worker()));
  return out;
}

export function deepSeekVoicePair(voice: VoiceCast, femaleVoice = "stella", maleVoice = "tide"): { A: string; B: string } {
  return {
    A: resolveDeepSeekVoice(voice.A, femaleVoice, maleVoice),
    B: resolveDeepSeekVoice(voice.B, femaleVoice, maleVoice),
  };
}

export class DeepSeekTtsProvider implements TtsProvider {
  readonly name = "deepseek_tts";
  private readonly apiKey: string;
  private readonly endpoint: string;
  private readonly femaleVoice: string;
  private readonly maleVoice: string;
  private readonly concurrency: number;
  private readonly fetchImpl: typeof fetch;
  private readonly ffmpegPath: string;
  private readonly maxRetries: number;

  constructor(opts: DeepSeekTtsOptions) {
    this.apiKey = opts.apiKey;
    this.endpoint = opts.endpoint ?? "https://api.deepseek.com/v1/tools/tts";
    this.femaleVoice = opts.femaleVoice ?? "stella";
    this.maleVoice = opts.maleVoice ?? "tide";
    this.concurrency = Math.max(1, opts.concurrency ?? 3);
    this.fetchImpl = opts.fetchImpl ?? fetch;
    this.ffmpegPath = opts.ffmpegPath ?? "ffmpeg";
    this.maxRetries = Math.max(0, opts.maxRetries ?? 2);
  }

  private async fetchSentenceWav(text: string, voiceId: string): Promise<Buffer> {
    let lastErr: Error | null = null;
    for (let attempt = 0; attempt <= this.maxRetries; attempt++) {
      try {
        const res = await this.fetchImpl(this.endpoint, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${this.apiKey}`,
          },
          signal: AbortSignal.timeout(45_000),
          body: JSON.stringify({ text, voice_id: voiceId, format: "wav" }),
        });
        if (!res.ok) {
          const errText = await res.text().catch(() => "");
          const err = new Error(`DeepSeek TTS HTTP ${res.status}: ${errText.slice(0, 240)}`);
          if ((res.status === 429 || res.status >= 500) && attempt < this.maxRetries) {
            lastErr = err;
            await new Promise((r) => setTimeout(r, 400 * (attempt + 1)));
            continue;
          }
          throw err;
        }
        const buf = Buffer.from(await res.arrayBuffer());
        if (buf.byteLength < 64) throw new Error("DeepSeek TTS returned empty or truncated audio");
        return buf;
      } catch (err) {
        lastErr = err instanceof Error ? err : new Error(String(err));
        if (attempt < this.maxRetries && !/HTTP 40[01234]/.test(lastErr.message)) {
          await new Promise((r) => setTimeout(r, 400 * (attempt + 1)));
          continue;
        }
        throw lastErr;
      }
    }
    throw lastErr ?? new Error("DeepSeek TTS failed");
  }

  async synthesize(req: TtsSynthesizeRequest): Promise<TtsSynthesizeResult> {
    const t0 = performance.now();
    const outDir = resolve(req.outDir);
    const clipDir = join(outDir, "clips");
    mkdirSync(clipDir, { recursive: true });

    const voices = deepSeekVoicePair(req.voice, this.femaleVoice, this.maleVoice);
    const targetMin = req.targetMinSec ?? 45;
    const targetMax = req.targetMaxSec ?? 55;
    const hardMin = req.minDurationSec ?? 40;
    const hardMax = req.maxDurationSec ?? 60;

    // 1. Synthesize all sentences via DeepSeek TTS with bounded concurrency.
    const sentencePcms = await mapWithConcurrency(req.sentences, this.concurrency, async (s, i) => {
      const voiceId = s.speaker === "B" ? voices.B : voices.A;
      const wav = await this.fetchSentenceWav(s.text, voiceId);
      const pcm = await decodeWavToPcm(this.ffmpegPath, wav);
      const pk = peakAbs(pcm);
      if (!pcm.length || !Number.isFinite(pk) || pk < 0.01) {
        throw new Error(`Silent or invalid DeepSeek TTS output on sentence ${i}`);
      }
      return pcm;
    });

    const inferenceMs = Math.round((performance.now() - t0) * 10) / 10;

    // 2. Stitch with natural pauses (120ms same turn, 240ms speaker turn change).
    const rawChunks: Float32Array[] = [];
    const rawOffsets: [number, number][] = [];
    let cursor = 0;
    for (let i = 0; i < req.sentences.length; i++) {
      if (i > 0) {
        const pause = req.sentences[i - 1]!.turn !== req.sentences[i]!.turn ? 0.24 : 0.12;
        const silence = new Float32Array(Math.round(RATE * pause));
        rawChunks.push(silence);
        cursor += silence.length;
      }
      const chunk = sentencePcms[i]!;
      rawOffsets.push([cursor, cursor + chunk.length]);
      rawChunks.push(chunk);
      cursor += chunk.length;
    }

    let combined = concatFloat32(rawChunks);
    let offsets = rawOffsets;
    const initialDurationSec = Math.round((combined.length / RATE) * 1000) / 1000;
    let tempo = 1.0;

    // 3. Mild pitch-preserving tempo fit if outside 45-55s; accept final duration in 40-60s.
    if (initialDurationSec < targetMin || initialDurationSec > targetMax) {
      const gapSamples = rawOffsets.reduce((sum, [a], idx) => (idx ? sum + (a - rawOffsets[idx - 1]![1]) : 0), 0);
      const desiredSec = initialDurationSec < targetMin ? targetMin + 1 : targetMax - 1;
      const rawFactor = (combined.length - gapSamples) / Math.max(1, RATE * desiredSec - gapSamples);
      const clamped = Math.max(0.86, Math.min(1.14, rawFactor));
      if (Math.abs(clamped - 1.0) >= 0.005) {
        tempo = Math.round(clamped * 100000) / 100000;
        const adjChunks: Float32Array[] = [];
        const adjOffsets: [number, number][] = [];
        let adjCursor = 0;
        for (let i = 0; i < rawOffsets.length; i++) {
          if (i > 0) {
            const sil = combined.subarray(rawOffsets[i - 1]![1], rawOffsets[i]![0]);
            adjChunks.push(sil);
            adjCursor += sil.length;
          }
          const [a, b] = rawOffsets[i]!;
          const stretchedBuf = await runFfmpeg(
            this.ffmpegPath,
            ["-v", "error", "-nostdin", ...PCM_ARGS, "-i", "pipe:0", "-af", `atempo=${clamped.toFixed(6)}`, ...PCM_ARGS, "pipe:1"],
            float32ToBuffer(combined.subarray(a, b)),
          );
          const stretched = bufferToFloat32(stretchedBuf);
          adjOffsets.push([adjCursor, adjCursor + stretched.length]);
          adjChunks.push(stretched);
          adjCursor += stretched.length;
        }
        combined = concatFloat32(adjChunks);
        offsets = adjOffsets;
      }
    }

    const finalSec = combined.length / RATE;
    if (finalSec < hardMin || finalSec > hardMax) {
      throw new Error(`DeepSeek TTS duration ${finalSec.toFixed(2)}s outside allowed ${hardMin}-${hardMax}s`);
    }

    // 4. Peak-normalize and export verified full MP3 + per-sentence clip MP3s.
    const pk = peakAbs(combined);
    if (!Number.isFinite(pk) || pk <= 0) throw new Error("Silent combined DeepSeek waveform");
    const scale = 0.93 / pk;
    for (let i = 0; i < combined.length; i++) combined[i] = combined[i]! * scale;

    const tEnc = performance.now();
    const fullName = `part-${req.partNo}.mp3`;
    const fullPath = join(outDir, fullName);
    const decodedFull = await encodeAndVerifyMp3(this.ffmpegPath, combined, fullPath);

    const outSentences: TtsSentenceTiming[] = [];
    for (let i = 0; i < req.sentences.length; i++) {
      const [a, b] = offsets[i]!;
      const clipRel = `clips/part-${req.partNo}-${String(i).padStart(2, "0")}.mp3`;
      await encodeAndVerifyMp3(this.ffmpegPath, combined.subarray(a, b), join(outDir, clipRel));
      outSentences.push({
        index: req.sentences[i]!.index,
        audio: clipRel,
        start: Math.round((a / RATE) * 1e6) / 1e6,
        end: Math.round((b / RATE) * 1e6) / 1e6,
      });
    }

    const sha256 = createHash("sha256").update(readFileSync(fullPath)).digest("hex");
    const encodeMs = Math.round((performance.now() - tEnc) * 10) / 10;
    const totalMs = Math.round((performance.now() - t0) * 10) / 10;

    return {
      provider: this.name,
      audio: fullName,
      sha256,
      bytes: statSync(fullPath).size,
      durationSec: Math.round((decodedFull.length / RATE) * 1e6) / 1e6,
      initialDurationSec,
      speed: req.speed ?? 1.0,
      tempo,
      inferenceMs,
      encodeMs,
      totalMs,
      sentences: outSentences,
    };
  }

  async close(): Promise<void> {
    /* stateless HTTP client */
  }
}

export type TtsLane = "fast_cloud" | "bg_local";

export class HybridTtsProvider implements TtsProvider {
  readonly name = "hybrid_tts";
  private readonly fastProvider: TtsProvider;
  private readonly slowProvider: TtsProvider;

  constructor(opts: { fastProvider: TtsProvider; slowProvider: TtsProvider }) {
    this.fastProvider = opts.fastProvider;
    this.slowProvider = opts.slowProvider;
  }

  synthesize(req: TtsSynthesizeRequest): Promise<TtsSynthesizeResult> {
    const lane: TtsLane = req.lane ?? "fast_cloud";
    const chosen = lane === "bg_local" ? this.slowProvider : this.fastProvider;
    return chosen.synthesize(req);
  }

  async close(): Promise<void> {
    await Promise.all([this.fastProvider.close(), this.slowProvider.close()]);
  }
}
