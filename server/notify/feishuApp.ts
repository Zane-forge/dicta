import { Client, EventDispatcher, WSClient, type Logger, type RawCardActionEvent } from "@larksuiteoapi/node-sdk";
import type { DatabaseSync } from "node:sqlite";
import type { Config } from "../config.ts";
import { HttpError } from "../errors.ts";
import { adoptFeedback, dismissFeedback, getFeedback, readFeedbackImage } from "../feedback.ts";
import { buildFeedbackCard, type FeedbackNotifier } from "./feishu.ts";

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
  card?: { type: "raw"; data: ReturnType<typeof buildFeedbackCard> };
};

export function handleFeishuCardAction(
  db: DatabaseSync, config: Config, event: RawCardActionEvent, clock = Date.now,
): ActionResponse {
  if (config.feishuAdminOpenIds.length && !config.feishuAdminOpenIds.includes(event.operator?.open_id ?? "")) {
    return { toast: { type: "warning", content: "仅管理员可审核反馈" } };
  }
  const value = event.action?.value;
  if (!value || typeof value !== "object" || !("action" in value) ||
      (value.action !== "adopt" && value.action !== "dismiss") ||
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
