import { createHmac } from "node:crypto";
import type { Config } from "../config.ts";
import type { FeedbackItem } from "../feedback.ts";

type CardOptions = {
  webhookUrl: string;
  secret?: string;
  title: string;
  level?: "info" | "warning" | "critical";
  fields: Array<{ label: string; value: string }>;
  body?: string;
  actionUrl?: string;
  actionText?: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
  now?: number;
};

const plain = (content: string) => ({ tag: "plain_text", content });
const templates = { info: "blue", warning: "orange", critical: "red" };

function cardElements(options: Pick<CardOptions, "fields" | "body">) {
  const elements: object[] = [];
  if (options.fields.length) {
    elements.push({ tag: "div", fields: options.fields.map(({ label, value }) => ({
      is_short: true, text: plain(`${label}：${value}`),
    })) });
  }
  if (options.body) elements.push({ tag: "div", text: plain(options.body) });
  return elements;
}

export async function sendFeishuCard(options: CardOptions): Promise<void> {
  if (!options.webhookUrl) return;
  const elements = cardElements(options);
  if (options.actionUrl) elements.push({
    tag: "action",
    actions: [{ tag: "button", type: "primary", text: plain(options.actionText ?? "查看详情"), url: options.actionUrl }],
  });

  const timestamp = String(Math.floor((options.now ?? Date.now()) / 1000));
  const signature = options.secret ? {
    timestamp, sign: createHmac("sha256", `${timestamp}\n${options.secret}`).update("").digest("base64"),
  } : {};
  try {
    const response = await (options.fetchImpl ?? fetch)(options.webhookUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      signal: AbortSignal.timeout(options.timeoutMs ?? 5000),
      body: JSON.stringify({
        ...signature, msg_type: "interactive",
        card: { header: { title: plain(options.title), template: templates[options.level ?? "info"] }, elements },
      }),
    });
    if (!response.ok) {
      console.error("飞书推送失败，HTTP 状态码", response.status);
      return;
    }
    const result = await response.json();
    if (result?.code !== 0) console.error("飞书推送失败，飞书错误码", result?.code);
  } catch {
    console.error("飞书推送失败，请求或响应异常");
  }
}

type NotificationConfig = Pick<Config, "feishuWebhookUrl" | "feishuWebhookSecret" | "adminPublicUrl">;
export type FeedbackNotifier = (item: FeedbackItem, config: NotificationConfig) => void | Promise<void>;

const categories = { feature: "功能建议", content: "题目勘误", experience: "体验问题" };

export function redactSensitiveText(text: string): string {
  return text
    .replace(/(?<!\d)(1[3-9]\d)[\s-]?\d{4}[\s-]?(\d{4})(?!\d)/g, "$1****$2")
    .replace(/\b([A-Za-z0-9._%+-])[A-Za-z0-9._%+-]*((?:@|%40)[A-Za-z0-9.-]+\.[A-Za-z]{2,})\b/gi, "$1***$2");
}

function feedbackDetails(item: FeedbackItem) {
  const safeContent = redactSensitiveText(item.content);
  const chars = [...safeContent];
  return {
    fields: [
      { label: "提交者", value: item.user ? redactSensitiveText(`${item.user.nickname}（${item.user.phoneMasked}）`) : "游客" },
      { label: "截图", value: item.hasImage ? "有" : "无" },
      { label: "所在页面", value: item.pagePath ? redactSensitiveText(item.pagePath) : "未提供" },
      { label: "考试", value: redactSensitiveText(item.exam ?? "未提供") },
      { label: "主题", value: redactSensitiveText([item.visualMode, item.appearance].filter(Boolean).join(" / ") || "未提供") },
    ],
    body: chars.length > 300 ? chars.slice(0, 300).join("") + "…" : safeContent,
  };
}

type FeedbackCardOptions = {
  interactive: boolean;
  adminPublicUrl: string;
  adoptBonusPoints: number;
  imageKey?: string;
};

export function buildFeedbackCard(item: FeedbackItem, options: FeedbackCardOptions) {
  const elements = cardElements(feedbackDetails(item));
  if (options.imageKey) {
    elements.push({ tag: "img", img_key: options.imageKey, alt: plain("用户反馈截图") });
  }

  let title = "新反馈";
  let template = "blue";
  if (item.status === "adopted" || item.status === "dismissed") {
    const adopted = item.status === "adopted";
    title = adopted ? "已判定有效" : "已忽略";
    template = adopted ? "green" : "grey";
    const status = adopted && item.pointsAwarded > 0 ? `${title} · 已发放 +${item.pointsAwarded} 积分` : title;
    elements.push({ tag: "div", text: plain(status) });
  } else if (item.status === "pending" && options.interactive) {
    const value = { feedbackId: item.id, ...(options.imageKey && { imageKey: options.imageKey }) };
    const label = item.user && options.adoptBonusPoints > 0 ? `判定有效（+${options.adoptBonusPoints}积分）` : "判定有效";
    const actions: object[] = [
      { tag: "button", text: plain(label), type: "primary", value: { ...value, action: "adopt" } },
      { tag: "button", text: plain("忽略"), type: "default", value: { ...value, action: "dismiss" } },
    ];
    if (options.adminPublicUrl) actions.push({ tag: "button", text: plain("前往管理页"), url: options.adminPublicUrl });
    elements.push({ tag: "action", actions });
  }
  return { config: { update_multi: true, enable_forward: false }, header: { title: plain(`${title} · ${categories[item.category]}`), template }, elements };
}

export const notifyNewFeedback: FeedbackNotifier = (item, config) => {
  return sendFeishuCard({
    ...feedbackDetails(item),
    webhookUrl: config.feishuWebhookUrl, secret: config.feishuWebhookSecret,
    title: `新反馈 · ${categories[item.category]}`,
    actionUrl: config.adminPublicUrl, actionText: "前往管理页处理",
  });
};
