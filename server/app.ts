import { shanghaiDay } from "../src/lib/calendar.ts";
import { randomBytes } from "node:crypto";
import { mkdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createServer, type IncomingMessage } from "node:http";
import { isIP } from "node:net";
import type { DatabaseSync } from "node:sqlite";
import { emptyLearningSnapshot, sanitizeLearningSnapshot, type LearningSnapshot } from "../src/lib/sync/snapshot.ts";
import { smsAuth, profile, hash, iso } from "./auth.ts";
import { immediate } from "./db.ts";
import { HttpError } from "./errors.ts";
import { adoptFeedback, dismissFeedback, getFeedback, listFeedback, readFeedbackImage, FeedbackRateLimiter, submitFeedback, verifyFeedbackAdminToken } from "./feedback.ts";
import { notifyNewFeedback, type FeedbackNotifier } from "./notify/feishu.ts";
import {
  createFeishuAppNotifier,
  notifyDailyAiReviewResult,
  notifyDailyEditionReady,
  syncFeishuDailyApprovalCard,
  syncFeishuFeedbackCard,
} from "./notify/feishuApp.ts";
import { getPointsOverview, recordCheckInAndAwardPoints } from "./points.ts";
import { handleDialogueRoute } from "./dialogue/routes.ts";
import { maybeEnqueuePrefetchForSnapshot, type DialogueWorker } from "./dialogue/queue.ts";
import { createDashScopeAsrProvider, type ShadowingAsrProvider } from "./shadowing/asr.ts";
import { ShadowingRateLimiter } from "./shadowing/rateLimit.ts";
import { getShadowingStatus, handleShadowingRoute } from "./shadowing/routes.ts";
import { createOpenAiVisionOcrProvider, type ImportOcrProvider } from "./imports/ocr.ts";
import { handleImportRoute } from "./imports/routes.ts";
import { createPythonImportRunner, type ImportJobRunner } from "./imports/runner.ts";
import { createReviewAiClient, type ReviewAiClient } from "./reviewAi/client.ts";
import {
  listAdminReviewAiFeedback,
  ReviewAiFeedbackRateLimiter,
  submitReviewAiFeedback,
} from "./reviewAi/feedback.ts";
import { ReviewAiRateLimiter } from "./reviewAi/rateLimit.ts";
import { handleReviewAiAsk } from "./reviewAi/routes.ts";
import type { Config } from "./config.ts";
import { getDailyMaterialDetail, getTodayDailyList, readDailyAudio } from "./daily.ts";
import {
  approveDailyEdition,
  getAdminDailyEditionDetail,
  listAdminDailyEditions,
} from "./dailyAdmin.ts";
import { summarizeDailyCosts } from "./dailyCost.ts";
import { appendUsageLog } from "./usageLog.ts";
import type { SmsGateway } from "./sms/pnvs.ts";

async function readBinary(req: IncomingMessage, limit: number, tooLarge = new HttpError(413, "AVATAR_TOO_LARGE", "压缩后头像不能超过 256KB")) {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    if (size > limit) {
      req.resume();
      throw tooLarge;
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks, size);
}

async function readBody(req: IncomingMessage, maxBytes = 1024 * 1024): Promise<Record<string, unknown>> {
  const bytes = await readBinary(req, maxBytes, new HttpError(413, "BODY_TOO_LARGE", "请求体超过上限"));
  try {
    const data = bytes.length ? JSON.parse(bytes.toString("utf8")) : {};
    if (data && typeof data === "object" && !Array.isArray(data)) return data;
  } catch { /* Invalid JSON and invalid body shapes share one response. */ }
  throw new HttpError(400, "INVALID_BODY", "请求体须为 JSON 对象");
}

const avatarMimes = { webp: "image/webp", png: "image/png", jpg: "image/jpeg" };
const pngSignature = Buffer.from("89504e470d0a1a0a", "hex");

function avatarExtension(bytes: Buffer) {
  if (!bytes.length) throw new HttpError(400, "INVALID_AVATAR_FILE", "请选择有效图片");
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "jpg";
  if (bytes.subarray(0, 8).equals(pngSignature)) return "png";
  if (bytes.toString("latin1", 0, 4) === "RIFF" && bytes.toString("latin1", 8, 12) === "WEBP") return "webp";
  throw new HttpError(400, "INVALID_AVATAR_FILE", "仅支持 PNG、JPG、WebP 格式图片");
}

