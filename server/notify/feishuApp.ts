import { join } from "node:path";
import { Client, EventDispatcher, WSClient, type Logger, type RawCardActionEvent } from "@larksuiteoapi/node-sdk";
import type { DatabaseSync } from "node:sqlite";
import type { Config } from "../config.ts";
import {
  approveDailyEdition,
  getAdminDailyEditionDetail,
  readDailyAiReview,
  readDailyFeishuNotifyState,
  writeDailyFeishuNotifyState,
} from "../dailyAdmin.ts";
import { HttpError } from "../errors.ts";
import { adoptFeedback, dismissFeedback, getFeedback, readFeedbackImage } from "../feedback.ts";
import { buildFeedbackCard, type FeedbackNotifier } from "./feishu.ts";
import {
  buildDailyAiReviewCard,
  buildDailyApprovalCard,
  buildDailyExamQuizMessages,
} from "./feishuDaily.ts";

const FEISHU_UPLOAD_TIMEOUT_MS = 8_000;
const FEISHU_SEND_TIMEOUT_MS = 8_000;
const MAX_TRACKED_CARDS = 200;

/** 静默/脱敏的 SDK 日志器，防止网络错误时把请求体里的 app_secret 写入日志。 */
const safeLarkLogger: Logger = {
  error: () => {
    console.error("飞书 SDK 请求或连接发生异常");
  },
  warn: () => {},
  info: () => {},
  debug: () => {},
  trace: () => {},
};

function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`${label}超时`)), ms);
    timer.unref?.();
    promise.then(
      (val) => {
        clearTimeout(timer);
        resolve(val);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      },
    );
  });
}

const sentCards = new Map<string, { messageId: string; imageKey?: string }>();

function trackSentCard(feedbackId: string, messageId: string, imageKey?: string) {
  if (sentCards.size >= MAX_TRACKED_CARDS) {
    const oldest = sentCards.keys().next().value;
    if (oldest) sentCards.delete(oldest);
  }
  sentCards.set(feedbackId, { messageId, imageKey });
}

function createSafeClient(config: Pick<Config, "feishuAppId" | "feishuAppSecret">) {
  return new Client({
    appId: config.feishuAppId,
    appSecret: config.feishuAppSecret,
    logger: safeLarkLogger,
  });
}

export function createFeishuAppNotifier(db: DatabaseSync, config: Config): FeedbackNotifier | undefined {
  if (!config.feishuAppId || !config.feishuAppSecret || !config.feishuChatId) return;
  let client: Client;
  return async (item) => {
    client ??= createSafeClient(config);
    let imageKey: string | undefined;
    if (item.hasImage) {
      try {
        const { bytes } = await readFeedbackImage(db, config.feedbackDir, item.id);
        const upload = await withTimeout(
          client.im.v1.image.create({ data: { image_type: "message", image: bytes } }),
          FEISHU_UPLOAD_TIMEOUT_MS,
          "飞书截图上传",
        );
        if (!upload?.image_key) throw new Error("缺少 image_key");
        imageKey = upload.image_key;
      } catch {
        console.error("飞书反馈截图读取或上传失败，继续发送无图卡片");
      }
    }
    const card = buildFeedbackCard(item, {
      interactive: true, adoptBonusPoints: config.pointsPolicy.feedbackAdoptedBonus,
      adminPublicUrl: config.adminPublicUrl, imageKey,
    });
    const result = await withTimeout(
      client.im.v1.message.create({
        params: { receive_id_type: "chat_id" },
        data: { receive_id: config.feishuChatId, msg_type: "interactive", content: JSON.stringify(card) },
      }),
      FEISHU_SEND_TIMEOUT_MS,
      "飞书卡片发送",
    );
    if (result.code !== 0) throw new Error(`飞书反馈消息发送失败，错误码 ${result.code}`);
    if (result.data?.message_id) {
      trackSentCard(item.id, result.data.message_id, imageKey);
    }
  };
}

