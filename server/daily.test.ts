import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { getDailyMaterialDetail, getTodayDailyList, readDailyAudio } from "./daily.ts";

function seedSlot(root: string, day: string, exam: string, topic: string, opts: { summary?: string; status?: string } = {}) {
  const dir = join(root, day, `${exam}-${topic}`);
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    join(dir, "material.json"),
    JSON.stringify({
      day,
      exam,
      topic,
      title: `Title for ${exam}-${topic}`,
      summary: opts.summary ?? "Short crisp English card summary.",
      difficulty: "B1",
      durationSec: 132.5,
      status: opts.status ?? "draft",
    }),
  );
  writeFileSync(
    join(dir, "section.json"),
    JSON.stringify({
      sentences: [
        { index: 0, text: "First sentence.", start: 0, end: 5 },
        { index: 1, text: "Second sentence.", start: 5, end: 11 },
      ],
    }),
  );
  writeFileSync(
    join(dir, "questions.json"),
    JSON.stringify([
      {
        stem: "What happened first?",
        options: ["A opt", "B opt", "C opt"],
        answer: 1,
        evidenceIndex: 0,
        phrase: "First sentence",
        explanation: "第一句明确说明。",
      },
    ]),
  );
  writeFileSync(join(dir, "audio.mp3"), Buffer.from("0123456789abcdef"));
}

describe("server/daily", () => {
  it("falls back to latest draft day when no approved day exists and prefers approved <= today", () => {
    const root = mkdtempSync(join(tmpdir(), "dicta-daily-api-"));
    try {
      seedSlot(root, "2026-12-24", "cet4", "campus", { summary: "Campus garden transforms unused corner." });
      const fallback = getTodayDailyList(root, "cet4", "2026-12-22");
      expect(fallback.day).toBe("2026-12-24");
      expect(fallback.approved).toBe(false);
      expect(fallback.items).toHaveLength(1);
      expect(fallback.items[0]?.summary).toBe("Campus garden transforms unused corner.");

      // Add approved manifest for 2026-12-22
      seedSlot(root, "2026-12-22", "cet4", "tech", { status: "approved", summary: "Approved tech summary." });
      writeFileSync(
        join(root, "2026-12-22", "approved.json"),
        JSON.stringify({
          day: "2026-12-22",
          items: [
            {
              day: "2026-12-22",
              exam: "cet4",
              topic: "tech",
              title: "Approved Tech",
              summary: "Approved tech summary.",
              difficulty: "B1",
              durationSec: 125,
              status: "approved",
            },
          ],
        }),
      );
      const approved = getTodayDailyList(root, "cet4", "2026-12-22");
      expect(approved.day).toBe("2026-12-22");
      expect(approved.approved).toBe(true);
      expect(approved.items[0]?.topic).toBe("tech");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("loads material detail and supports byte-range audio slicing", () => {
    const root = mkdtempSync(join(tmpdir(), "dicta-daily-detail-"));
    try {
      seedSlot(root, "2026-12-24", "ielts", "nature");
      const detail = getDailyMaterialDetail(root, "2026-12-24", "ielts", "nature");
      expect(detail.audioUrl).toBe("/api/daily/2026-12-24/ielts/nature/audio");
      expect(detail.sentences).toHaveLength(2);
      expect(detail.questions).toHaveLength(1);

      const full = readDailyAudio(root, "2026-12-24", "ielts", "nature");
      expect(full.status).toBe(200);
      expect(full.totalSize).toBe(16);

      const partial = readDailyAudio(root, "2026-12-24", "ielts", "nature", "bytes=2-5");
      expect(partial.status).toBe(206);
      expect(partial.bytes.toString()).toBe("2345");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