function removeAvatar(dir: string, avatarId: unknown) {
  if (typeof avatarId !== "string") return;
  const match = /^custom:([a-f0-9]{32}\.(?:webp|png|jpg))$/.exec(avatarId);
  if (!match) return;
  try { unlinkSync(join(dir, match[1])); }
  catch (err) { if ((err as NodeJS.ErrnoException).code !== "ENOENT") throw err; }
}

function updateProfile(db: DatabaseSync, id: string, now: number, nickname?: string, avatarId?: string) {
  return immediate(db, () => {
    const old = avatarId === undefined ? undefined : db.prepare("SELECT avatar_id FROM users WHERE id=?").get(id);
    const update = db.prepare(`UPDATE users SET nickname=coalesce(?,nickname),avatar_id=coalesce(?,avatar_id),updated_at=? WHERE id=?`)
      .run(nickname ?? null, avatarId ?? null, now, id);
    if (!update.changes) throw new Error("Profile update failed");
    return old?.avatar_id;
  });
}

function csrf(req: IncomingMessage, c: Config) {
  const rejected = () => new HttpError(403, "CSRF_REJECTED", "请求来源校验失败");
  if (req.headers["x-dicta-requested-with"] !== "1") throw rejected();
  const source = req.headers.origin ?? req.headers.referer;
  if (source === undefined) return;
  let url;
  try { url = new URL(source); } catch { throw rejected(); }
  if (!["http:", "https:"].includes(url.protocol) ||
      (req.headers.origin !== undefined && url.origin !== source) ||
      !(c.allowedOrigins.length ? c.allowedOrigins.includes(url.origin) : url.host === req.headers.host)) throw rejected();
}

function remoteIp(req: IncomingMessage, trustProxy: boolean) {
  if (trustProxy) {
    for (const key of ["x-real-ip", "x-forwarded-for"]) {
      const ip = String(req.headers[key] ?? "").split(",").map(s => s.trim()).find(s => isIP(s));
      if (ip) return ip;
    }
  }
  return req.socket.remoteAddress ?? "";
}

function snapshot(db: DatabaseSync, userId: string) {
  const row = db.prepare("SELECT * FROM user_learning_data WHERE user_id=?").get(userId);
  if (!row) return { userId, revision: 0, snapshot: emptyLearningSnapshot(), updatedAt: null };
  const parsed = JSON.parse(String(row.payload_json)) as unknown;
  return {
    userId,
    revision: Number(row.revision),
    snapshot: sanitizeLearningSnapshot(parsed) ?? emptyLearningSnapshot(),
    updatedAt: iso(row.updated_at),
  };
}

function assertExpectedUser(req: IncomingMessage, actualUserId: string) {
  const expected = req.headers["x-dicta-expected-user"];
  if (typeof expected === "string" && expected.length > 0 && expected !== actualUserId) {
    throw new HttpError(409, "ACCOUNT_MISMATCH", "当前登录账号已在其他标签页切换，请同步最新账号状态");
  }
}

