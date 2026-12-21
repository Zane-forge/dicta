import { randomBytes, timingSafeEqual } from "node:crypto";
import { constants, mkdirSync, readdirSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { lstat, open, realpath } from "node:fs/promises";
import { shanghaiDay } from "../src/lib/calendar.ts";
import { join, resolve } from "node:path";
import type { DatabaseSync, SQLOutputValue } from "node:sqlite";
import { DEFAULT_POINT_POLICY, type PointPolicy } from "../src/lib/points/rules.ts";
import { iso } from "./auth.ts";
import type { Config } from "./config.ts";
import { immediate } from "./db.ts";
import { HttpError } from "./errors.ts";
import { grantFeedbackAdoptedPoints } from "./points.ts";

const VALID_CATEGORIES = new Set(["feature", "content", "experience"] as const);
type FeedbackCategory = "feature" | "content" | "experience";

const MAX_CONTENT_CHARS = 1000;
const MAX_IMAGE_BYTES = 2 * 1024 * 1024;
export const DEFAULT_FEEDBACK_MAX_STORAGE_BYTES = 200 * 1024 * 1024;
const DATA_URL_RE = /^data:image\/(?:png|jpeg|jpg|webp);base64,([A-Za-z0-9+/=]+)$/;
const PNG_SIGNATURE = Buffer.from("89504e470d0a1a0a", "hex");
const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

export class FeedbackRateLimiter {
  private readonly perHour: number;
  private readonly perDay: number;
  private readonly hits = new Map<string, number[]>();

  constructor(options: { perHour: number; perDay: number }) {
    this.perHour = options.perHour;
    this.perDay = options.perDay;
  }

  checkAndRecord(key: string, now: number): void {
    const dayCutoff = now - DAY_MS;
    const hourCutoff = now - HOUR_MS;
    const recent = (this.hits.get(key) ?? []).filter((ts) => ts > dayCutoff);
    const inHour = recent.filter((ts) => ts > hourCutoff);

    if (inHour.length >= this.perHour) {
      const retryAfterSeconds = Math.max(1, Math.ceil((inHour[0] + HOUR_MS - now) / 1000));
      this.hits.set(key, recent);
      throw new HttpError(429, "FEEDBACK_RATE_LIMITED", "提交反馈过于频繁，请稍后再试", { retryAfterSeconds });
    }
    if (recent.length >= this.perDay) {
      const retryAfterSeconds = Math.max(1, Math.ceil((recent[0] + DAY_MS - now) / 1000));
      this.hits.set(key, recent);
      throw new HttpError(429, "FEEDBACK_RATE_LIMITED", "今日提交反馈次数已达上限，请明天再试", { retryAfterSeconds });
    }
    recent.push(now);
    this.hits.set(key, recent);
  }
}

function measureDirBytes(dir: string): number {
  let total = 0;
  let entries: string[];
  try {
    entries = readdirSync(dir);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return 0;
    throw err;
  }
  for (const name of entries) {
    try {
      const stat = statSync(join(dir, name));
      if (stat.isFile()) total += stat.size;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "ENOENT") throw err;
    }
  }
  return total;
}

function detectImageExtension(bytes: Buffer): "png" | "jpg" | "webp" {
  if (!bytes.length) throw new HttpError(400, "INVALID_FEEDBACK_IMAGE", "请选择有效图片");
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "jpg";
  if (bytes.subarray(0, 8).equals(PNG_SIGNATURE)) return "png";
  if (bytes.toString("latin1", 0, 4) === "RIFF" && bytes.toString("latin1", 8, 12) === "WEBP") return "webp";
  throw new HttpError(400, "INVALID_FEEDBACK_IMAGE", "仅支持 PNG、JPG、WebP 格式图片");
}

function parseOptionalShortText(value: unknown, maxLen: number): string | null {
  if (value === undefined || value === null || value === "") return null;
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  return [...trimmed].slice(0, maxLen).join("");
}

