import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { summarizeDailyCosts } from "./dailyCost.ts";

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
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
