import { evaluateShadowing } from "../../src/lib/shadowing/evaluate.ts";
import type { Config } from "../config.ts";
import { HttpError } from "../errors.ts";
import { appendUsageLog } from "../usageLog.ts";
import { normalizeAudioMime, type ShadowingAsrProvider } from "./asr.ts";
import type { ShadowingRateLimiter } from "./rateLimit.ts";

const MAX_EXPECTED_TEXT_LENGTH = 2000;
const MAX_DURATION_SEC = 35;

export interface ShadowingRouteContext {
  config: Config;
  asr: ShadowingAsrProvider;
  rateLimiter: ShadowingRateLimiter;
  userId: string;
  ip: string;
  now: number;
}

function parseExpectedText(raw: unknown): string {
  if (typeof raw !== "string" || !raw.trim()) {
    throw new HttpError(400, "INVALID_EXPECTED_TEXT", "缺少待比对的标准原句");
  }
  const trimmed = raw.trim();
  if (trimmed.length > MAX_EXPECTED_TEXT_LENGTH) {
    throw new HttpError(400, "EXPECTED_TEXT_TOO_LONG", "标准原句长度超出限制");
  }
  return trimmed;
}

function decodeBase64Audio(raw: unknown, maxBytes: number): Buffer {
  if (typeof raw !== "string" || !raw.trim()) {
    throw new HttpError(400, "INVALID_AUDIO_DATA", "缺少有效的录音数据");
  }
  // 支持纯 base64 或 data:audio/...;base64,xxx
  const commaIdx = raw.indexOf(",");
  const base64Body = (raw.startsWith("data:") && commaIdx !== -1 ? raw.slice(commaIdx + 1) : raw).replace(/\s+/g, "");
  if (!base64Body || !/^[A-Za-z0-9+/]+={0,2}$/.test(base64Body)) {
    throw new HttpError(400, "INVALID_AUDIO_DATA", "录音数据编码格式无效");
  }
  const estimatedBytes = Math.floor((base64Body.length * 3) / 4);
  if (estimatedBytes > maxBytes) {
    throw new HttpError(413, "AUDIO_TOO_LARGE", "单句录音体积超过上限，请缩短录音后重试");
  }
  const buf = Buffer.from(base64Body, "base64");
  if (buf.length === 0) {
    throw new HttpError(400, "EMPTY_AUDIO", "录音内容为空，请重新录制");
  }
  if (buf.length > maxBytes) {
    throw new HttpError(413, "AUDIO_TOO_LARGE", "单句录音体积超过上限，请缩短录音后重试");
  }
  return buf;
}

export function getShadowingStatus(config: Config, asr: ShadowingAsrProvider) {
  return {
    asrConfigured: asr.configured,
    provider: asr.provider,
    model: asr.model,
    maxAudioBytes: config.shadowingMaxAudioBytes,
    maxDurationSec: MAX_DURATION_SEC,
    limits: {
      perMinute: config.shadowingRateLimitPerMin,
      perDay: config.shadowingRateLimitPerDay,
    },
  };
}

export async function handleShadowingRoute(
  method: string,
  pathname: string,
  body: Record<string, unknown>,
  ctx: ShadowingRouteContext,
) {
  const route = `${method} ${pathname}`;

  if (route === "POST /api/shadowing/evaluate-text") {
    const expectedText = parseExpectedText(body.expectedText);
    const recognizedText = typeof body.recognizedText === "string" ? body.recognizedText : "";
    if (recognizedText.length > MAX_EXPECTED_TEXT_LENGTH * 2) {
      throw new HttpError(400, "RECOGNIZED_TEXT_TOO_LONG", "识别文本长度超出限制");
    }
    return evaluateShadowing(expectedText, recognizedText);
  }

  if (route === "POST /api/shadowing/evaluate") {
    const expectedText = parseExpectedText(body.expectedText);
    const rawMime = typeof body.mimeType === "string" ? body.mimeType : "";
    if (!normalizeAudioMime(rawMime)) {
      throw new HttpError(400, "INVALID_AUDIO_FORMAT", "不支持的录音格式，请使用 WebM、OGG、MP4、MP3 或 WAV");
    }
    if (body.durationSec !== undefined) {
      const duration = Number(body.durationSec);
      if (!Number.isFinite(duration) || duration <= 0 || duration > MAX_DURATION_SEC) {
        throw new HttpError(400, "INVALID_AUDIO_DURATION", `单句录音时长须在 ${MAX_DURATION_SEC} 秒以内`);
      }
    }
    const audio = decodeBase64Audio(body.audioBase64, ctx.config.shadowingMaxAudioBytes);

    // 按用户与 IP 双重限流，防止单账号或换号刷取语音识别费用
    ctx.rateLimiter.consume(`user:${ctx.userId}`, ctx.now);
    if (ctx.ip) {
      ctx.rateLimiter.consume(`ip:${ctx.ip}`, ctx.now);
    }

    const transcript = await ctx.asr.transcribe({
      audio,
      mimeType: rawMime,
      language: "en",
    });

    appendUsageLog(
      ctx.config.usageLogsDir,
      {
        module: "shadowing_asr",
        model: transcript.model || ctx.config.dashscopeAsrModel,
        baseUrl: ctx.config.dashscopeAsrBaseUrl,
        calls: 1,
        audioBytes: audio.length,
      },
      ctx.now,
    );

    const evaluation = evaluateShadowing(expectedText, transcript.text);
    return {
      ...evaluation,
      provider: transcript.provider,
      model: transcript.model,
    };
  }

  throw new HttpError(404, "NOT_FOUND", "接口不存在");
}
