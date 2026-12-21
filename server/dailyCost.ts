import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const OFFICIAL_DEEPSEEK_BASE_URL = "https://api.deepseek.com";
const DAY_DIR_RE = /^\d{4}-\d{2}-\d{2}$/;
const SLOT_DIR_RE = /^(cet4|cet6|ielts)-(campus|tech|culture|nature)$/;

// CNY per 1M tokens: [offPeakHit, offPeakMiss, offPeakOut, peakHit, peakMiss, peakOut]
const MODEL_PRICING_CNY_PER_M: Record<string, readonly [number, number, number, number, number, number]> = {
  "deepseek-flash": [0.02, 1.0, 4.0, 0.04, 2.0, 8.0],
  "deepseek-v4-pro": [0.15, 4.5, 13.5, 0.30, 9.0, 27.0],
};

export interface DailyCostModelItem {
  key: string;
  model: string;
  official: boolean;
  calls: number;
  inputTokens: number;
  cacheHitTokens: number;
  cacheMissTokens: number;
  outputTokens: number;
  offPeakCny: number | null;
  peakCny: number | null;
}

export interface DailyCostDayItem {
  day: string;
  completedSlots: number;
  approvedSlots: number;
  calls: number;
  inputTokens: number;
  cacheHitTokens: number;
  cacheMissTokens: number;
  outputTokens: number;
  cacheHitRate: number;
  offPeakCny: number | null;
  peakCny: number | null;
  pricedOffPeakCny: number;
  pricedPeakCny: number;
  hasUnpriced: boolean;
  skippedLines: number;
  models: DailyCostModelItem[];
}

export interface DailyCostSummaryResponse {
  totals: {
    days: number;
    calls: number;
    inputTokens: number;
    cacheHitTokens: number;
    cacheMissTokens: number;
    outputTokens: number;
    cacheHitRate: number;
    offPeakCny: number | null;
    peakCny: number | null;
    pricedOffPeakCny: number;
    pricedPeakCny: number;
    hasUnpriced: boolean;
    skippedLines: number;
  };
  days: DailyCostDayItem[];
}

function round4(n: number): number {
  return Math.round(n * 10000) / 10000;
}

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

function parseNonNegInt(value: unknown): number | null {
  if (value === undefined || value === null) return 0;
  if (typeof value === "boolean") return null;
  const n = typeof value === "number" ? value : typeof value === "string" && value.trim() !== "" ? Number(value) : NaN;
  if (!Number.isFinite(n) || !Number.isInteger(n)) return null;
  return Math.max(0, n);
}

function countSlots(dayDir: string): { completedSlots: number; approvedSlots: number } {
  let completedSlots = 0;
  let approvedSlots = 0;
  let entries: string[];
  try {
    entries = readdirSync(dayDir);
  } catch {
    return { completedSlots, approvedSlots };
  }
  for (const name of entries) {
    if (!SLOT_DIR_RE.test(name)) continue;
    const metaPath = join(dayDir, name, "material.json");
    if (!existsSync(metaPath)) continue;
    completedSlots += 1;
    try {
      const meta = JSON.parse(readFileSync(metaPath, "utf8")) as { status?: unknown };
      if (meta?.status === "approved") approvedSlots += 1;
    } catch {
      // Ignore malformed material.json when counting slots.
    }
  }
  return { completedSlots, approvedSlots };
}