export function createApp(
  db: DatabaseSync,
  config: Config,
  gateway: SmsGateway,
  clock = Date.now,
  dialogueWorker?: Pick<DialogueWorker, "wake">,
  asrProvider?: ShadowingAsrProvider,
  notifier?: FeedbackNotifier,
  importOcrProvider?: ImportOcrProvider,
  importJobRunner?: ImportJobRunner,
  options: { reviewAiClient?: ReviewAiClient } = {},
) {
  const auth = smsAuth(db,config,gateway,clock);
  const feedbackNotifier = notifier ?? createFeishuAppNotifier(db, config) ??
    (config.feishuWebhookUrl ? notifyNewFeedback : undefined);
  const asr = asrProvider ?? createDashScopeAsrProvider({
    apiKey: config.dashscopeApiKey,
    model: config.dashscopeAsrModel,
    baseUrl: config.dashscopeAsrBaseUrl,
  });
  const importOcr = importOcrProvider ?? createOpenAiVisionOcrProvider({
    apiKey: config.importOcrApiKey,
    model: config.importOcrModel,
    baseUrl: config.importOcrBaseUrl,
    usageDir: config.importMaterialsDir,
  });
  const reviewAiClient = options.reviewAiClient ?? createReviewAiClient(config);
  const reviewAiLimiter = new ReviewAiRateLimiter(config.reviewAiRateLimitPerMin, config.reviewAiRateLimitPerDay);
  const reviewAiFeedbackLimiter = new ReviewAiFeedbackRateLimiter(60);
  const importRunner = importJobRunner ?? createPythonImportRunner(config);
  const importOcrBodyLimit = Math.ceil((config.importMaxImageBytes * 3 * 4) / 3) + 256 * 1024;
  const shadowingLimiter = new ShadowingRateLimiter({
    perMinute: config.shadowingRateLimitPerMin,
    perDay: config.shadowingRateLimitPerDay,
  });
  const feedbackLimiter = new FeedbackRateLimiter({
    perHour: config.feedbackRateLimitPerHour,
    perDay: config.feedbackRateLimitPerDay,
  });
  const shadowingBodyLimit = Math.ceil((config.shadowingMaxAudioBytes * 4) / 3) + 64 * 1024;
  const cookie = (value: string) =>
    `dicta_sid=${value}; HttpOnly; Path=/; SameSite=Lax${config.cookieSecure ? "; Secure" : ""}; Max-Age=${value ? 30 * 86400 : 0}`;
  return createServer(async (req,res) => {
    res.setHeader("Content-Type","application/json; charset=utf-8");
    res.setHeader("Cache-Control","no-store");
    async function dispatch() {
      const mutation = ["POST","PUT","PATCH","DELETE"].includes(req.method ?? "");
      const route = req.method + " " + req.url?.split("?")[0];
      if (req.url?.startsWith("/api/admin/")) {
        if (!config.feedbackAdminToken) throw new HttpError(404, "NOT_FOUND", "接口不存在");
        if (!verifyFeedbackAdminToken(req.headers.authorization, config.feedbackAdminToken)) {
          throw new HttpError(401, "UNAUTHORIZED", "管理令牌无效");
        }
      }
      if (mutation && !req.url?.startsWith("/api/admin/")) csrf(req,config);
      const bodyLimit =
        route === "POST /api/shadowing/evaluate"
          ? shadowingBodyLimit
          : route === "POST /api/imports/ocr"
            ? importOcrBodyLimit
            : route === "POST /api/feedback"
              ? 3 * 1024 * 1024
              : 1024 * 1024;
      const body = mutation && route !== "POST /api/account/avatar" ? await readBody(req, bodyLimit) : {};
      switch (route) {
        case "GET /api/admin/daily-cost": {
          const params = new URL(req.url!, "http://localhost").searchParams;
          const daysParam = params.get("days");
          const days = daysParam ? Number(daysParam) : 30;
          return summarizeDailyCosts(config.dailyContentDir, {
            days,
            batchCostsPath: config.batchCostsPath,
            usageLogsDir: config.usageLogsDir,
            config,
          });
        }
        case "GET /api/admin/daily/editions": {
          const params = new URL(req.url!, "http://localhost").searchParams;
          const limitParam = params.get("limit");
          const limit = limitParam ? Number(limitParam) : 14;
          return listAdminDailyEditions(config.dailyContentDir, limit);
        }
        case "GET /api/admin/feedback":
          return listFeedback(db, new URL(req.url!, "http://localhost").searchParams, clock(), config.pointsPolicy);
        case "GET /api/admin/review-ai-feedback":
          return listAdminReviewAiFeedback(db, new URL(req.url!, "http://localhost").searchParams);
        case "POST /api/admin/feedback/adopt": {
          const result = adoptFeedback(db, typeof body.feedbackId === "string" ? body.feedbackId : "", clock(), config.pointsPolicy);
          void syncFeishuFeedbackCard(db, config, result.id);
          return result;
        }
        case "POST /api/admin/feedback/dismiss": {
          const result = dismissFeedback(db, body.feedbackId, clock());
          void syncFeishuFeedbackCard(db, config, result.id);
          return result;
        }
      }
      const adminDailyDetailRoute = /^GET \/api\/admin\/daily\/([^/]+)$/.exec(route);
      if (adminDailyDetailRoute) {
        return getAdminDailyEditionDetail(config.dailyContentDir, adminDailyDetailRoute[1]);
      }
      const adminDailyApproveRoute = /^POST \/api\/admin\/daily\/([^/]+)\/approve$/.exec(route);
      if (adminDailyApproveRoute) {
        const approvedBy = body.approvedBy === "deepseek" ? "deepseek" : "human";
        const operator = typeof body.operator === "string" ? body.operator : undefined;
        const result = approveDailyEdition(config.dailyContentDir, adminDailyApproveRoute[1], {
          approvedBy,
          operator,
          now: clock(),
        });
        void syncFeishuDailyApprovalCard(config, result.day);
        return result;
      }
      const adminDailyNotifyRoute = /^POST \/api\/admin\/daily\/([^/]+)\/notify$/.exec(route);
      if (adminDailyNotifyRoute) {
        return notifyDailyEditionReady(config, adminDailyNotifyRoute[1], {
          force: body.force === true,
          now: clock(),
        });
      }
      const adminDailyAiNotifyRoute = /^POST \/api\/admin\/daily\/([^/]+)\/notify-ai-review$/.exec(route);
      if (adminDailyAiNotifyRoute) {
        return notifyDailyAiReviewResult(config, adminDailyAiNotifyRoute[1], {
          now: clock(),
        });
      }
      const dailyAudioRoute = /^GET \/api\/daily\/([^/]+)\/([^/]+)\/([^/]+)\/audio$/.exec(route);
      if (dailyAudioRoute) {
        const slice = readDailyAudio(
          config.dailyContentDir,
          dailyAudioRoute[1],
          dailyAudioRoute[2],
          dailyAudioRoute[3],
          req.headers.range,
        );
        res.statusCode = slice.status;
        res.setHeader("Content-Type", "audio/mpeg");
        res.setHeader("Accept-Ranges", "bytes");
        res.setHeader("Content-Length", slice.bytes.length);
        if (slice.status === 206) {
          res.setHeader("Content-Range", `bytes ${slice.start}-${slice.end}/${slice.totalSize}`);
        }
        res.end(slice.bytes);
        return;
      }
      const dailyDetailRoute = /^GET \/api\/daily\/([^/]+)\/([^/]+)\/([^/]+)$/.exec(route);
      if (dailyDetailRoute) {
        return getDailyMaterialDetail(
          config.dailyContentDir,
          dailyDetailRoute[1],
          dailyDetailRoute[2],
          dailyDetailRoute[3],
        );
      }
      if (route === "GET /api/daily/today") {
        const exam = new URL(req.url!, "http://localhost").searchParams.get("exam");
        return getTodayDailyList(config.dailyContentDir, exam, shanghaiDay(clock()));
      }
      const imageRoute = /^GET \/api\/admin\/feedback\/([^/]+)\/image$/.exec(route);
      if (imageRoute) {
        const { bytes, mime } = await readFeedbackImage(db, config.feedbackDir, imageRoute[1]);
        res.setHeader("Content-Type", mime);
        res.setHeader("X-Content-Type-Options", "nosniff");
        res.setHeader("Content-Length", bytes.length);
        res.end(bytes);
        return;
      }
      const avatarPrefix = "GET /api/avatars/";
      if (route.startsWith(avatarPrefix)) {
        const file = route.slice(avatarPrefix.length);
        const match = /^[a-f0-9]{32}\.(webp|png|jpg)$/.exec(file);
        const missing = () => new HttpError(404, "NOT_FOUND", "头像不存在");
        if (!match) throw missing();
        let bytes: Buffer;
        try { bytes = readFileSync(join(config.avatarDir, file)); }
        catch (err) {
          if ((err as NodeJS.ErrnoException).code === "ENOENT") throw missing();
          throw err;
        }
        res.setHeader("Content-Type", avatarMimes[match[1] as keyof typeof avatarMimes]);
        res.setHeader("X-Content-Type-Options", "nosniff");
        res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
        res.setHeader("Content-Length", bytes.length);
        res.end(bytes);
        return;
      }
      const ip = remoteIp(req,config.trustProxy);
      switch (route) {
        case "GET /api/health": return { ok: true, smsConfigured: gateway.configured, asrConfigured: asr.configured, time: iso(clock()) };
        case "GET /api/shadowing/status": return getShadowingStatus(config, asr);
        case "POST /api/auth/sms/send": {
          const result = await auth.send(body, ip);
          appendUsageLog(
            config.usageLogsDir,
            {
              module: "sms_auth",
              model: "aliyun-pnvs",
              calls: 1,
              smsCount: 1,
            },
            clock(),
          );
          return result;
        }
        case "POST /api/auth/sms/verify": {
          const {token,...result} = await auth.verify(body,ip,req.headers["user-agent"] ?? "");
          res.setHeader("Set-Cookie", cookie(token));
          return result;
        }
      }
      const token = /(?:^|;\s*)dicta_sid=([^;]+)/.exec(req.headers.cookie ?? "")?.[1];
      const now = clock();
      const session = token && db.prepare(`UPDATE sessions SET last_seen_at=? WHERE token_hash=?
        AND revoked_at IS NULL AND expires_at>? RETURNING id,user_id,created_at,expires_at`).get(now,hash(token),now);
      const userId = session ? String(session.user_id) : "";
      if (route === "GET /api/auth/me") {
        return session ? { authenticated: true, user: profile(db,userId), session: {
          id: session.id, createdAt: iso(session.created_at), expiresAt: iso(session.expires_at),
        } } : { authenticated: false, user: null };
      }
      if (route === "POST /api/papers/review-ai/feedback") {
        return submitReviewAiFeedback(db, body, {
          userId: userId || null,
          ip,
          now,
          limiter: reviewAiFeedbackLimiter,
        });
      }
      if (route === "POST /api/feedback") {
        const expectedUser = req.headers["x-dicta-expected-user"];
        if (typeof expectedUser === "string" && expectedUser.length > 0) {
          if (!session) {
            throw new HttpError(401, "UNAUTHENTICATED", "登录状态已过期，请重新登录后提交反馈，或刷新以游客身份提交");
          }
          assertExpectedUser(req, userId);
        }
        const created = submitFeedback(db, config, body, {
          userId: session ? userId : null,
          ip,
          now,
          rateLimiter: feedbackLimiter,
        });
        if (feedbackNotifier) {
          void Promise.resolve()
            .then(() => feedbackNotifier(getFeedback(db, created.id), config))
            .catch(() => console.error("新反馈通知失败"));
        }
        return created;
      }
      if (route === "POST /api/auth/logout") {
        if (session) {
          assertExpectedUser(req, userId);
          db.prepare("UPDATE sessions SET revoked_at=? WHERE id=?").run(now,session.id);
        }
        res.setHeader("Set-Cookie",cookie(""));
        return { ok: true };
      }
      if (!session) throw new HttpError(401,"UNAUTHENTICATED","请先登录");
      assertExpectedUser(req, userId);
      switch (route) {
        case "POST /api/auth/logout-all": {
          const scope = body.scope === undefined ? "others" : body.scope;
          if (scope !== "all" && scope !== "others") throw new HttpError(400,"INVALID_SCOPE","退出范围无效");
          const update = db.prepare(`UPDATE sessions SET revoked_at=? WHERE user_id=? AND revoked_at IS NULL
            AND expires_at>? AND (?='all' OR id<>?)`).run(now,userId,now,scope,session.id);
          if (scope === "all") res.setHeader("Set-Cookie",cookie(""));
          return { ok: true, revokedCount: Number(update.changes) };
        }
        case "POST /api/account/avatar": {
          const bytes = await readBinary(req, 256 * 1024);
          const ext = avatarExtension(bytes);
          const file = randomBytes(16).toString("hex") + "." + ext;
          const avatarId = "custom:" + file;
          mkdirSync(config.avatarDir, { recursive: true, mode: 0o700 });
          writeFileSync(join(config.avatarDir, file), bytes, { flag: "wx", mode: 0o600 });
          let old;
          try { old = updateProfile(db, userId, now, undefined, avatarId); }
          catch (err) {
            removeAvatar(config.avatarDir, avatarId);
            throw err;
          }
          removeAvatar(config.avatarDir, old);
          return { user: profile(db, userId) };
        }
        case "PATCH /api/account/profile": {
          const { nickname, avatarId } = body;
          if (nickname !== undefined && (typeof nickname !== "string" || !nickname.trim() ||
            [...nickname.trim()].length > 24 || /\p{Cc}/u.test(nickname))) throw new HttpError(400,"INVALID_NICKNAME","昵称无效");
          if (avatarId !== undefined && (typeof avatarId !== "string" || !/^avatar-(?:[1-9]|10)$/.test(avatarId))) throw new HttpError(400,"INVALID_AVATAR","头像无效");
          const old = updateProfile(db, userId, now, nickname?.trim(), avatarId);
          removeAvatar(config.avatarDir, old);
          return { user: profile(db,userId) };
        }
        case "GET /api/account/check-in":
        case "POST /api/account/check-in": {
          return recordCheckInAndAwardPoints(
            db,
            userId,
            shanghaiDay(now),
            now,
            config.pointsPolicy,
            req.method === "POST",
          );
        }
        case "POST /api/papers/review-ai/ask":
          return handleReviewAiAsk(req, res, body, { config, userId, now, client: reviewAiClient, limiter: reviewAiLimiter });
        case "GET /api/account/points": {
          const params = new URL(req.url ?? "/api/account/points", "http://localhost").searchParams;
          const parsePositiveParam = (name: string, max?: number) => {
            const raw = params.get(name);
            if (raw === null || raw === "") return undefined;
            if (!/^\d+$/.test(raw)) throw new HttpError(400, "INVALID_QUERY", "查询参数无效");
            const value = Number(raw);
            if (!Number.isSafeInteger(value) || value < 1 || (max !== undefined && value > max)) {
              throw new HttpError(400, "INVALID_QUERY", "查询参数无效");
            }
            return value;
          };
          const cursor = parsePositiveParam("cursor");
          const limit = parsePositiveParam("limit", config.pointsPolicy.maxPageSize);
          return getPointsOverview(db, userId, shanghaiDay(now), config.pointsPolicy, { cursor, limit });
        }
        case "GET /api/learning/snapshot": return snapshot(db,userId);
        case "PUT /api/learning/sync": {
          const rawSnapshot = body.snapshot;
          const clean = sanitizeLearningSnapshot(rawSnapshot);
          if (!clean) throw new HttpError(400,"INVALID_SNAPSHOT","学习快照无效");
          if (!Number.isSafeInteger(body.baseRevision) || Number(body.baseRevision)<0) throw new HttpError(400,"INVALID_REVISION","版本号无效");
          const synced = immediate(db, () => {
            const current = snapshot(db,userId);
            if (body.baseRevision !== current.revision) throw new HttpError(409,"SYNC_REVISION_CONFLICT","学习数据版本冲突",{},
              { revision: current.revision, snapshot: current.snapshot });
            const rawObj =
              typeof rawSnapshot === "object" && rawSnapshot !== null && !Array.isArray(rawSnapshot)
                ? (rawSnapshot as Record<string, unknown>)
                : null;
            const hasShadowingField = rawObj !== null && Object.prototype.hasOwnProperty.call(rawObj, "shadowing");
            const hasPreferencesField = rawObj !== null && Object.prototype.hasOwnProperty.call(rawObj, "preferences");
            let nextSnapshot: LearningSnapshot =
              !hasShadowingField && current.snapshot.shadowing
                ? { ...clean, shadowing: current.snapshot.shadowing }
                : clean;
            if (!hasPreferencesField && current.snapshot.preferences) {
              nextSnapshot = {
                ...nextSnapshot,
                preferences: current.snapshot.preferences,
                meta: {
                  ...nextSnapshot.meta,
                  ...(current.snapshot.meta.reservedPapers
                    ? { reservedPapers: current.snapshot.meta.reservedPapers }
                    : {}),
                },
              };
            }
            const revision = current.revision+1;
            db.prepare(`INSERT INTO user_learning_data(user_id,revision,payload_json,updated_at) VALUES(?,?,?,?)
              ON CONFLICT(user_id) DO UPDATE SET revision=excluded.revision,payload_json=excluded.payload_json,updated_at=excluded.updated_at`)
              .run(userId,revision,JSON.stringify(nextSnapshot),now);
            return { userId, revision, snapshot: nextSnapshot, updatedAt: iso(now) };
          });
          if (config.dialoguePrefetchEnabled) {
            try {
              maybeEnqueuePrefetchForSnapshot(db, {
                userId,
                snapshot: synced.snapshot,
                contentDir: config.dialogueContentDir,
                now,
                worker: dialogueWorker,
              });
            } catch {
              /* background prefetch must never break learning sync */
            }
          }
          return synced;
        }
        default: {
          const pathname = req.url?.split("?")[0] ?? "";
          if (pathname.startsWith("/api/shadowing/")) {
            return handleShadowingRoute(req.method ?? "GET", pathname, body, {
              config,
              asr,
              rateLimiter: shadowingLimiter,
              userId,
              ip,
              now,
            });
          }
          if (pathname.startsWith("/api/ai-dialogues")) {
            return handleDialogueRoute(req, res, pathname, body, {
              db,
              config,
              userId,
              now,
              snapshot: snapshot(db, userId).snapshot,
              worker: dialogueWorker,
            });
          }
          if (pathname.startsWith("/api/imports")) {
            return handleImportRoute(req, res, pathname, body, {
              db,
              config,
              userId,
              now,
              ocr: importOcr,
              runner: importRunner,
            });
          }
          throw new HttpError(404,"NOT_FOUND","接口不存在");
        }
      }
    }
    try {
      const result = await dispatch();
      if (!res.writableEnded) res.end(JSON.stringify(result));
    }
    catch (err) {
      const error = err instanceof HttpError ? err : new HttpError(500,"INTERNAL_ERROR","服务器内部错误");
      res.statusCode = error.status;
      res.end(JSON.stringify(error.body));
    }
  });
}
