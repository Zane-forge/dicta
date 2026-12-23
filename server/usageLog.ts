import { appendFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { shanghaiDay } from "../src/lib/calendar.ts";

export type UsageLogModule =
  | "review_ai"
  | "shadowing_asr"
  | "import_ocr"
  | "dialogue_ai"
  | "sms_auth";

export interface UsageLogRecord {
  ts?: string;
  module: UsageLogModule;
  model: string;
  baseUrl?: string;
  calls?: number;
  blocked?: number;
  inputTokens?: number;
  cacheHitTokens?: number;
  cacheMissTokens?: number;
  outputTokens?: number;
  audioBytes?: number;
  images?: number;
  chars?: number;
  smsCount?: number;
}

/**
 * 按北京时间自然日追加一条运行时计费用量记录（JSONL）。
 * 写入失败静默吞掉，绝不阻断主业务请求。
 */
export function appendUsageLog(
  usageLogsDir: string,
  record: UsageLogRecord,
  now: number = Date.now(),
): void {
  if (!usageLogsDir) return;
  try {
    mkdirSync(usageLogsDir, { recursive: true });
    const day = shanghaiDay(now);
    const line = JSON.stringify({
      ts: record.ts ?? new Date(now).toISOString(),
      module: record.module,
      model: record.model,
      ...(record.baseUrl ? { baseUrl: record.baseUrl } : {}),
      calls: record.calls ?? 0,
      blocked: record.blocked ?? 0,
      inputTokens: record.inputTokens ?? 0,
      cacheHitTokens: record.cacheHitTokens ?? 0,
      cacheMissTokens: record.cacheMissTokens ?? 0,
      outputTokens: record.outputTokens ?? 0,
      audioBytes: record.audioBytes ?? 0,
      images: record.images ?? 0,
      chars: record.chars ?? 0,
      smsCount: record.smsCount ?? 0,
    });
    appendFileSync(join(usageLogsDir, `${day}.jsonl`), `${line}\n`, "utf8");
  } catch {
    // 日志写入异常不影响主流程
  }
}