function summarizeDay(day: string, dayDir: string): DailyCostDayItem | null {
  const { completedSlots, approvedSlots } = countSlots(dayDir);
  const logPath = join(dayDir, "calls.jsonl");
  const hasLog = existsSync(logPath);
  if (!hasLog && completedSlots === 0) return null;

  const byModel = new Map<
    string,
    {
      key: string;
      model: string;
      official: boolean;
      calls: number;
      hit: number;
      miss: number;
      out: number;
    }
  >();
  let skippedLines = 0;

  if (hasLog) {
    let rawText = "";
    try {
      rawText = readFileSync(logPath, "utf8");
    } catch {
      rawText = "";
    }
    for (const rawLine of rawText.split(/\r?\n/)) {
      if (!rawLine.trim()) continue;
      let row: unknown;
      try {
        row = JSON.parse(rawLine);
      } catch {
        skippedLines += 1;
        continue;
      }
      if (!row || typeof row !== "object" || Array.isArray(row)) {
        skippedLines += 1;
        continue;
      }
      const record = row as Record<string, unknown>;
      const usage =
        record.usage && typeof record.usage === "object" && !Array.isArray(record.usage)
          ? (record.usage as Record<string, unknown>)
          : {};
      const baseUrl = String(record.baseUrl || OFFICIAL_DEEPSEEK_BASE_URL).replace(/\/+$/, "");
      const model = String(record.model || "unknown");
      const official = baseUrl === OFFICIAL_DEEPSEEK_BASE_URL;
      const key = official ? model : `${model} (${baseUrl})`;

      const hit = parseNonNegInt(usage.prompt_cache_hit_tokens);
      const out = parseNonNegInt(usage.completion_tokens);
      let miss: number | null;
      if (usage.prompt_cache_miss_tokens !== undefined && usage.prompt_cache_miss_tokens !== null) {
        miss = parseNonNegInt(usage.prompt_cache_miss_tokens);
      } else {
        const prompt = parseNonNegInt(usage.prompt_tokens);
        miss = prompt !== null && hit !== null ? Math.max(0, prompt - hit) : null;
      }
      if (hit === null || miss === null || out === null) {
        skippedLines += 1;
        continue;
      }

      const bucket = byModel.get(key) ?? { key, model, official, calls: 0, hit: 0, miss: 0, out: 0 };
      bucket.calls += 1;
      bucket.hit += hit;
      bucket.miss += miss;
      bucket.out += out;
      byModel.set(key, bucket);
    }
  }

  let calls = 0;
  let cacheHitTokens = 0;
  let cacheMissTokens = 0;
  let outputTokens = 0;
  let pricedOffPeak = 0;
  let pricedPeak = 0;
  let hasUnpriced = false;
  const models: DailyCostModelItem[] = [];

  for (const bucket of byModel.values()) {
    const inputTokens = bucket.hit + bucket.miss;
    calls += bucket.calls;
    cacheHitTokens += bucket.hit;
    cacheMissTokens += bucket.miss;
    outputTokens += bucket.out;

    const rates = bucket.official ? MODEL_PRICING_CNY_PER_M[bucket.model] : undefined;
    let offPeakCny: number | null = null;
    let peakCny: number | null = null;
    if (rates) {
      const off = (bucket.hit * rates[0] + bucket.miss * rates[1] + bucket.out * rates[2]) / 1_000_000;
      const pk = (bucket.hit * rates[3] + bucket.miss * rates[4] + bucket.out * rates[5]) / 1_000_000;
      offPeakCny = round4(off);
      peakCny = round4(pk);
      pricedOffPeak += off;
      pricedPeak += pk;
    } else {
      hasUnpriced = true;
    }

    models.push({
      key: bucket.key,
      model: bucket.model,
      official: bucket.official,
      calls: bucket.calls,
      inputTokens,
      cacheHitTokens: bucket.hit,
      cacheMissTokens: bucket.miss,
      outputTokens: bucket.out,
      offPeakCny,
      peakCny,
    });
  }

  const inputTokens = cacheHitTokens + cacheMissTokens;
  const cacheHitRate = inputTokens > 0 ? round1((cacheHitTokens / inputTokens) * 100) : 0;

  return {
    day,
    completedSlots,
    approvedSlots,
    calls,
    inputTokens,
    cacheHitTokens,
    cacheMissTokens,
    outputTokens,
    cacheHitRate,
    offPeakCny: hasUnpriced ? null : round4(pricedOffPeak),
    peakCny: hasUnpriced ? null : round4(pricedPeak),
    pricedOffPeakCny: round4(pricedOffPeak),
    pricedPeakCny: round4(pricedPeak),
    hasUnpriced,
    skippedLines,
    models,
  };
}

export function summarizeDailyCosts(
  dailyDir: string,
  options: { days?: number } = {},
): DailyCostSummaryResponse {
  const rawLimit = options.days ?? 30;
  const limit = Number.isFinite(rawLimit) ? Math.max(1, Math.min(90, Math.trunc(rawLimit))) : 30;

  let dayNames: string[] = [];
  if (existsSync(dailyDir)) {
    try {
      dayNames = readdirSync(dailyDir, { withFileTypes: true })
        .filter((d) => d.isDirectory() && DAY_DIR_RE.test(d.name))
        .map((d) => d.name)
        .sort((a, b) => b.localeCompare(a));
    } catch {
      dayNames = [];
    }
  }

  const days: DailyCostDayItem[] = [];
  for (const day of dayNames) {
    if (days.length >= limit) break;
    const item = summarizeDay(day, join(dailyDir, day));
    if (item) days.push(item);
  }

  let calls = 0;
  let cacheHitTokens = 0;
  let cacheMissTokens = 0;
  let outputTokens = 0;
  let pricedOffPeak = 0;
  let pricedPeak = 0;
  let hasUnpriced = false;
  let skippedLines = 0;

  for (const d of days) {
    calls += d.calls;
    cacheHitTokens += d.cacheHitTokens;
    cacheMissTokens += d.cacheMissTokens;
    outputTokens += d.outputTokens;
    pricedOffPeak += d.pricedOffPeakCny;
    pricedPeak += d.pricedPeakCny;
    if (d.hasUnpriced) hasUnpriced = true;
    skippedLines += d.skippedLines;
  }

  const inputTokens = cacheHitTokens + cacheMissTokens;
  const cacheHitRate = inputTokens > 0 ? round1((cacheHitTokens / inputTokens) * 100) : 0;

  return {
    totals: {
      days: days.length,
      calls,
      inputTokens,
      cacheHitTokens,
      cacheMissTokens,
      outputTokens,
      cacheHitRate,
      offPeakCny: hasUnpriced ? null : round4(pricedOffPeak),
      peakCny: hasUnpriced ? null : round4(pricedPeak),
      pricedOffPeakCny: round4(pricedOffPeak),
      pricedPeakCny: round4(pricedPeak),
      hasUnpriced,
      skippedLines,
    },
    days,
  };
}
