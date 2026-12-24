import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { Config } from "./config.ts";
import type { UsageLogModule } from "./usageLog.ts";

const OFFICIAL_DEEPSEEK_BASE_URL = "https://api.deepseek.com";
const DAY_DIR_RE = /^\d{4}-\d{2}-\d{2}$/;
const DAY_JSONL_RE = /^(\d{4}-\d{2}-\d{2})\.jsonl$/;
const SLOT_DIR_RE = /^(cet4|cet6|ielts)-(campus|tech|culture|nature)$/;

// CNY per 1M tokens: [offPeakHit, offPeakMiss, offPeakOut, peakHit, peakMiss, peakOut]
const MODEL_PRICING_CNY_PER_M: Record<string, readonly [number, number, number, number, number, number]> = {
  "deepseek-flash": [0.02, 1.0, 4.0, 0.04, 2.0, 8.0],
  "deepseek-v4-pro": [0.15, 4.5, 13.5, 0.30, 9.0, 27.0],
  "deepseek-chat": [0.2, 2.0, 3.0, 0.2, 2.0, 3.0],
};

const REALTIME_MODULE_META: ReadonlyArray<{ id: UsageLogModule; title: string; envKey: string; purpose: string; unitLabel: string }> = [
  {
    id: "review_ai",
    title: "四六级复盘 AI 追问",
    envKey: "REVIEW_AI_API_KEY",
    purpose: "用户做完四六级真题后，针对错题和听力原句进行 AI 逐句追问与解析",
    unitLabel: "Token（DeepSeek）",
  },
  {
    id: "shadowing_asr",
    title: "轻量跟读语音转文字",
    envKey: "DASHSCOPE_API_KEY",
    purpose: "将用户跟读录音转为文字，用于跟读打分与发音核对",
    unitLabel: "音频识别（百炼 ASR）",
  },
  {
    id: "import_ocr",
    title: "用户导入素材识图",
    envKey: "IMPORT_OCR_API_KEY",
    purpose: "识别用户拍照或截图上传的英文听力题目与原文",
    unitLabel: "图片 OCR（百炼 VL）",
  },
  {
    id: "dialogue_ai",
    title: "AI 错词对话与语音",
    envKey: "DEEPSEEK_API_KEY",
    purpose: "把用户错题本里的生词编成真实情景对话并合成配套录音",
    unitLabel: "文本 / TTS",
  },
  {
    id: "sms_auth",
    title: "登录短信验证码",
    envKey: "ALIYUN_ACCESS_KEY_ID",
    purpose: "发送手机号注册与登录验证码短信",
    unitLabel: "短信条数（阿里云 PNVS）",
  },
];

const ALL_API_META: Record<string, { title: string; envKey: string; purpose: string; unitLabel: string }> = {
  daily_llm: {
    title: "每日精选生成与审稿",
    envKey: "DAILY_LLM_API_KEY",
    purpose: "每晚 19:00 自动生成次日四六级/雅思 12 篇泛听原文与题目，以及 23:30 AI 自动复核与补救",
    unitLabel: "Token（DeepSeek）",
  },
  copilot_batch: {
    title: "真题解析批量生产",
    envKey: "COPILOT_CONTENT_API_KEY",
    purpose: "离线批量生成剑雅/四六级真题库解析与精听挖空数据",
    unitLabel: "离线批量 Token",
  },
  ...Object.fromEntries(
    REALTIME_MODULE_META.map((m) => [
      m.id,
      { title: m.title, envKey: m.envKey, purpose: m.purpose, unitLabel: m.unitLabel },
    ]),
  ),
};

export interface CostApiBreakdownItem {
  id: string;
  title: string;
  envKey: string;
  purpose: string;
  unitLabel: string;
  configured?: boolean;
  calls: number;
  blocked: number;
  inputTokens: number;
  cacheHitTokens: number;
  outputTokens: number;
  audioBytes: number;
  images: number;
  smsCount: number;
  pricedOffPeakCny: number;
  pricedPeakCny: number;
  hasUnpriced: boolean;
  models: string[];
}

