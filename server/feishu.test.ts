import { afterEach, expect, it, vi } from "vitest";
import { sendFeishuCard, notifyNewFeedback, redactSensitiveText } from "./notify/feishu.ts";
import { loadConfig } from "./config.ts";

const options = { webhookUrl: "https://example.invalid", title: "预警", fields: [{ label: "成本", value: "20" }] };
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

it.each([["info", "blue"], ["warning", "orange"], ["critical", "red"]] as const)(
  "sends a signed %s interactive card", async (level, template) => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ code: 0 }));
    await sendFeishuCard({ ...options, level, secret: "test-secret", now: 1700000000999, fetchImpl });
    const [, init] = fetchImpl.mock.calls[0];
    expect(init?.method).toBe("POST");
    expect(JSON.parse(String(init?.body))).toMatchObject({
      timestamp: "1700000000", sign: "mbm4Y4oluIPQ00qlBIhX8vAZ0EKv3nw0LuTb91jPL84=",
      msg_type: "interactive", card: { header: { template, title: { content: "预警" } } },
    });
  },
);

it("formats an unsigned new feedback card with masked submitter, context and action", async () => {
  const mock = vi.fn<typeof fetch>(() => Promise.resolve(Response.json({ code: 0 })));
  vi.stubGlobal("fetch", mock);
  const config = loadConfig({});
  const item = {
    id: "fb_test", category: "content" as const, content: "题".repeat(301), status: "pending", hasImage: true,
    user: { id: "u", nickname: "小李", phoneMasked: "138****1234" }, pagePath: "/", exam: "ielts",
    visualMode: "glass", appearance: "light", reviewedAt: null, pointsAwarded: 0, createdAt: new Date(0).toISOString(),
  };
  await notifyNewFeedback(item, config);
  expect(mock).not.toHaveBeenCalled();
  config.feishuWebhookUrl = options.webhookUrl;
  config.adminPublicUrl = "https://example.invalid/#/admin";
  await notifyNewFeedback(item, config);
  const payload = JSON.parse(String(mock.mock.calls[0][1]?.body));
  expect(payload.sign).toBeUndefined();
  expect(payload.timestamp).toBeUndefined();
  expect(payload.card.header.title.content).toContain("题目勘误");
  const [fields, body, action] = payload.card.elements;
  expect(fields.fields.map((field: { text: { content: string } }) => field.text.content)).toEqual([
    "提交者：小李（138****1234）", "截图：有", "所在页面：/", "考试：ielts", "主题：glass / light",
  ]);
  expect(body.text.content).toBe("题".repeat(300) + "…");
  expect(action.actions[0]).toMatchObject({ url: config.adminPublicUrl, text: { content: "前往管理页处理" } });
});

it("logs HTTP, API, JSON, network and timeout failures", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  const fetchImpl = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(new Response("", { status: 503 }))
    .mockResolvedValueOnce(Response.json({ code: 42 }))
    .mockResolvedValueOnce(new Response("invalid"))
    .mockRejectedValueOnce(new Error("offline"))
    .mockImplementationOnce((_url, init) => new Promise((_resolve, reject) => {
      init!.signal!.addEventListener("abort", () => reject(init!.signal!.reason), { once: true });
    }));
  for (let i = 0; i < 5; i++) {
    await sendFeishuCard({ ...options, fetchImpl, timeoutMs: 10 });
    expect(log).toHaveBeenCalledTimes(i + 1);
  }
});

it("redacts phone numbers and emails in feedback body before sending to Feishu", async () => {
  expect(redactSensitiveText("联系我 13912345678、138-0013-8000 或 test.user@example.com / alice%40example.com，订单号 123456789012")).toBe(
    "联系我 139****5678、138****8000 或 t***@example.com / a***%40example.com，订单号 123456789012",
  );
  const mock = vi.fn<typeof fetch>(() => Promise.resolve(Response.json({ code: 0 })));
  vi.stubGlobal("fetch", mock);
  const config = loadConfig({ FEISHU_WEBHOOK_URL: options.webhookUrl });
  await notifyNewFeedback({
    id: "fb_priv", category: "experience", content: "手机 13800138000 邮箱 alice@dicta.app",
    status: "pending", hasImage: false, user: null, pagePath: "/", exam: null,
    visualMode: null, appearance: null, reviewedAt: null, pointsAwarded: 0, createdAt: new Date(0).toISOString(),
  }, config);
  const payload = JSON.parse(String(mock.mock.calls[0][1]?.body));
  expect(payload.card.elements[1].text.content).toBe("手机 138****8000 邮箱 a***@dicta.app");
});
