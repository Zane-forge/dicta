import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { openDb } from "./db.ts";
import { adoptFeedback, FeedbackRateLimiter, submitFeedback, verifyFeedbackAdminToken } from "./feedback.ts";
import { runMigrations } from "./migrate.ts";
import { getPointBalance } from "./points.ts";

const TINY_PNG_BASE64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
const TINY_PNG_DATA_URL = `data:image/png;base64,${TINY_PNG_BASE64}`;

describe("feedback submission and +100 points adoption", () => {
  const dirs: string[] = [];

  function makeEnv() {
    const dir = mkdtempSync(join(tmpdir(), "dicta-feedback-"));
    dirs.push(dir);
    const db = openDb(join(dir, "test.sqlite"));
    runMigrations(db);
    return { db, feedbackDir: join(dir, "feedback") };
  }

  afterEach(() => {
    while (dirs.length) {
      const dir = dirs.pop();
      if (dir) rmSync(dir, { recursive: true, force: true });
    }
  });

  it("saves guest feedback without image and rejects invalid inputs", () => {
    const { db, feedbackDir } = makeEnv();
    try {
      const created = submitFeedback(
        db,
        { feedbackDir },
        { category: "feature", content: "  希望增加错词导出功能  ", pagePath: "#/", exam: "ielts" },
        { userId: null, now: 1_700_000_000_000 },
      );
      expect(created.status).toBe("pending");
      expect(created.hasImage).toBe(false);
      expect(created.rewardEligible).toBe(false);
      expect(created.rewardPoints).toBe(0);

      const row = db.prepare("SELECT * FROM user_feedback WHERE id=?").get(created.id);
      expect(row?.user_id).toBeNull();
      expect(row?.category).toBe("feature");
      expect(row?.content).toBe("希望增加错词导出功能");
      expect(row?.page_path).toBe("#/");

      expect(() =>
        submitFeedback(db, { feedbackDir }, { category: "invalid", content: "hi" }, { userId: null, now: 1 }),
      ).toThrow(/分类无效/);
      expect(() =>
        submitFeedback(db, { feedbackDir }, { category: "feature", content: "   " }, { userId: null, now: 1 }),
      ).toThrow(/请填写反馈内容/);
    } finally {
      db.close();
    }
  });

  it("stores PNG screenshot and grants +100 points idempotently on adopt", () => {
    const { db, feedbackDir } = makeEnv();
    try {
      const now = 1_700_000_000_000;
      db.prepare(
        `INSERT INTO users(id, phone, nickname, avatar_id, terms_version, privacy_version, agreed_at, created_at, updated_at)
         VALUES('u1', '13800138000', '用户1', 'avatar-1', 'v1', 'v1', ?, ?, ?)`,
      ).run(now, now, now);

      const created = submitFeedback(
        db,
        { feedbackDir },
        { category: "content", content: "剑20 T1S2 第8句音频偏早", imageDataUrl: TINY_PNG_DATA_URL },
        { userId: "u1", now },
      );
      expect(created.hasImage).toBe(true);
      expect(created.rewardEligible).toBe(true);
      expect(created.rewardPoints).toBe(100);

      const row = db.prepare("SELECT image_file FROM user_feedback WHERE id=?").get(created.id);
      expect(typeof row?.image_file).toBe("string");
      expect(existsSync(join(feedbackDir, String(row?.image_file)))).toBe(true);

      const firstAdopt = adoptFeedback(db, created.id, now + 1000);
      expect(firstAdopt.status).toBe("adopted");
      expect(firstAdopt.pointsAwarded).toBe(100);
      expect(firstAdopt.newlyGranted).toBe(100);
      expect(firstAdopt.balance).toBe(100);
      expect(getPointBalance(db, "u1")).toBe(100);

      // Adopting again must be idempotent and never double-grant points.
      const secondAdopt = adoptFeedback(db, created.id, now + 2000);
      expect(secondAdopt.newlyGranted).toBe(0);
      expect(secondAdopt.pointsAwarded).toBe(100);
      expect(secondAdopt.balance).toBe(100);
    } finally {
      db.close();
    }
  });

  it("enforces feedback rate limit and screenshot storage cap", () => {
    const { db, feedbackDir } = makeEnv();
    try {
      const limiter = new FeedbackRateLimiter({ perHour: 2, perDay: 5 });
      const now = 1_700_000_000_000;
      const first = submitFeedback(
        db,
        { feedbackDir, feedbackMaxStorageBytes: 100 },
        { category: "experience", content: "第一条带图反馈", imageDataUrl: TINY_PNG_DATA_URL },
        { userId: null, ip: "1.2.3.4", now, rateLimiter: limiter },
      );
      expect(first.hasImage).toBe(true);

      // TINY_PNG is 67 bytes; a second screenshot exceeds the 100-byte storage cap.
      expect(() =>
        submitFeedback(
          db,
          { feedbackDir, feedbackMaxStorageBytes: 100 },
          { category: "experience", content: "第二条带图反馈", imageDataUrl: TINY_PNG_DATA_URL },
          { userId: null, ip: "1.2.3.4", now: now + 1000, rateLimiter: limiter },
        ),
      ).toThrow(/存储空间已满/);

      // Text-only feedback still succeeds after storage cap is hit (for a fresh IP within rate limit).
      const textOnly = submitFeedback(
        db,
        { feedbackDir, feedbackMaxStorageBytes: 100 },
        { category: "experience", content: "纯文字反馈仍可提交" },
        { userId: null, ip: "5.6.7.8", now: now + 2000, rateLimiter: limiter },
      );
      expect(textOnly.hasImage).toBe(false);

      // Hourly rate limit blocks the 3rd submission from 1.2.3.4.
      expect(() =>
        submitFeedback(
          db,
          { feedbackDir },
          { category: "experience", content: "超过频控" },
          { userId: null, ip: "1.2.3.4", now: now + 3000, rateLimiter: limiter },
        ),
      ).toThrow(/过于频繁/);
    } finally {
      db.close();
    }
  });

  it("verifies bearer admin token safely", () => {
    expect(verifyFeedbackAdminToken("Bearer secret-123", "secret-123")).toBe(true);
    expect(verifyFeedbackAdminToken("Bearer wrong", "secret-123")).toBe(false);
    expect(verifyFeedbackAdminToken(undefined, "secret-123")).toBe(false);
    expect(verifyFeedbackAdminToken("Bearer secret-123", "")).toBe(false);
  });
});