function decodeImageDataUrl(raw: unknown): { bytes: Buffer; ext: "png" | "jpg" | "webp" } | null {
  if (raw === undefined || raw === null || raw === "") return null;
  if (typeof raw !== "string") throw new HttpError(400, "INVALID_FEEDBACK_IMAGE", "截图格式无效");
  const match = DATA_URL_RE.exec(raw.trim());
  if (!match) throw new HttpError(400, "INVALID_FEEDBACK_IMAGE", "仅支持 PNG、JPG、WebP 格式图片");
  const bytes = Buffer.from(match[1], "base64");
  if (bytes.length > MAX_IMAGE_BYTES) {
    throw new HttpError(413, "FEEDBACK_IMAGE_TOO_LARGE", "截图不能超过 2MB");
  }
  return { bytes, ext: detectImageExtension(bytes) };
}

function removeFileQuietly(filePath: string) {
  try {
    unlinkSync(filePath);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== "ENOENT") throw err;
  }
}

export function submitFeedback(
  db: DatabaseSync,
  config: Pick<Config, "feedbackDir"> & Partial<Pick<Config, "feedbackMaxStorageBytes" | "pointsPolicy">>,
  body: Record<string, unknown>,
  ctx: { userId: string | null; now: number; ip?: string; rateLimiter?: FeedbackRateLimiter },
) {
  const category = body.category;
  if (typeof category !== "string" || !VALID_CATEGORIES.has(category as FeedbackCategory)) {
    throw new HttpError(400, "INVALID_FEEDBACK_CATEGORY", "反馈分类无效");
  }

  if (typeof body.content !== "string") {
    throw new HttpError(400, "INVALID_FEEDBACK_CONTENT", "请填写反馈内容");
  }
  const content = body.content.trim();
  const charCount = [...content].length;
  if (charCount === 0) {
    throw new HttpError(400, "INVALID_FEEDBACK_CONTENT", "请填写反馈内容");
  }
  if (charCount > MAX_CONTENT_CHARS) {
    throw new HttpError(400, "FEEDBACK_CONTENT_TOO_LONG", `反馈内容不能超过 ${MAX_CONTENT_CHARS} 字`);
  }

  const image = decodeImageDataUrl(body.imageDataUrl);
  const pagePath = parseOptionalShortText(body.pagePath, 200);
  const exam = parseOptionalShortText(body.exam, 20);
  const visualMode = parseOptionalShortText(body.visualMode, 20);
  const appearance = parseOptionalShortText(body.appearance, 20);

  if (ctx.rateLimiter) {
    const limitKey = ctx.userId ? `user:${ctx.userId}` : `ip:${ctx.ip || "unknown"}`;
    ctx.rateLimiter.checkAndRecord(limitKey, ctx.now);
  }

  const id = `fb_${randomBytes(12).toString("hex")}`;
  let imageFile: string | null = null;
  let imagePath: string | null = null;

  if (image) {
    const maxStorageBytes = config.feedbackMaxStorageBytes ?? DEFAULT_FEEDBACK_MAX_STORAGE_BYTES;
    const usedBytes = measureDirBytes(config.feedbackDir);
    if (usedBytes + image.bytes.length > maxStorageBytes) {
      throw new HttpError(503, "FEEDBACK_STORAGE_FULL", "反馈截图存储空间已满，请去掉截图后提交或稍后再试");
    }
    imageFile = `${randomBytes(16).toString("hex")}.${image.ext}`;
    mkdirSync(config.feedbackDir, { recursive: true, mode: 0o700 });
    imagePath = join(config.feedbackDir, imageFile);
    writeFileSync(imagePath, image.bytes, { flag: "wx", mode: 0o600 });
  }

  try {
    immediate(db, () => {
      db.prepare(
        `INSERT INTO user_feedback(
          id, user_id, category, content, image_file,
          page_path, exam, visual_mode, appearance, status, points_awarded, created_at
        ) VALUES(?,?,?,?,?,?,?,?,?,'pending',0,?)`,
      ).run(id, ctx.userId, category, content, imageFile, pagePath, exam, visualMode, appearance, ctx.now);
    });
  } catch (err) {
    if (imagePath) removeFileQuietly(imagePath);
    throw err;
  }

  const policy = config.pointsPolicy ?? DEFAULT_POINT_POLICY;
  const rewardEligible = ctx.userId !== null;
  return {
    id,
    status: "pending" as const,
    hasImage: imageFile !== null,
    rewardEligible,
    rewardPoints: rewardEligible ? policy.feedbackAdoptedBonus : 0,
    createdAt: iso(ctx.now),
  };
}