export interface CostTimelineDayItem {
  day: string;
  calls: number;
  inputTokens: number;
  cacheHitTokens: number;
  outputTokens: number;
  pricedOffPeakCny: number;
  pricedPeakCny: number;
  cumulativeOffPeakCny: number;
  cumulativePeakCny: number;
  hasUnpriced: boolean;
  apis: CostApiBreakdownItem[];
}

export interface CostGrandTotals {
  days: number;
  calls: number;
  blocked: number;
  inputTokens: number;
  cacheHitTokens: number;
  outputTokens: number;
  cacheHitRate: number;
  pricedOffPeakCny: number;
  pricedPeakCny: number;
  hasUnpriced: boolean;
}

export interface ConfiguredCostServiceItem {
  id: string;
  title: string;
  envKey: string;
  model: string;
  configured: boolean;
  pricingNote: string;
}

export interface RealtimeCostModuleItem {
  module: UsageLogModule;
  title: string;
  unitLabel: string;
  calls: number;
  blocked: number;
  inputTokens: number;
  cacheHitTokens: number;
  cacheMissTokens: number;
  outputTokens: number;
  cacheHitRate: number;
  audioBytes: number;
  images: number;
  smsCount: number;
  pricedOffPeakCny: number;
  pricedPeakCny: number;
  hasUnpriced: boolean;
  models: string[];
}

export interface RealtimeCostTotals {
  days: number;
  calls: number;
  blocked: number;
  inputTokens: number;
  cacheHitTokens: number;
  cacheMissTokens: number;
  outputTokens: number;
  cacheHitRate: number;
  pricedOffPeakCny: number;
  pricedPeakCny: number;
  hasUnpriced: boolean;
}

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

export interface BatchCostItem {
  id: string;
  title: string;
  date: string;
  scope: string;
  model: string;
  official: boolean;
  calls: number;
  inputTokens: number;
  cacheHitTokens: number;
  cacheMissTokens: number;
  outputTokens: number;
  reasoningTokens: number;
  cacheHitRate: number;
  offPeakCny: number | null;
  peakCny: number | null;
  actualCny: number | null;
  note: string;
}

export interface BatchCostTotals {
  count: number;
  calls: number;
  inputTokens: number;
  cacheHitTokens: number;
  cacheMissTokens: number;
  outputTokens: number;
  cacheHitRate: number;
  pricedOffPeakCny: number;
  pricedPeakCny: number;
  hasUnpriced: boolean;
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
  batches: BatchCostItem[];
  batchTotals: BatchCostTotals;
  configuredServices?: ConfiguredCostServiceItem[];
  realtimeModules?: RealtimeCostModuleItem[];
  realtimeTotals?: RealtimeCostTotals;
  timeline: CostTimelineDayItem[];
  apiTotals: CostApiBreakdownItem[];
  grandTotals: CostGrandTotals;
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

function summarizeBatchCosts(ledgerPath?: string): { batches: BatchCostItem[]; batchTotals: BatchCostTotals } {
  const emptyTotals: BatchCostTotals = {
    count: 0,
    calls: 0,
    inputTokens: 0,
    cacheHitTokens: 0,
    cacheMissTokens: 0,
    outputTokens: 0,
    cacheHitRate: 0,
    pricedOffPeakCny: 0,
    pricedPeakCny: 0,
    hasUnpriced: false,
  };
  if (!ledgerPath || !existsSync(ledgerPath)) {
    return { batches: [], batchTotals: emptyTotals };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(ledgerPath, "utf8"));
  } catch {
    return { batches: [], batchTotals: emptyTotals };
  }
  if (!Array.isArray(parsed)) {
    return { batches: [], batchTotals: emptyTotals };
  }

  const batches: BatchCostItem[] = [];
  let calls = 0;
  let cacheHitTokens = 0;
  let cacheMissTokens = 0;
  let outputTokens = 0;
  let pricedOffPeak = 0;
  let pricedPeak = 0;
  let hasUnpriced = false;