/** 网页管理页审核后，若内存记录有对应的飞书消息，异步刷新群卡片移除审核按钮。 */
export async function syncFeishuFeedbackCard(db: DatabaseSync, config: Config, feedbackId: string): Promise<void> {
  if (!config.feishuAppId || !config.feishuAppSecret) return;
  const tracked = sentCards.get(feedbackId);
  if (!tracked) return;
  try {
    const item = getFeedback(db, feedbackId);
    const card = buildFeedbackCard(item, {
      interactive: false,
      adminPublicUrl: config.adminPublicUrl,
      adoptBonusPoints: config.pointsPolicy.feedbackAdoptedBonus,
      imageKey: tracked.imageKey,
    });
    const client = createSafeClient(config);
    const patchResult = await withTimeout(
      client.im.v1.message.patch({
        path: { message_id: tracked.messageId },
        data: { content: JSON.stringify(card) },
      }),
      FEISHU_SEND_TIMEOUT_MS,
      "飞书卡片状态同步",
    );
    if (patchResult.code === 0) {
      sentCards.delete(feedbackId);
    } else {
      console.error("同步刷新飞书反馈卡片失败，错误码", patchResult.code);
    }
  } catch {
    console.error("同步刷新飞书反馈卡片失败");
  }
}

type ActionResponse = {
  toast: { type: "success" | "info" | "warning" | "error"; content: string };
  card?: { type: "raw"; data: ReturnType<typeof buildFeedbackCard> | ReturnType<typeof buildDailyApprovalCard> };
};

export async function notifyDailyEditionReady(
  config: Pick<Config, "feishuAppId" | "feishuAppSecret" | "feishuChatId" | "adminPublicUrl" | "dailyContentDir">,
  day: string,
  options: { force?: boolean; now?: number } = {},
): Promise<{ sent: boolean; skipped?: boolean; messageId?: string; quizMessagesSent: number }> {
  if (!config.feishuAppId || !config.feishuAppSecret || !config.feishuChatId) {
    return { sent: false, skipped: true, quizMessagesSent: 0 };
  }
  const dayDir = join(config.dailyContentDir, day);
  const existing = readDailyFeishuNotifyState(dayDir);
  if (existing && !options.force) {
    return { sent: false, skipped: true, messageId: existing.messageId, quizMessagesSent: 0 };
  }
  const edition = getAdminDailyEditionDetail(config.dailyContentDir, day);
  const client = createSafeClient(config);

  const card = buildDailyApprovalCard(edition, {
    adminPublicUrl: config.adminPublicUrl,
    interactive: !edition.approved,
  });
  const cardRes = await withTimeout(
    client.im.v1.message.create({
      params: { receive_id_type: "chat_id" },
      data: { receive_id: config.feishuChatId, msg_type: "interactive", content: JSON.stringify(card) },
    }),
    FEISHU_SEND_TIMEOUT_MS,
    "飞书每日精选审批卡片发送",
  );
  if (cardRes.code !== 0) {
    throw new HttpError(502, "FEISHU_SEND_FAILED", `飞书审批卡片发送失败，错误码 ${cardRes.code}`);
  }

  const messageId = cardRes.data?.message_id;
  writeDailyFeishuNotifyState(dayDir, {
    day,
    notifiedAt: new Date(options.now ?? Date.now()).toISOString(),
    ...(messageId ? { messageId } : {}),
    ...(existing?.aiReviewNotifiedAt ? { aiReviewNotifiedAt: existing.aiReviewNotifiedAt } : {}),
  });

  const quizMessages = buildDailyExamQuizMessages(edition);
  let quizMessagesSent = 0;
  for (const msg of quizMessages) {
    try {
      const res = await withTimeout(
        client.im.v1.message.create({
          params: { receive_id_type: "chat_id" },
          data: { receive_id: config.feishuChatId, msg_type: "text", content: JSON.stringify({ text: msg.text }) },
        }),
        FEISHU_SEND_TIMEOUT_MS,
        `飞书题目汇总(${msg.exam})发送`,
      );
      if (res.code === 0) quizMessagesSent += 1;
    } catch {
      console.error(`飞书每日题目汇总(${msg.exam})发送失败`);
    }
  }

  return { sent: true, messageId, quizMessagesSent };
}