export function verifyFeedbackAdminToken(authHeader: string | undefined, expectedToken: string): boolean {
  if (!expectedToken || !authHeader) return false;
  const match = /^Bearer\s+(.+)$/i.exec(authHeader.trim());
  if (!match) return false;
  const provided = Buffer.from(match[1], "utf8");
  const expected = Buffer.from(expectedToken, "utf8");
  if (provided.length !== expected.length) return false;
  return timingSafeEqual(provided, expected);
}

/** 审核采纳一条用户反馈；如反馈关联了登录账号，则在事务内幂等发放 +100 积分。 */
export function adoptFeedback(
  db: DatabaseSync,
  feedbackId: string,
  now: number,
  policy: PointPolicy = DEFAULT_POINT_POLICY,
) {
  if (!feedbackId || typeof feedbackId !== "string") {
    throw new HttpError(400, "INVALID_FEEDBACK_ID", "反馈编号无效");
  }
  return immediate(db, () => {
    const row = db
      .prepare("SELECT id, user_id, status, points_awarded FROM user_feedback WHERE id=?")
      .get(feedbackId);
    if (!row) throw new HttpError(404, "FEEDBACK_NOT_FOUND", "未找到该条反馈");
    if (row.status === "dismissed") {
      throw new HttpError(409, "FEEDBACK_ALREADY_DISMISSED", "已忽略的反馈不能直接判定有效");
    }

    const userId = row.user_id ? String(row.user_id) : null;
    let granted = 0;
    let balance: number | null = null;

    if (userId) {
      const award = grantFeedbackAdoptedPoints(db, userId, feedbackId, now, policy);
      granted = award.granted;
      balance = award.balance;
    }

    const totalAwarded = Number(row.points_awarded) + granted;
    db.prepare("UPDATE user_feedback SET status='adopted', points_awarded=?, reviewed_at=COALESCE(reviewed_at, ?) WHERE id=?")
      .run(totalAwarded, now, feedbackId);

    return {
      id: feedbackId,
      status: "adopted" as const,
      userId,
      pointsAwarded: totalAwarded,
      newlyGranted: granted,
      balance,
    };
  });
}

const feedbackSelect = `SELECT f.id, f.category, f.content, f.status, f.image_file,
  f.user_id, u.nickname, substr(u.phone,1,3)||'****'||substr(u.phone,-4) AS masked_phone,
  f.page_path, f.exam, f.visual_mode, f.appearance, f.points_awarded, f.reviewed_at, f.created_at
  FROM user_feedback f LEFT JOIN users u ON u.id=f.user_id`;

function feedbackItem(row: Record<string, SQLOutputValue>) {
  return {
    id: String(row.id),
    category: row.category as FeedbackCategory,
    content: String(row.content),
    status: String(row.status),
    hasImage: Boolean(row.image_file),
    user: row.user_id === null ? null : {
      id: String(row.user_id), nickname: String(row.nickname), phoneMasked: String(row.masked_phone),
    },
    pagePath: row.page_path as string | null,
    exam: row.exam as string | null,
    visualMode: row.visual_mode as string | null,
    appearance: row.appearance as string | null,
    pointsAwarded: Number(row.points_awarded),
    reviewedAt: row.reviewed_at === null ? null : iso(row.reviewed_at),
    createdAt: iso(row.created_at),
  };
}

export type FeedbackItem = ReturnType<typeof feedbackItem>;

export function getFeedback(db: DatabaseSync, id: string) {
  const row = db.prepare(feedbackSelect + " WHERE f.id=?").get(id);
  if (!row) throw new HttpError(404, "FEEDBACK_NOT_FOUND", "未找到该条反馈");
  return feedbackItem(row);
}

