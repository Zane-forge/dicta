import { HttpError } from "../errors.ts";

export interface ShadowingRateLimitConfig {
  perMinute: number;
  perDay: number;
}

const MINUTE_MS = 60_000;
const DAY_MS = 86_400_000;

export class ShadowingRateLimiter {
  private readonly hits = new Map<string, number[]>();
  private readonly perMinute: number;
  private readonly perDay: number;

  constructor(config: ShadowingRateLimitConfig) {
    this.perMinute = config.perMinute;
    this.perDay = config.perDay;
  }

  consume(key: string, now: number): void {
    const dayCutoff = now - DAY_MS;
    const minCutoff = now - MINUTE_MS;
    const recent = (this.hits.get(key) ?? []).filter((ts) => ts > dayCutoff);

    const lastMinuteCount = recent.filter((ts) => ts > minCutoff).length;
    if (lastMinuteCount >= this.perMinute) {
      this.hits.set(key, recent);
      throw new HttpError(429, "SHADOWING_RATE_LIMITED", "跟读评分太频繁，请稍等片刻再试");
    }
    if (recent.length >= this.perDay) {
      this.hits.set(key, recent);
      throw new HttpError(429, "SHADOWING_DAILY_LIMIT", "今日跟读评分次数已达上限，明天再来吧");
    }

    recent.push(now);
    this.hits.set(key, recent);
  }
}