export async function syncFeishuDailyApprovalCard(
  config: Pick<Config, "feishuAppId" | "feishuAppSecret" | "adminPublicUrl" | "dailyContentDir">,
  day: string,
): Promise<void> {
  if (!config.feishuAppId || !config.feishuAppSecret) return;
  const dayDir = join(config.dailyContentDir, day);
  const state = readDailyFeishuNotifyState(dayDir);
  if (!state?.messageId) return;
  try {
    const edition = getAdminDailyEditionDetail(config.dailyContentDir, day);
    const card = buildDailyApprovalCard(edition, {
      adminPublicUrl: config.adminPublicUrl,
      interactive: false,
    });
    const client = createSafeClient(config);
    await withTimeout(
      client.im.v1.message.patch({
        path: { message_id: state.messageId },
        data: { content: JSON.stringify(card) },
      }),
      FEISHU_SEND_TIMEOUT_MS,
      "飞书每日审批卡片刷新",
    );
  } catch {
    console.error("同步刷新飞书每日审批卡片失败");
  }
}

export async function notifyDailyAiReviewResult(
  config: Pick<Config, "feishuAppId" | "feishuAppSecret" | "feishuChatId" | "adminPublicUrl" | "dailyContentDir">,
  day: string,
  options: { now?: number } = {},
): Promise<{ sent: boolean }> {
  if (!config.feishuAppId || !config.feishuAppSecret || !config.feishuChatId) {
    return { sent: false };
  }
  const dayDir = join(config.dailyContentDir, day);
  const report = readDailyAiReview(dayDir);
  if (!report) {
    throw new HttpError(404, "AI_REVIEW_NOT_FOUND", `${day} 尚未生成 AI 复核报告`);
  }
  const client = createSafeClient(config);
  const card = buildDailyAiReviewCard(report, { adminPublicUrl: config.adminPublicUrl });
  const res = await withTimeout(
    client.im.v1.message.create({
      params: { receive_id_type: "chat_id" },
      data: { receive_id: config.feishuChatId, msg_type: "interactive", content: JSON.stringify(card) },
    }),
    FEISHU_SEND_TIMEOUT_MS,
    "飞书 AI 复核汇报发送",
  );
  if (res.code !== 0) {
    throw new HttpError(502, "FEISHU_SEND_FAILED", `飞书 AI 复核汇报发送失败，错误码 ${res.code}`);
  }
  const prev = readDailyFeishuNotifyState(dayDir);
  writeDailyFeishuNotifyState(dayDir, {
    day,
    notifiedAt: prev?.notifiedAt ?? new Date(options.now ?? Date.now()).toISOString(),
    ...(prev?.messageId ? { messageId: prev.messageId } : {}),
    aiReviewNotifiedAt: new Date(options.now ?? Date.now()).toISOString(),
  });
  if (report.autoApproved) {
    void syncFeishuDailyApprovalCard(config, day);
  }
  return { sent: true };
}