export function listFeedback(
  db: DatabaseSync,
  params: URLSearchParams,
  now: number,
  policy: PointPolicy = DEFAULT_POINT_POLICY,
) {
  const invalid = () => new HttpError(400, "INVALID_QUERY", "查询参数无效");
  for (const key of params.keys()) {
    if (!["status", "category", "limit", "cursor"].includes(key) || params.getAll(key).length !== 1) throw invalid();
  }
  const status = params.get("status") ?? "all";
  const category = params.get("category") ?? "all";
  const rawLimit = params.get("limit") ?? "50";
  const limit = Number(rawLimit);
  if (!["all", "pending", "adopted", "dismissed"].includes(status) ||
      (category !== "all" && !VALID_CATEGORIES.has(category as FeedbackCategory)) ||
      !/^\d+$/.test(rawLimit) || limit < 1 || limit > 100) throw invalid();

  const filters: string[] = [];
  const args: (string | number)[] = [];
  if (status !== "all") {
    filters.push("f.status=?");
    args.push(status);
  }
  if (category !== "all") {
    filters.push("f.category=?");
    args.push(category);
  }
  const cursor = params.get("cursor");
  if (cursor !== null) {
    const match = /^(\d+)_(fb_[A-Za-z0-9_-]+)$/.exec(cursor);
    if (!match || !Number.isSafeInteger(Number(match[1]))) throw invalid();
    filters.push("(f.created_at < ? OR (f.created_at = ? AND f.id < ?))");
    args.push(Number(match[1]), Number(match[1]), match[2]);
  }

  const todayStart = Date.parse(shanghaiDay(now) + "T00:00:00+08:00");
  const summary = db.prepare(`SELECT count(*) AS total,
    count(*) FILTER (WHERE status='pending') AS pending,
    count(*) FILTER (WHERE status='adopted') AS adopted,
    count(*) FILTER (WHERE status='dismissed') AS dismissed,
    count(*) FILTER (WHERE created_at >= ?) AS today FROM user_feedback`).get(todayStart)!;
  const where = filters.length ? " WHERE " + filters.join(" AND ") : "";
  const rows = db.prepare(feedbackSelect + where + " ORDER BY f.created_at DESC, f.id DESC LIMIT ?")
    .all(...args, limit + 1);
  const last = rows[limit - 1];
  return {
    summary, items: rows.slice(0, limit).map(feedbackItem),
    nextCursor: rows.length > limit ? `${last.created_at}_${last.id}` : null,
    adoptBonusPoints: policy.feedbackAdoptedBonus,
  };
}

export async function readFeedbackImage(db: DatabaseSync, dir: string, id: string) {
  const missing = () => new HttpError(404, "NOT_FOUND", "反馈截图不存在");
  if (!/^fb_[A-Za-z0-9_-]+$/.test(id)) throw missing();
  const file = db.prepare("SELECT image_file FROM user_feedback WHERE id=?").get(id)?.image_file;
  const match = typeof file === "string" && /^([a-f0-9]{32})\.(png|jpg|webp)$/.exec(file);
  if (!match) throw missing();
  try {
    const absDir = resolve(dir);
    const dirStat = await lstat(absDir);
    if (dirStat.isSymbolicLink() || !dirStat.isDirectory()) throw missing();
    const realDir = await realpath(absDir);
    const candidate = join(realDir, match[0]);
    const fileStat = await lstat(candidate);
    if (fileStat.isSymbolicLink() || !fileStat.isFile()) throw missing();
    const realFile = await realpath(candidate);
    if (realFile !== candidate) throw missing();
    const handle = await open(realFile, constants.O_RDONLY | constants.O_NOFOLLOW);
    try {
      const openedStat = await handle.stat();
      if (!openedStat.isFile()) throw missing();
      const bytes = await handle.readFile();
      return { bytes, mime: match[2] === "jpg" ? "image/jpeg" : "image/" + match[2] };
    } finally {
      await handle.close();
    }
  } catch (err) {
    if (err instanceof HttpError) throw err;
    if (["ENOENT", "ENOTDIR", "ELOOP", "EISDIR"].includes((err as NodeJS.ErrnoException).code ?? "")) throw missing();
    throw err;
  }
}

export function dismissFeedback(db: DatabaseSync, id: unknown, now: number) {
  if (typeof id !== "string" || !id.trim()) throw new HttpError(400, "INVALID_FEEDBACK_ID", "反馈编号无效");
  return immediate(db, () => {
    const row = db.prepare("SELECT status, reviewed_at FROM user_feedback WHERE id=?").get(id);
    if (!row) throw new HttpError(404, "FEEDBACK_NOT_FOUND", "未找到该条反馈");
    if (row.status === "adopted") throw new HttpError(409, "FEEDBACK_ALREADY_ADOPTED", "已判定有效的反馈不能标记为忽略");
    if (row.status === "dismissed") return { id, status: "dismissed", reviewedAt: iso(row.reviewed_at) };
    db.prepare("UPDATE user_feedback SET status='dismissed', reviewed_at=? WHERE id=?").run(now, id);
    return { id, status: "dismissed", reviewedAt: iso(now) };
  });
}
