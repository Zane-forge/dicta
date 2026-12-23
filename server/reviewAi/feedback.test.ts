import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { loadConfig } from "../config.ts";
import { openDb } from "../db.ts";
import { runMigrations } from "../migrate.ts";
import {
  listAdminReviewAiFeedback,
  ReviewAiFeedbackRateLimiter,
  submitReviewAiFeedback,
} from "./feedback.ts";

describe("reviewAi feedback & admin eval", () => {
  it("supports guest/user copy, mutually exclusive like/dislike, clear, and admin filters", () => {
    const root = mkdtempSync(join(tmpdir(), "dicta-raf-"));
    try {
      const config = loadConfig({ DB_PATH: join(root, "test.sqlite") });
      const db = openDb(config.dbPath);
      runMigrations(db, config.pointsPolicy);
      const limiter = new ReviewAiFeedbackRateLimiter(60);
      const t0 = Date.parse("2026-12-23T09:30:00+08:00");

      // 1. 游客对预制讲解点赞 + 复制
      const guestLike = submitReviewAiFeedback(
        db,
        {
          action: "like",
          turnKey: "s1:t1",
          lessonId: "cet4y202606-t1s1-q1-2",
          questionNumber: 1,
          assistant: "juanjuan",
          replyKind: "guided_question",
          userQuery: "这道题应该怎么听？",
          assistantAnswer: "先抓 $1,000 bill...",
        },
        { userId: null, ip: "127.0.0.1", now: t0, limiter },
      );
      expect(guestLike.ok).toBe(true);

      submitReviewAiFeedback(
        db,
        {
          action: "copy",
          turnKey: "s1:t1",
          lessonId: "cet4y202606-t1s1-q1-2",
          questionNumber: 1,
          assistant: "juanjuan",
          replyKind: "guided_question",
          userQuery: "这道题应该怎么听？",
          assistantAnswer: "先抓 $1,000 bill...",
        },
        { userId: null, ip: "127.0.0.1", now: t0 + 1000, limiter },
      );

      // 2. 同一条回复从点赞改为点踩（互斥更新，不产生重复投票）
      submitReviewAiFeedback(
        db,
        {
          action: "dislike",
          turnKey: "s1:t1",
          lessonId: "cet4y202606-t1s1-q1-2",
          questionNumber: 1,
          assistant: "juanjuan",
          replyKind: "guided_question",
          userQuery: "这道题应该怎么听？",
          assistantAnswer: "先抓 $1,000 bill...",
        },
        { userId: null, ip: "127.0.0.1", now: t0 + 2000, limiter },
      );

      // 3. 另一条大模型实时回答点赞（带划词引用）
      submitReviewAiFeedback(
        db,
        {
          action: "like",
          turnKey: "s1:t2",
          lessonId: "cet4y202606-t1s1-q1-2",
          questionNumber: 1,
          assistant: "bobo",
          replyKind: "remote_ai",
          quoteText: "virtual buffet",
          userQuery: "这个词什么意思？",
          assistantAnswer: "这里比喻点了一整桌外卖～🐱✨",
        },
        { userId: null, ip: "127.0.0.1", now: t0 + 3000, limiter },
      );

      const all = listAdminReviewAiFeedback(db, new URLSearchParams());
      expect(all.summary.likes).toBe(1);
      expect(all.summary.dislikes).toBe(1);
      expect(all.summary.copies).toBe(1);
      expect(all.summary.totalVotes).toBe(2);
      expect(all.summary.likeRate).toBe(50);
      expect(all.summary.aiCount).toBe(1);
      expect(all.summary.presetCount).toBe(2);
      expect(all.items).toHaveLength(3);

      // 按来源筛选：只看大模型实时回答
      const aiOnly = listAdminReviewAiFeedback(db, new URLSearchParams("source=ai"));
      expect(aiOnly.items).toHaveLength(1);
      expect(aiOnly.items[0].replyKind).toBe("remote_ai");
      expect(aiOnly.items[0].quoteText).toBe("virtual buffet");

      // 取消点踩
      submitReviewAiFeedback(
        db,
        {
          action: "clear",
          turnKey: "s1:t1",
          lessonId: "cet4y202606-t1s1-q1-2",
          questionNumber: 1,
          assistant: "juanjuan",
          replyKind: "guided_question",
          userQuery: "这道题应该怎么听？",
          assistantAnswer: "先抓 $1,000 bill...",
        },
        { userId: null, ip: "127.0.0.1", now: t0 + 4000, limiter },
      );
      const afterClear = listAdminReviewAiFeedback(db, new URLSearchParams());
      expect(afterClear.summary.likes).toBe(1);
      expect(afterClear.summary.dislikes).toBe(0);
      expect(afterClear.summary.copies).toBe(1);
      expect(afterClear.summary.likeRate).toBe(100);
      db.close();
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