  for (const row of parsed) {
    if (!row || typeof row !== "object" || Array.isArray(row)) continue;
    const rec = row as Record<string, unknown>;
    const id = String(rec.id || "").trim();
    const title = String(rec.title || "").trim();
    if (!id || !title) continue;

    const model = String(rec.model || "unknown").trim();
    const baseUrl = String(rec.baseUrl || OFFICIAL_DEEPSEEK_BASE_URL).replace(/\/+$/, "");
    const official = baseUrl === OFFICIAL_DEEPSEEK_BASE_URL;
    const rowCalls = parseNonNegInt(rec.calls) ?? 0;
    const hit = parseNonNegInt(rec.cacheHitTokens) ?? 0;
    const miss = parseNonNegInt(rec.cacheMissTokens) ?? 0;
    const out = parseNonNegInt(rec.outputTokens) ?? 0;
    const reasoning = parseNonNegInt(rec.reasoningTokens) ?? 0;
    const input = hit + miss;
    const hitRate = input > 0 ? round1((hit / input) * 100) : 0;

    const rates = official ? MODEL_PRICING_CNY_PER_M[model] : undefined;
    let offPeakCny: number | null = null;
    let peakCny: number | null = null;
    if (rates) {
      const off = (hit * rates[0] + miss * rates[1] + out * rates[2]) / 1_000_000;
      const pk = (hit * rates[3] + miss * rates[4] + out * rates[5]) / 1_000_000;
      offPeakCny = round4(off);
      peakCny = round4(pk);
      pricedOffPeak += off;
      pricedPeak += pk;
    } else {
      hasUnpriced = true;
    }

    const actualRaw = rec.actualCny;
    const actualCny =
      typeof actualRaw === "number" && Number.isFinite(actualRaw) && actualRaw >= 0
        ? round4(actualRaw)
        : null;

    calls += rowCalls;
    cacheHitTokens += hit;
    cacheMissTokens += miss;
    outputTokens += out;

    batches.push({
      id,
      title,
      date: String(rec.date || ""),
      scope: String(rec.scope || ""),
      model,
      official,
      calls: rowCalls,
      inputTokens: input,
      cacheHitTokens: hit,
      cacheMissTokens: miss,
      outputTokens: out,
      reasoningTokens: reasoning,
      cacheHitRate: hitRate,
      offPeakCny,
      peakCny,
      actualCny,
      note: String(rec.note || ""),
    });
  }

  const inputTokens = cacheHitTokens + cacheMissTokens;
  return {
    batches,
    batchTotals: {
      count: batches.length,
      calls,
      inputTokens,
      cacheHitTokens,
      cacheMissTokens,
      outputTokens,
      cacheHitRate: inputTokens > 0 ? round1((cacheHitTokens / inputTokens) * 100) : 0,
      pricedOffPeakCny: round4(pricedOffPeak),
      pricedPeakCny: round4(pricedPeak),
      hasUnpriced,
    },
  };
}

