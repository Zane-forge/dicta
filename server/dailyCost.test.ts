import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { loadConfig } from "./config.ts";
import { summarizeDailyCosts } from "./dailyCost.ts";
import { appendUsageLog } from "./usageLog.ts";

describe("summarizeDailyCosts", () => {
  it("returns empty summary when directory does not exist", () => {
    const res = summarizeDailyCosts(join(tmpdir(), `dicta-missing-${Date.now()}`));
    expect(res.days).toEqual([]);
    expect(res.totals.calls).toBe(0);
    expect(res.totals.offPeakCny).toBe(0);
  });

  it("aggregates tokens, official pricing, unpriced models, malformed rows, and slot counts", () => {
    const root = mkdtempSync(join(tmpdir(), "dicta-daily-cost-"));
    try {
      const dayDir = join(root, "2026-12-23");
      mkdirSync(join(dayDir, "cet4-campus"), { recursive: true });
      mkdirSync(join(dayDir, "ielts-tech"), { recursive: true });
      writeFileSync(join(dayDir, "cet4-campus", "material.json"), JSON.stringify({ status: "approved" }));
      writeFileSync(join(dayDir, "ielts-tech", "material.json"), JSON.stringify({ status: "draft" }));
      writeFileSync(
        join(dayDir, "calls.jsonl"),
        [
          JSON.stringify({
            model: "deepseek-flash",
            baseUrl: "https://api.deepseek.com",
            usage: { prompt_cache_hit_tokens: 50_000, prompt_cache_miss_tokens: 100_000, completion_tokens: 50_000 },
          }),
          JSON.stringify({
            model: "deepseek-flash",
            baseUrl: "https://custom.proxy/v1",
            usage: { prompt_cache_hit_tokens: 0, prompt_cache_miss_tokens: 10_000, completion_tokens: 5_000 },
          }),
          JSON.stringify({
            model: "deepseek-flash",
            usage: { prompt_tokens: "bad", completion_tokens: 10 },
          }),
          "{broken json",
        ].join("\n") + "\n",
      );

      const res = summarizeDailyCosts(root, { days: 30 });
      expect(res.days).toHaveLength(1);
      const day = res.days[0];
      expect(day.day).toBe("2026-12-23");
      expect(day.completedSlots).toBe(2);
      expect(day.approvedSlots).toBe(1);
      expect(day.calls).toBe(2);
      expect(day.skippedLines).toBe(2);
      expect(day.hasUnpriced).toBe(true);
      expect(day.offPeakCny).toBeNull();
      expect(day.pricedOffPeakCny).toBeCloseTo(0.301, 3);
      expect(day.pricedPeakCny).toBeCloseTo(0.602, 3);
      expect(day.models).toHaveLength(2);
      expect(res.totals.hasUnpriced).toBe(true);
      expect(res.totals.skippedLines).toBe(2);
      expect(res.batches).toEqual([]);
      expect(res.batchTotals.count).toBe(0);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("loads and prices batch cost ledger entries when configured", () => {
    const root = mkdtempSync(join(tmpdir(), "dicta-batch-cost-"));
    try {
      const ledgerPath = join(root, "batch-costs.json");
      writeFileSync(
        ledgerPath,
        JSON.stringify([
          {
            id: "cet-copilot-v1",
            title: "四六级真题 CoPilot 解析",
            date: "2026-12-23",
            scope: "120 篇",
            model: "deepseek-v4-pro",
            baseUrl: "https://api.deepseek.com",
            calls: 141,
            cacheHitTokens: 1_000_000,
            cacheMissTokens: 1_000_000,
            outputTokens: 1_000_000,
            reasoningTokens: 500_000,
            actualCny: null,
            note: "测试",
          },
        ]),
      );
      const res = summarizeDailyCosts(join(root, "daily"), { batchCostsPath: ledgerPath });
      expect(res.batches).toHaveLength(1);
      expect(res.batches[0].offPeakCny).toBeCloseTo(18.15, 2);
      expect(res.batches[0].peakCny).toBeCloseTo(36.3, 2);
      expect(res.batches[0].cacheHitRate).toBe(50);
      expect(res.batchTotals.count).toBe(1);
      expect(res.batchTotals.pricedOffPeakCny).toBeCloseTo(18.15, 2);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("aggregates realtime usage logs and exposes configured paid services", () => {
    const root = mkdtempSync(join(tmpdir(), "dicta-rt-cost-"));
    try {
      const usageDir = join(root, "usage-logs");
      const now = Date.parse("2026-12-23T09:10:00+08:00");
      appendUsageLog(
        usageDir,
        {
          module: "review_ai",
          model: "deepseek-chat",
          baseUrl: "https://api.deepseek.com",
          calls: 1,
          cacheHitTokens: 1_000_000,
          cacheMissTokens: 500_000,
          outputTokens: 100_000,
        },
        now,
      );
      appendUsageLog(
        usageDir,
        {
          module: "review_ai",
          model: "deepseek-chat",
          calls: 0,
          blocked: 1,
        },
        now,
      );
      appendUsageLog(
        usageDir,
        {
          module: "shadowing_asr",
          model: "qwen3-asr-flash",
          calls: 1,
          audioBytes: 120_000,
        },
        now,
      );
      appendUsageLog(
        usageDir,
        {
          module: "import_ocr",
          model: "qwen-vl-ocr",
          calls: 1,
          images: 2,
        },
        now,
      );
      appendUsageLog(
        usageDir,
        {
          module: "sms_auth",
          model: "aliyun-pnvs",
          calls: 1,
          smsCount: 1,
        },
        now,
      );

      const config = loadConfig({ REVIEW_AI_API_KEY: "sk-test", DASHSCOPE_API_KEY: "ds-test" });
      const res = summarizeDailyCosts(join(root, "daily"), { usageLogsDir: usageDir, config });
      expect(res.configuredServices?.length).toBe(7);
      expect(res.configuredServices?.find((s) => s.id === "review_ai")?.configured).toBe(true);
      expect(res.configuredServices?.find((s) => s.id === "shadowing_asr")?.configured).toBe(true);

      const reviewMod = res.realtimeModules?.find((m) => m.module === "review_ai");
      expect(reviewMod?.calls).toBe(1);
      expect(reviewMod?.blocked).toBe(1);
      expect(reviewMod?.inputTokens).toBe(1_500_000);
      expect(reviewMod?.outputTokens).toBe(100_000);
      // 1M * 0.2 + 0.5M * 2.0 + 0.1M * 3.0 = 0.2 + 1.0 + 0.3 = 1.5
      expect(reviewMod?.pricedOffPeakCny).toBeCloseTo(1.5, 4);

      expect(res.realtimeModules?.find((m) => m.module === "shadowing_asr")?.audioBytes).toBe(120_000);
      expect(res.realtimeModules?.find((m) => m.module === "import_ocr")?.images).toBe(2);
      expect(res.realtimeModules?.find((m) => m.module === "sms_auth")?.smsCount).toBe(1);
      expect(res.realtimeTotals?.calls).toBe(4);
      expect(res.realtimeTotals?.blocked).toBe(1);

      expect(res.timeline).toHaveLength(1);
      expect(res.timeline[0]?.pricedOffPeakCny).toBeCloseTo(1.5, 4);
      expect(res.timeline[0]?.cumulativeOffPeakCny).toBeCloseTo(1.5, 4);
      expect(res.timeline[0]?.apis.find((a) => a.id === "review_ai")?.purpose).toContain("AI 逐句追问");
      expect(res.apiTotals).toHaveLength(7);
      expect(res.grandTotals.pricedOffPeakCny).toBeCloseTo(1.5, 4);
      expect(res.grandTotals.calls).toBe(4);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
