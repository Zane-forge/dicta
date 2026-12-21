import { WSClient } from "@larksuiteoapi/node-sdk";
import type { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { loadConfig } from "./config.ts";
import { openDb } from "./db.ts";
import { adoptFeedback, dismissFeedback, getFeedback, submitFeedback } from "./feedback.ts";
import { runMigrations } from "./migrate.ts";
import { buildFeedbackCard } from "./notify/feishu.ts";
import { createFeishuBot, handleFeishuCardAction } from "./notify/feishuApp.ts";
import { getPointBalance } from "./points.ts";

const now = 1_700_000_000_000;
const clock = () => now + 100;
const config = loadConfig({
  FEISHU_APP_ID: " app ", FEISHU_APP_SECRET: " secret ", FEISHU_ADMIN_OPEN_IDS: " ou_admin, ,ou_other ",
  POINTS_POLICY_JSON: '{"feedbackAdoptedBonus":37}',
});
let db: DatabaseSync;
let feedbackId: string;
function event(action: string, openId = "ou_admin") {
  return { operator: { open_id: openId }, action: { value: { action, feedbackId, imageKey: "img_test" } } };
}
beforeEach(() => {
  db = openDb(":memory:");
  runMigrations(db);
  db.prepare(`INSERT INTO users(id, phone, nickname, avatar_id, terms_version, privacy_version, agreed_at, created_at, updated_at)
    VALUES('user', '13800138000', 'alice@example.com', 'avatar-1', 'v1', 'v1', ?, ?, ?)`).run(now, now, now);
  feedbackId = submitFeedback(db, config, {
    category: "content", content: "请联系 13800138000", pagePath: "/?q=alice@example.com",
  }, { userId: "user", now }).id;
});
afterEach(() => { db.close(); vi.restoreAllMocks(); });

it("dispatches the SDK callback, grants the configured bonus once and refreshes the shared card", async () => {
  const start = vi.spyOn(WSClient.prototype, "start").mockResolvedValue();
  const close = vi.spyOn(WSClient.prototype, "close").mockImplementation(() => {});
  const bot = createFeishuBot(db, config, clock)!;
  bot.start();
  const { eventDispatcher } = start.mock.calls[0][0];
  const callback = { schema: "2.0", header: { event_type: "card.action.trigger" }, event: event("adopt") };
  const result = await eventDispatcher.invoke(callback, { needCheck: false });
  expect(result).toMatchObject({
    toast: { type: "success", content: "已判定有效，已发放 +37 积分" },
    card: { type: "raw", data: { header: { template: "green", title: { content: "已判定有效 · 题目勘误" } },
      config: { update_multi: true } } },
  });
  expect(result.card.data.elements).toContainEqual(expect.objectContaining({ tag: "img", img_key: "img_test" }));
  expect(result.card.data.elements).toContainEqual({ tag: "div", text: { tag: "plain_text", content: "已判定有效 · 已发放 +37 积分" } });
  expect(result.card.data.elements).not.toContainEqual(expect.objectContaining({ tag: "action" }));
  const repeat = await eventDispatcher.invoke(callback, { needCheck: false });
  expect(repeat).toEqual({ toast: { type: "success", content: "已判定有效" }, card: result.card });
  expect(getPointBalance(db, "user")).toBe(37);
  expect(getFeedback(db, feedbackId).reviewedAt).toBe(new Date(clock()).toISOString());
  bot.stop();
  expect(close).toHaveBeenCalledWith({ force: true });
});

it("dismisses feedback and refreshes without a screenshot key", () => {
  const result = handleFeishuCardAction(db, { ...config, feishuAdminOpenIds: [] }, {
    action: { value: { action: "dismiss", feedbackId } },
  }, clock);
  expect(result).toMatchObject({
    toast: { type: "success", content: "已标记为忽略" },
    card: { type: "raw", data: { header: { template: "grey", title: { content: "已忽略 · 题目勘误" } } } },
  });
  expect(result.card?.data.elements.at(-1)).toMatchObject({ text: { content: "已忽略" } });
  expect(result.card?.data.elements).not.toContainEqual(expect.objectContaining({ tag: "action" }));
  expect(getFeedback(db, feedbackId).status).toBe("dismissed");
  expect(getPointBalance(db, "user")).toBe(0);
});

it.each([
  ["adopt", "dismiss", "green", "已判定有效的反馈不能标记为忽略", 37],
  ["dismiss", "adopt", "grey", "已忽略的反馈不能直接判定有效", 0],
] as const)("reflects an earlier web %s on a stale %s click", (webAction, cardAction, template, message, balance) => {
  if (webAction === "adopt") adoptFeedback(db, feedbackId, now, config.pointsPolicy);
  else dismissFeedback(db, feedbackId, now);
  const result = handleFeishuCardAction(db, config, event(cardAction), clock);
  expect(result).toMatchObject({ toast: { type: "warning", content: message }, card: { type: "raw", data: { header: { template } } } });
  expect(result.card?.data.elements).not.toContainEqual(expect.objectContaining({ tag: "action" }));
  expect(getPointBalance(db, "user")).toBe(balance);
});

it("rejects unauthorized operators, malformed values and missing feedback", () => {
  for (const operator of [undefined, { open_id: "ou_visitor" }]) {
    expect(handleFeishuCardAction(db, config, { ...event("adopt"), operator }, clock))
      .toEqual({ toast: { type: "warning", content: "仅管理员可审核反馈" } });
  }
  expect(handleFeishuCardAction(db, config, event("delete"), clock).toast.type).toBe("error");
  expect(getFeedback(db, feedbackId).status).toBe("pending");
  expect(getPointBalance(db, "user")).toBe(0);
  feedbackId = "fb_missing";
  expect(handleFeishuCardAction(db, config, event("adopt"), clock)).toEqual({ toast: { type: "error", content: "未找到该条反馈" } });
});

it("masks the nickname, contact number and page path, and labels the configured bonus", () => {
  const item = getFeedback(db, feedbackId);
  const card = buildFeedbackCard(item, { interactive: true, adoptBonusPoints: 37, adminPublicUrl: "" });
  const json = JSON.stringify(card);
  expect(json).not.toMatch(/alice@example\.com|13800138000/);
  expect(json).toContain("提交者：a***@example.com（138****8000）");
  expect(json).toContain("/?q=a***@example.com");
  expect(card.elements.at(-1)).toMatchObject({ actions: [
    { text: { content: "判定有效（+37积分）" }, value: { action: "adopt", feedbackId } },
    { value: { action: "dismiss", feedbackId } },
  ] });
  const zero = buildFeedbackCard(item, { interactive: true, adoptBonusPoints: 0, adminPublicUrl: "" });
  expect(zero.elements.at(-1)).toMatchObject({ actions: [{ text: { content: "判定有效" } }, {}] });
});

it("isolates long connection failures and skips incomplete credentials", async () => {
  expect(createFeishuBot(db, { ...config, feishuAppSecret: "" }, clock)).toBeUndefined();
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(WSClient.prototype, "start").mockRejectedValue(new Error("offline"));
  vi.spyOn(WSClient.prototype, "close").mockImplementation(() => { throw new Error("offline"); });
  const bot = createFeishuBot(db, config, clock)!;
  bot.start();
  await vi.waitFor(() => expect(log).toHaveBeenCalledWith("飞书长连接启动失败"));
  bot.stop();
  expect(log).toHaveBeenCalledWith("飞书长连接关闭失败");
});