function buildConfiguredServices(config?: Config): ConfiguredCostServiceItem[] | undefined {
  if (!config) return undefined;
  return [
    {
      id: "review_ai",
      title: "四六级复盘 AI 追问",
      envKey: "REVIEW_AI_API_KEY",
      model: config.reviewAiModel,
      configured: Boolean(config.reviewAiApiKey),
      pricingNote: `限流 ${config.reviewAiRateLimitPerMin}次/分 · ${config.reviewAiRateLimitPerDay}次/日（按 Token 估算）`,
    },
    {
      id: "daily_llm",
      title: "每日精选素材生成与审稿",
      envKey: "DAILY_LLM_API_KEY",
      model: config.dailyModel,
      configured: Boolean(config.dailyLlmApiKey),
      pricingNote: "按 Token 估算（空闲/高峰）",
    },
    {
      id: "shadowing_asr",
      title: "轻量跟读语音转文字（ASR）",
      envKey: "DASHSCOPE_API_KEY",
      model: config.dashscopeAsrModel,
      configured: Boolean(config.dashscopeApiKey),
      pricingNote: "按阿里云百炼账单计费（统计调用与音频量）",
    },
    {
      id: "import_ocr",
      title: "用户导入素材图片识图（OCR）",
      envKey: "IMPORT_OCR_API_KEY",
      model: config.importOcrModel,
      configured: Boolean(config.importOcrApiKey),
      pricingNote: "按阿里云百炼账单计费（统计调用与图片张数）",
    },
    {
      id: "dialogue_ai",
      title: "AI 错词对话与语音合成",
      envKey: "DEEPSEEK_API_KEY",
      model: `TTS: ${config.dialogueTtsMode}`,
      configured: Boolean(config.deepseekApiKey),
      pricingNote: "云端通道按 DeepSeek 账单计费",
    },
    {
      id: "sms_auth",
      title: "阿里云登录短信验证码",
      envKey: "ALIYUN_ACCESS_KEY_ID",
      model: "aliyun-pnvs",
      configured: Boolean(config.accessKeyId && config.accessKeySecret && config.signName && config.templateCode),
      pricingNote: "按条计费（统计实际发送条数）",
    },
    {
      id: "copilot_batch",
      title: "真题解析批量生产",
      envKey: "COPILOT_CONTENT_API_KEY",
      model: config.copilotContentModel,
      configured: Boolean(config.copilotContentApiKey),
      pricingNote: "离线批量账本（batch-costs.json）",
    },
  ];
}