export function handleFeishuCardAction(
  db: DatabaseSync, config: Config, event: RawCardActionEvent, clock = Date.now,
): ActionResponse {
  const value = event.action?.value;
  const isDailyApprove = Boolean(value && typeof value === "object" && "action" in value && value.action === "daily_approve");
  if (config.feishuAdminOpenIds.length && !config.feishuAdminOpenIds.includes(event.operator?.open_id ?? "")) {
    return { toast: { type: "warning", content: isDailyApprove ? "仅管理员可审批每日精选" : "仅管理员可审核反馈" } };
  }
  if (!value || typeof value !== "object" || !("action" in value)) {
    return { toast: { type: "error", content: "反馈操作无效" } };
  }
  if (value.action === "daily_approve") {
    const day = "day" in value && typeof value.day === "string" ? value.day.trim() : "";
    if (!day) {
      return { toast: { type: "error", content: "缺少日期参数" } };
    }
    try {
      const result = approveDailyEdition(config.dailyContentDir, day, {
        approvedBy: "human",
        operator: event.operator?.open_id,
        now: clock(),
      });
      const edition = getAdminDailyEditionDetail(config.dailyContentDir, day);
      const card = buildDailyApprovalCard(edition, {
        adminPublicUrl: config.adminPublicUrl,
        interactive: false,
      });
      return {
        toast: {
          type: result.alreadyApproved ? "info" : "success",
          content: result.alreadyApproved
            ? `${day} 此前已审批通过`
            : `已审批通过 ${day}（共 ${result.approvedCount} 篇），次日自动发布`,
        },
        card: { type: "raw", data: card },
      };
    } catch (err) {
      if (err instanceof HttpError) {
        return { toast: { type: "error", content: err.message } };
      }
      throw err;
    }
  }
  if ((value.action !== "adopt" && value.action !== "dismiss") ||
      !("feedbackId" in value) || typeof value.feedbackId !== "string" || !value.feedbackId.trim()) {
    return { toast: { type: "error", content: "反馈操作无效" } };
  }
  const { action, feedbackId } = value;
  const imageKey = "imageKey" in value && typeof value.imageKey === "string" ? value.imageKey : undefined;
  let toast: ActionResponse["toast"];
  try {
    if (action === "adopt") {
      const { newlyGranted } = adoptFeedback(db, feedbackId, clock(), config.pointsPolicy);
      toast = { type: "success", content: newlyGranted > 0 ? `已判定有效，已发放 +${newlyGranted} 积分` : "已判定有效" };
    } else {
      dismissFeedback(db, feedbackId, clock());
      toast = { type: "success", content: "已标记为忽略" };
    }
  } catch (err) {
    if (!(err instanceof HttpError)) throw err;
    const { code } = err.body.error as { code: string };
    if (err.status === 404 && code === "FEEDBACK_NOT_FOUND") {
      return { toast: { type: "error", content: "未找到该条反馈" } };
    }
    if (err.status !== 409 || !["FEEDBACK_ALREADY_ADOPTED", "FEEDBACK_ALREADY_DISMISSED"].includes(code)) throw err;
    toast = { type: "warning", content: err.message };
  }
  sentCards.delete(feedbackId);
  const card = buildFeedbackCard(getFeedback(db, feedbackId), {
    interactive: false, adminPublicUrl: config.adminPublicUrl,
    adoptBonusPoints: config.pointsPolicy.feedbackAdoptedBonus, imageKey,
  });
  return { toast, card: { type: "raw", data: card } };
}

export function createFeishuBot(db: DatabaseSync, config: Config, clock = Date.now) {
  if (!config.feishuAppId || !config.feishuAppSecret) return;
  let client: WSClient | undefined;
  return {
    start(): void {
      try {
        client = new WSClient({
          appId: config.feishuAppId,
          appSecret: config.feishuAppSecret,
          logger: safeLarkLogger,
        });
        const eventDispatcher = new EventDispatcher({
          logger: safeLarkLogger,
        }).register({
          "card.action.trigger": (event: RawCardActionEvent) => handleFeishuCardAction(db, config, event, clock),
        });
        void client.start({ eventDispatcher }).catch(() => console.error("飞书长连接启动失败"));
      } catch {
        console.error("飞书长连接启动失败");
      }
    },
    stop(): void {
      try {
        client?.close({ force: true });
      } catch {
        console.error("飞书长连接关闭失败");
      }
    },
  };
}
