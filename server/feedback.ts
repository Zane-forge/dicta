import { randomBytes, timingSafeEqual } from "node:crypto";
import { mkdirSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { DatabaseSync } from "node:sqlite";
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
const DATA_URL_RE = /^data:image\/(?:png|jpeg|jpg|webp);base64,([A-Za-z0-9+/=]+)$/;
const PNG_SIGNATURE = Buffer.from("89504e470d0a1a0a", "hex");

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
  config: Pick<Config, "feedbackDir">,
  body: Record<string, unknown>,
  ctx: { userId: string | null; now: number },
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

  const id = `fb_${randomBytes(12).toString("hex")}`;
  let imageFile: string | null = null;
  let imagePath: string | null = null;

  if (image) {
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

  return {
    id,
    status: "pending" as const,
    hasImage: imageFile !== null,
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

    const userId = row.user_id ? String(row.user_id) : null;
    let granted = 0;
    let balance: number | null = null;

    if (userId) {
      const award = grantFeedbackAdoptedPoints(db, userId, feedbackId, now, policy);
      granted = award.granted;
      balance = award.balance;
    }

    const totalAwarded = Number(row.points_awarded) + granted;
    db.prepare("UPDATE user_feedback SET status='adopted', points_awarded=?, reviewed_at=? WHERE id=?")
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