function summarizeRealtimeCosts(
  usageLogsDir: string | undefined,
  limit: number,
): {
  realtimeModules: RealtimeCostModuleItem[];
  realtimeTotals: RealtimeCostTotals;
  realtimeByDay: Map<string, Map<UsageLogModule, CostApiBreakdownItem>>;
} {
  type Bucket = {
    calls: number;
    blocked: number;
    hit: number;
    miss: number;
    out: number;
    audioBytes: number;
    images: number;
    smsCount: number;
    pricedOffPeak: number;
    pricedPeak: number;
    hasUnpriced: boolean;
    models: Set<string>;
  };

  const makeEmptyBucket = (): Bucket => ({
    calls: 0,
    blocked: 0,
    hit: 0,
    miss: 0,
    out: 0,
    audioBytes: 0,
    images: 0,
    smsCount: 0,
    pricedOffPeak: 0,
    pricedPeak: 0,
    hasUnpriced: false,
    models: new Set(),
  });

  const buckets = new Map<UsageLogModule, Bucket>();
  const dayBuckets = new Map<string, Map<UsageLogModule, Bucket>>();

  for (const meta of REALTIME_MODULE_META) {
    buckets.set(meta.id, makeEmptyBucket());
  }

  let dayFiles: string[] = [];
  if (usageLogsDir && existsSync(usageLogsDir)) {
    try {
      dayFiles = readdirSync(usageLogsDir)
        .filter((name) => DAY_JSONL_RE.test(name))
        .sort((a, b) => b.localeCompare(a))
        .slice(0, limit);
    } catch {
      dayFiles = [];
    }
  }

  let activeDays = 0;
  for (const file of dayFiles) {
    const match = DAY_JSONL_RE.exec(file);
    if (!match) continue;
    const dayKey = match[1]!;
    let rawText = "";
    try {
      rawText = readFileSync(join(usageLogsDir!, file), "utf8");
    } catch {
      continue;
    }
    let hasRow = false;
    for (const rawLine of rawText.split(/\r?\n/)) {
      if (!rawLine.trim()) continue;
      let row: unknown;
      try {
        row = JSON.parse(rawLine);
      } catch {
        continue;
      }
      if (!row || typeof row !== "object" || Array.isArray(row)) continue;
      const rec = row as Record<string, unknown>;
      const mod = String(rec.module || "") as UsageLogModule;
      const bucket = buckets.get(mod);
      if (!bucket) continue;
      hasRow = true;

      let perDayMap = dayBuckets.get(dayKey);
      if (!perDayMap) {
        perDayMap = new Map();
        dayBuckets.set(dayKey, perDayMap);
      }
      let dayBucket = perDayMap.get(mod);
      if (!dayBucket) {
        dayBucket = makeEmptyBucket();
        perDayMap.set(mod, dayBucket);
      }

      const rowCalls = parseNonNegInt(rec.calls) ?? 0;
      const rowBlocked = parseNonNegInt(rec.blocked) ?? 0;
      const hit = parseNonNegInt(rec.cacheHitTokens) ?? 0;
      const rawMiss = rec.cacheMissTokens;
      const inputRaw = parseNonNegInt(rec.inputTokens) ?? 0;
      const miss =
        rawMiss !== undefined && rawMiss !== null
          ? (parseNonNegInt(rawMiss) ?? 0)
          : Math.max(0, inputRaw - hit);
      const out = parseNonNegInt(rec.outputTokens) ?? 0;
      const audioBytes = parseNonNegInt(rec.audioBytes) ?? 0;
      const images = parseNonNegInt(rec.images) ?? 0;
      const smsCount = parseNonNegInt(rec.smsCount) ?? 0;
      const model = String(rec.model || "").trim();
      const baseUrl = String(rec.baseUrl || OFFICIAL_DEEPSEEK_BASE_URL).replace(/\/+$/, "");
      const official = baseUrl === OFFICIAL_DEEPSEEK_BASE_URL;

      for (const target of [bucket, dayBucket]) {
        target.calls += rowCalls;
        target.blocked += rowBlocked;
        target.hit += hit;
        target.miss += miss;
        target.out += out;
        target.audioBytes += audioBytes;
        target.images += images;
        target.smsCount += smsCount;
        if (model) target.models.add(model);

        if (rowCalls > 0) {
          const rates = official && model ? MODEL_PRICING_CNY_PER_M[model] : undefined;
          if (rates && hit + miss + out > 0) {
            target.pricedOffPeak += (hit * rates[0] + miss * rates[1] + out * rates[2]) / 1_000_000;
            target.pricedPeak += (hit * rates[3] + miss * rates[4] + out * rates[5]) / 1_000_000;
          } else {
            target.hasUnpriced = true;
          }
        }
      }
    }
    if (hasRow) activeDays += 1;
  }

  const realtimeByDay = new Map<string, Map<UsageLogModule, CostApiBreakdownItem>>();
  for (const [dayKey, perDayMap] of dayBuckets.entries()) {
    const outMap = new Map<UsageLogModule, CostApiBreakdownItem>();
    for (const [mod, b] of perDayMap.entries()) {
      const meta = ALL_API_META[mod]!;
      outMap.set(mod, {
        id: mod,
        title: meta.title,
        envKey: meta.envKey,
        purpose: meta.purpose,
        unitLabel: meta.unitLabel,
        calls: b.calls,
        blocked: b.blocked,
        inputTokens: b.hit + b.miss,
        cacheHitTokens: b.hit,
        outputTokens: b.out,
        audioBytes: b.audioBytes,
        images: b.images,
        smsCount: b.smsCount,
        pricedOffPeakCny: round4(b.pricedOffPeak),
        pricedPeakCny: round4(b.pricedPeak),
        hasUnpriced: b.hasUnpriced,
        models: [...b.models],
      });
    }
    realtimeByDay.set(dayKey, outMap);
  }

  let totalCalls = 0;
  let totalBlocked = 0;
  let totalHit = 0;
  let totalMiss = 0;
  let totalOut = 0;
  let totalOffPeak = 0;
  let totalPeak = 0;
  let totalHasUnpriced = false;

  const realtimeModules: RealtimeCostModuleItem[] = REALTIME_MODULE_META.map((meta) => {
    const b = buckets.get(meta.id)!;
    const input = b.hit + b.miss;
    totalCalls += b.calls;
    totalBlocked += b.blocked;
    totalHit += b.hit;
    totalMiss += b.miss;
    totalOut += b.out;
    totalOffPeak += b.pricedOffPeak;
    totalPeak += b.pricedPeak;
    if (b.hasUnpriced) totalHasUnpriced = true;

    return {
      module: meta.id,
      title: meta.title,
      unitLabel: meta.unitLabel,
      calls: b.calls,
      blocked: b.blocked,
      inputTokens: input,
      cacheHitTokens: b.hit,
      cacheMissTokens: b.miss,
      outputTokens: b.out,
      cacheHitRate: input > 0 ? round1((b.hit / input) * 100) : 0,
      audioBytes: b.audioBytes,
      images: b.images,
      smsCount: b.smsCount,
      pricedOffPeakCny: round4(b.pricedOffPeak),
      pricedPeakCny: round4(b.pricedPeak),
      hasUnpriced: b.hasUnpriced,
      models: [...b.models],
    };
  });

  const totalInput = totalHit + totalMiss;
  return {
    realtimeModules,
    realtimeTotals: {
      days: activeDays,
      calls: totalCalls,
      blocked: totalBlocked,
      inputTokens: totalInput,
      cacheHitTokens: totalHit,
      cacheMissTokens: totalMiss,
      outputTokens: totalOut,
      cacheHitRate: totalInput > 0 ? round1((totalHit / totalInput) * 100) : 0,
      pricedOffPeakCny: round4(totalOffPeak),
      pricedPeakCny: round4(totalPeak),
      hasUnpriced: totalHasUnpriced,
    },
    realtimeByDay,
  };
}

