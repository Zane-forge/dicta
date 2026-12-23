import { HttpError } from "../errors.ts";

export class ReviewAiRateLimiter {
  private readonly hits = new Map<string, number[]>();
  private readonly perMinute: number;
  private readonly perDay: number;

  constructor(perMinute: number, perDay: number) {
    this.perMinute = perMinute;
    this.perDay = perDay;
  }

  consume(key: string, now: number) {
    const recent = (this.hits.get(key) ?? []).filter(ts => ts > now - 86_400_000);
    if (recent.filter(ts => ts > now - 60_000).length >= this.perMinute) {
      throw new HttpError(429, "REVIEW_AI_RATE_LIMITED", "提问有点频繁，请稍等片刻再试");
    }
    if (recent.length >= this.perDay) {
      throw new HttpError(429, "REVIEW_AI_DAILY_LIMIT", "今日追问次数已达上限，明天再来吧");
    }
    recent.push(now);
    this.hits.set(key, recent);
  }
}
