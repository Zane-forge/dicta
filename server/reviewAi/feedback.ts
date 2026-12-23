import { randomBytes } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { immediate } from "../db.ts";
import { HttpError } from "../errors.ts";

export type ReviewAiFeedbackAction = "copy" | "like" | "dislike" | "clear";
export type ReviewAiFeedbackReplyKind =
  | "guided_passage"
  | "guided_question"
  | "remote_ai"
  | "offline_search";

const VALID_ACTIONS = new Set<ReviewAiFeedbackAction>(["copy", "like", "dislike", "clear"]);
const VALID_KINDS = new Set<ReviewAiFeedbackReplyKind>([
  "guided_passage",
  "guided_question",
  "remote_ai",
  "offline_search",
]);

function maskPhone(phone: string): string {
  return phone.length >= 7 ? `${phone.slice(0, 3)}****${phone.slice(-4)}` : phone;
}

function trimClamp(value: unknown, maxLen: number): string {
  if (typeof value !== "string") return "";
  return [...value.trim()].slice(0, maxLen).join("");
}

export class ReviewAiFeedbackRateLimiter {
  private readonly hits = new Map<string, number[]>();
  private readonly perMinute: number;

  constructor(perMinute: number = 60) {
    this.perMinute = perMinute;
  }

  consume(key: string, now: number): void {
    const cutoff = now - 60_000;
    const recent = (this.hits.get(key) ?? []).filter((ts) => ts > cutoff);
    if (recent.length >= this.perMinute) {
      this.hits.set(key, recent);
      throw new HttpError(429, "REVIEW_AI_FEEDBACK_RATE_LIMITED", "操作过于频繁，请稍后再试");
    }
    recent.push(now);
    this.hits.set(key, recent);
  }
}