export function summarizeDailyCosts(
  dailyDir: string,
  options: { days?: number; batchCostsPath?: string; usageLogsDir?: string; config?: Config } = {},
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
  const { batches, batchTotals } = summarizeBatchCosts(options.batchCostsPath);
  const configuredServices = buildConfiguredServices(options.config);
  const { realtimeModules, realtimeTotals, realtimeByDay } = summarizeRealtimeCosts(options.usageLogsDir, limit);

  const configuredById = new Map((configuredServices ?? []).map((s) => [s.id, s.configured]));
  const dailyByDay = new Map(days.map((d) => [d.day, d]));
  const batchByDay = new Map<string, BatchCostItem[]>();
  for (const b of batches) {
    if (!DAY_DIR_RE.test(b.date)) continue;
    const list = batchByDay.get(b.date) ?? [];
    list.push(b);
    batchByDay.set(b.date, list);
  }

  const allDayKeys = [...new Set([...dailyByDay.keys(), ...realtimeByDay.keys(), ...batchByDay.keys()])]
    .sort((a, b) => a.localeCompare(b))
    .slice(-limit);

  let cumulativeOffPeak = 0;
  let cumulativePeak = 0;
  const timeline: CostTimelineDayItem[] = allDayKeys.map((dayKey) => {
    const apis: CostApiBreakdownItem[] = [];
    const dailyRow = dailyByDay.get(dayKey);
    if (dailyRow && (dailyRow.calls > 0 || dailyRow.completedSlots > 0)) {
      const meta = ALL_API_META.daily_llm!;
      apis.push({
        id: "daily_llm",
        title: meta.title,
        envKey: meta.envKey,
        purpose: meta.purpose,
        unitLabel: meta.unitLabel,
        configured: configuredById.get("daily_llm"),
        calls: dailyRow.calls,
        blocked: 0,
        inputTokens: dailyRow.inputTokens,
        cacheHitTokens: dailyRow.cacheHitTokens,
        outputTokens: dailyRow.outputTokens,
        audioBytes: 0,
        images: 0,
        smsCount: 0,
        pricedOffPeakCny: dailyRow.pricedOffPeakCny,
        pricedPeakCny: dailyRow.pricedPeakCny,
        hasUnpriced: dailyRow.hasUnpriced,
        models: dailyRow.models.map((m) => m.model),
      });
    }

    const rtMap = realtimeByDay.get(dayKey);
    if (rtMap) {
      for (const item of rtMap.values()) {
        apis.push({
          ...item,
          configured: configuredById.get(item.id),
        });
      }
    }

    const dayBatches = batchByDay.get(dayKey);
    if (dayBatches && dayBatches.length > 0) {
      const meta = ALL_API_META.copilot_batch!;
      let bCalls = 0;
      let bInput = 0;
      let bHit = 0;
      let bOut = 0;
      let bOff = 0;
      let bPeak = 0;
      let bUnpriced = false;
      const bModels = new Set<string>();
      for (const b of dayBatches) {
        bCalls += b.calls;
        bInput += b.inputTokens;
        bHit += b.cacheHitTokens;
        bOut += b.outputTokens;
        if (b.actualCny !== null) {
          bOff += b.actualCny;
          bPeak += b.actualCny;
        } else if (b.offPeakCny !== null && b.peakCny !== null) {
          bOff += b.offPeakCny;
          bPeak += b.peakCny;
        } else {
          bUnpriced = true;
        }
        if (b.model) bModels.add(b.model);
      }
      apis.push({
        id: "copilot_batch",
        title: meta.title,
        envKey: meta.envKey,
        purpose: meta.purpose,
        unitLabel: meta.unitLabel,
        configured: configuredById.get("copilot_batch"),
        calls: bCalls,
        blocked: 0,
        inputTokens: bInput,
        cacheHitTokens: bHit,
        outputTokens: bOut,
        audioBytes: 0,
        images: 0,
        smsCount: 0,
        pricedOffPeakCny: round4(bOff),
        pricedPeakCny: round4(bPeak),
        hasUnpriced: bUnpriced,
        models: [...bModels],
      });
    }

    apis.sort((a, b) => b.pricedOffPeakCny - a.pricedOffPeakCny || b.calls - a.calls);

    let dayCalls = 0;
    let dayInput = 0;
    let dayHit = 0;
    let dayOut = 0;
    let dayOff = 0;
    let dayPeak = 0;
    let dayUnpriced = false;
    for (const a of apis) {
      dayCalls += a.calls;
      dayInput += a.inputTokens;
      dayHit += a.cacheHitTokens;
      dayOut += a.outputTokens;
      dayOff += a.pricedOffPeakCny;
      dayPeak += a.pricedPeakCny;
      if (a.hasUnpriced) dayUnpriced = true;
    }
    cumulativeOffPeak += dayOff;
    cumulativePeak += dayPeak;

    return {
      day: dayKey,
      calls: dayCalls,
      inputTokens: dayInput,
      cacheHitTokens: dayHit,
      outputTokens: dayOut,
      pricedOffPeakCny: round4(dayOff),
      pricedPeakCny: round4(dayPeak),
      cumulativeOffPeakCny: round4(cumulativeOffPeak),
      cumulativePeakCny: round4(cumulativePeak),
      hasUnpriced: dayUnpriced,
      apis,
    };
  });

  // 全周期各 API 累计汇总（包含所有 7 个已定义 API，方便管理员一眼看清每个 API 的作用与消耗）
  const apiOrder = [
    "daily_llm",
    "review_ai",
    "shadowing_asr",
    "import_ocr",
    "dialogue_ai",
    "sms_auth",
    "copilot_batch",
  ] as const;

  const dailyModels = [...new Set(days.flatMap((d) => d.models.map((m) => m.model)))];
  const batchModels = [...new Set(batches.map((b) => b.model).filter(Boolean))];
  const rtById = new Map(realtimeModules.map((m) => [m.module, m]));

  const apiTotals: CostApiBreakdownItem[] = apiOrder.map((id) => {
    const meta = ALL_API_META[id]!;
    const configured = configuredById.get(id);
    if (id === "daily_llm") {
      return {
        id,
        title: meta.title,
        envKey: meta.envKey,
        purpose: meta.purpose,
        unitLabel: meta.unitLabel,
        configured,
        calls,
        blocked: 0,
        inputTokens,
        cacheHitTokens,
        outputTokens,
        audioBytes: 0,
        images: 0,
        smsCount: 0,
        pricedOffPeakCny: round4(pricedOffPeak),
        pricedPeakCny: round4(pricedPeak),
        hasUnpriced,
        models: dailyModels,
      };
    }
    if (id === "copilot_batch") {
      let actualOrOff = 0;
      let actualOrPeak = 0;
      let batchUnpriced = false;
      for (const b of batches) {
        if (b.actualCny !== null) {
          actualOrOff += b.actualCny;
          actualOrPeak += b.actualCny;
        } else if (b.offPeakCny !== null && b.peakCny !== null) {
          actualOrOff += b.offPeakCny;
          actualOrPeak += b.peakCny;
        } else {
          batchUnpriced = true;
        }
      }
      return {
        id,
        title: meta.title,
        envKey: meta.envKey,
        purpose: meta.purpose,
        unitLabel: meta.unitLabel,
        configured,
        calls: batchTotals.calls,
        blocked: 0,
        inputTokens: batchTotals.inputTokens,
        cacheHitTokens: batchTotals.cacheHitTokens,
        outputTokens: batchTotals.outputTokens,
        audioBytes: 0,
        images: 0,
        smsCount: 0,
        pricedOffPeakCny: round4(actualOrOff),
        pricedPeakCny: round4(actualOrPeak),
        hasUnpriced: batchUnpriced,
        models: batchModels,
      };
    }
    const rt = rtById.get(id);
    return {
      id,
      title: meta.title,
      envKey: meta.envKey,
      purpose: meta.purpose,
      unitLabel: meta.unitLabel,
      configured,
      calls: rt?.calls ?? 0,
      blocked: rt?.blocked ?? 0,
      inputTokens: rt?.inputTokens ?? 0,
      cacheHitTokens: rt?.cacheHitTokens ?? 0,
      outputTokens: rt?.outputTokens ?? 0,
      audioBytes: rt?.audioBytes ?? 0,
      images: rt?.images ?? 0,
      smsCount: rt?.smsCount ?? 0,
      pricedOffPeakCny: rt?.pricedOffPeakCny ?? 0,
      pricedPeakCny: rt?.pricedPeakCny ?? 0,
      hasUnpriced: rt?.hasUnpriced ?? false,
      models: rt?.models ?? [],
    };
  });

  apiTotals.sort((a, b) => b.pricedOffPeakCny - a.pricedOffPeakCny || b.calls - a.calls);

  const grandInput = apiTotals.reduce((acc, item) => acc + item.inputTokens, 0);
  const grandHit = apiTotals.reduce((acc, item) => acc + item.cacheHitTokens, 0);
  const grandTotals: CostGrandTotals = {
    days: timeline.length,
    calls: apiTotals.reduce((acc, item) => acc + item.calls, 0),
    blocked: apiTotals.reduce((acc, item) => acc + item.blocked, 0),
    inputTokens: grandInput,
    cacheHitTokens: grandHit,
    outputTokens: apiTotals.reduce((acc, item) => acc + item.outputTokens, 0),
    cacheHitRate: grandInput > 0 ? round1((grandHit / grandInput) * 100) : 0,
    pricedOffPeakCny: round4(apiTotals.reduce((acc, item) => acc + item.pricedOffPeakCny, 0)),
    pricedPeakCny: round4(apiTotals.reduce((acc, item) => acc + item.pricedPeakCny, 0)),
    hasUnpriced: apiTotals.some((item) => item.hasUnpriced),
  };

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
    batches,
    batchTotals,
    ...(configuredServices ? { configuredServices } : {}),
    realtimeModules,
    realtimeTotals,
    timeline,
    apiTotals,
    grandTotals,
  };
}