export function submitReviewAiFeedback(
  db: DatabaseSync,
  body: Record<string, unknown>,
  ctx: {
    userId: string | null;
    ip: string;
    now: number;
    limiter: ReviewAiFeedbackRateLimiter;
  },
) {
  const action = typeof body.action === "string" ? (body.action as ReviewAiFeedbackAction) : "";
  if (!VALID_ACTIONS.has(action as ReviewAiFeedbackAction)) {
    throw new HttpError(400, "INVALID_FEEDBACK_ACTION", "不支持的反馈操作");
  }

  const turnKey = trimClamp(body.turnKey, 120);
  const lessonId = trimClamp(body.lessonId, 80);
  const questionNumber = Number(body.questionNumber);
  const assistant = body.assistant === "bobo" ? "bobo" : body.assistant === "juanjuan" ? "juanjuan" : "";
  const replyKind = typeof body.replyKind === "string" ? (body.replyKind as ReviewAiFeedbackReplyKind) : "";
  const quoteText = trimClamp(body.quoteText, 400) || null;
  const userQuery = trimClamp(body.userQuery, 500);
  const assistantAnswer = trimClamp(body.assistantAnswer, 4000);

  if (
    !turnKey ||
    !/^[a-zA-Z0-9_-]+$/.test(lessonId) ||
    !Number.isSafeInteger(questionNumber) ||
    questionNumber < 1 ||
    !assistant ||
    !VALID_KINDS.has(replyKind as ReviewAiFeedbackReplyKind) ||
    !userQuery ||
    !assistantAnswer
  ) {
    throw new HttpError(400, "INVALID_REVIEW_AI_FEEDBACK", "搭子回答反馈参数不完整或无效");
  }

  const rateKey = ctx.userId ? `user:${ctx.userId}` : `ip:${ctx.ip || "unknown"}`;
  ctx.limiter.consume(rateKey, ctx.now);

  // 用 actor 前缀隔离 turn_key，防止不同人意外互相覆盖
  const scopedTurnKey = `${ctx.userId ? `u:${ctx.userId}` : `g:${ctx.ip || "anon"}`}:${turnKey}`;

  return immediate(db, () => {
    if (action === "clear") {
      db.prepare(
        `DELETE FROM review_ai_feedback WHERE turn_key = ? AND action IN ('like', 'dislike')`,
      ).run(scopedTurnKey);
      return { ok: true, action: "clear" as const };
    }

    if (action === "like" || action === "dislike") {
      const existing = db
        .prepare(
          `SELECT id FROM review_ai_feedback WHERE turn_key = ? AND action IN ('like', 'dislike') LIMIT 1`,
        )
        .get(scopedTurnKey) as { id?: string } | undefined;

      if (existing?.id) {
        db.prepare(
          `UPDATE review_ai_feedback
           SET action = ?, quote_text = ?, user_query = ?, assistant_answer = ?, updated_at = ?
           WHERE id = ?`,
        ).run(action, quoteText, userQuery, assistantAnswer, ctx.now, existing.id);
        return { ok: true, id: existing.id, action };
      }
    }

    const id = `raf_${randomBytes(12).toString("hex")}`;
    db.prepare(
      `INSERT INTO review_ai_feedback(
        id, user_id, turn_key, action, lesson_id, question_number, assistant, reply_kind,
        quote_text, user_query, assistant_answer, client_ip, created_at, updated_at
      ) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    ).run(
      id,
      ctx.userId || null,
      scopedTurnKey,
      action,
      lessonId,
      questionNumber,
      assistant,
      replyKind,
      quoteText,
      userQuery,
      assistantAnswer,
      ctx.ip || null,
      ctx.now,
      ctx.now,
    );
    return { ok: true, id, action };
  });
}

export interface AdminReviewAiFeedbackSummary {
  likes: number;
  dislikes: number;
  copies: number;
  totalVotes: number;
  likeRate: number | null;
  aiCount: number;
  presetCount: number;
}

export interface AdminReviewAiFeedbackItem {
  id: string;
  action: "copy" | "like" | "dislike";
  lessonId: string;
  questionNumber: number;
  assistant: "juanjuan" | "bobo";
  replyKind: ReviewAiFeedbackReplyKind;
  quoteText: string | null;
  userQuery: string;
  assistantAnswer: string;
  user: { id: string; nickname: string; phoneMasked: string } | null;
  createdAt: string;
  updatedAt: string;
}

export interface AdminReviewAiFeedbackListResponse {
  summary: AdminReviewAiFeedbackSummary;
  items: AdminReviewAiFeedbackItem[];
  total: number;
  hasMore: boolean;
}

export function listAdminReviewAiFeedback(
  db: DatabaseSync,
  params: URLSearchParams,
): AdminReviewAiFeedbackListResponse {
  const rawAction = params.get("action") ?? "all";
  const actionFilter =
    rawAction === "like" || rawAction === "dislike" || rawAction === "copy" ? rawAction : "all";

  const rawSource = params.get("source") ?? "all";
  const sourceFilter = rawSource === "ai" || rawSource === "preset" ? rawSource : "all";

  const rawLimit = Number(params.get("limit") ?? 50);
  const limit = Number.isFinite(rawLimit) ? Math.max(1, Math.min(100, Math.trunc(rawLimit))) : 50;
  const rawOffset = Number(params.get("offset") ?? 0);
  const offset = Number.isFinite(rawOffset) ? Math.max(0, Math.trunc(rawOffset)) : 0;

  const agg = db
    .prepare(
      `SELECT
        COALESCE(SUM(CASE WHEN action = 'like' THEN 1 ELSE 0 END), 0) AS likes,
        COALESCE(SUM(CASE WHEN action = 'dislike' THEN 1 ELSE 0 END), 0) AS dislikes,
        COALESCE(SUM(CASE WHEN action = 'copy' THEN 1 ELSE 0 END), 0) AS copies,
        COALESCE(SUM(CASE WHEN reply_kind = 'remote_ai' THEN 1 ELSE 0 END), 0) AS ai_count,
        COALESCE(SUM(CASE WHEN reply_kind != 'remote_ai' THEN 1 ELSE 0 END), 0) AS preset_count
      FROM review_ai_feedback`,
    )
    .get() as Record<string, number>;

  const likes = Number(agg?.likes ?? 0);
  const dislikes = Number(agg?.dislikes ?? 0);
  const copies = Number(agg?.copies ?? 0);
  const totalVotes = likes + dislikes;
  const likeRate = totalVotes > 0 ? Math.round((likes / totalVotes) * 1000) / 10 : null;

  const where: string[] = [];
  const bind: (string | number)[] = [];
  if (actionFilter !== "all") {
    where.push("f.action = ?");
    bind.push(actionFilter);
  }
  if (sourceFilter === "ai") {
    where.push("f.reply_kind = 'remote_ai'");
  } else if (sourceFilter === "preset") {
    where.push("f.reply_kind != 'remote_ai'");
  }
  const whereSql = where.length > 0 ? `WHERE ${where.join(" AND ")}` : "";

  const countRow = db
    .prepare(`SELECT COUNT(*) AS cnt FROM review_ai_feedback f ${whereSql}`)
    .get(...bind) as { cnt?: number };
  const total = Number(countRow?.cnt ?? 0);

  const rows = db
    .prepare(
      `SELECT
        f.id, f.action, f.lesson_id, f.question_number, f.assistant, f.reply_kind,
        f.quote_text, f.user_query, f.assistant_answer, f.created_at, f.updated_at,
        u.id AS u_id, u.nickname AS u_nickname, u.phone AS u_phone
      FROM review_ai_feedback f
      LEFT JOIN users u ON u.id = f.user_id
      ${whereSql}
      ORDER BY f.updated_at DESC, f.created_at DESC
      LIMIT ? OFFSET ?`,
    )
    .all(...bind, limit, offset) as Array<Record<string, unknown>>;

  const items: AdminReviewAiFeedbackItem[] = rows.map((row) => ({
    id: String(row.id),
    action: row.action as "copy" | "like" | "dislike",
    lessonId: String(row.lesson_id),
    questionNumber: Number(row.question_number),
    assistant: row.assistant as "juanjuan" | "bobo",
    replyKind: row.reply_kind as ReviewAiFeedbackReplyKind,
    quoteText: row.quote_text ? String(row.quote_text) : null,
    userQuery: String(row.user_query),
    assistantAnswer: String(row.assistant_answer),
    user: row.u_id
      ? {
          id: String(row.u_id),
          nickname: String(row.u_nickname ?? ""),
          phoneMasked: maskPhone(String(row.u_phone ?? "")),
        }
      : null,
    createdAt: new Date(Number(row.created_at)).toISOString(),
    updatedAt: new Date(Number(row.updated_at)).toISOString(),
  }));

  return {
    summary: {
      likes,
      dislikes,
      copies,
      totalVotes,
      likeRate,
      aiCount: Number(agg?.ai_count ?? 0),
      presetCount: Number(agg?.preset_count ?? 0),
    },
    items,
    total,
    hasMore: offset + items.length < total,
  };
}
