import { afterEach, describe, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AddressInfo } from "node:net";
import { emptyLearningSnapshot } from "../../src/lib/sync/snapshot.ts";
import { emptyShadowingStore, recordShadowingAttempt } from "../../src/lib/shadowing/index.ts";
import { createApp } from "../app.ts";
import { loadConfig } from "../config.ts";
import { openDb } from "../db.ts";
import { runMigrations } from "../migrate.ts";
import type { SmsGateway } from "../sms/pnvs.ts";
import { createDashScopeAsrProvider, type ShadowingAsrProvider } from "./asr.ts";

const cleanups: (() => Promise<void> | void)[] = [];

afterEach(async () => {
  while (cleanups.length) {
    await cleanups.pop()?.();
  }
});

async function setupServer(asrProvider?: ShadowingAsrProvider, envOverrides: Record<string, string> = {}) {
  const dir = mkdtempSync(join(tmpdir(), "dicta-shadow-"));
  let now = Date.parse("2026-12-19T12:00:00.000Z");
  const config = loadConfig({
    DB_PATH: join(dir, "test.sqlite"),
    AVATAR_DIR: join(dir, "avatars"),
    SHADOWING_RATE_LIMIT_PER_MIN: "2",
    SHADOWING_RATE_LIMIT_PER_DAY: "5",
    SHADOWING_MAX_AUDIO_BYTES: "4096",
    ...envOverrides,
  });
  const db = openDb(config.dbPath);
  runMigrations(db, config.pointsPolicy);
  const sms: SmsGateway = {
    configured: true,
    async send() {
      return { bizId: "test-biz-id" };
    },
    async verify(_phone, _challengeId, code) {
      return code === "123456";
    },
  };
  const server = createApp(db, config, sms, () => now, undefined, asrProvider);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  cleanups.push(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });

  async function request(path: string, init: RequestInit = {}, cookie = "") {
    const headers: Record<string, string> = {
      ...(init.headers as Record<string, string> | undefined),
    };
    if (init.method && init.method !== "GET") {
      headers["X-Dicta-Requested-With"] = "1";
      headers["Content-Type"] = "application/json";
    }
    if (cookie) headers.Cookie = cookie;
    const res = await fetch(base + path, { ...init, headers });
    const data = await res.json();
    return { status: res.status, data, cookie: res.headers.get("set-cookie")?.split(";")[0] ?? "" };
  }

  async function login(phone = "13800138000") {
    const sent = await request("/api/auth/sms/send", { method: "POST", body: JSON.stringify({ phone }) });
    expect(sent.status).toBe(200);
    const verified = await request("/api/auth/sms/verify", {
      method: "POST",
      body: JSON.stringify({ phone, code: "123456", agreedLegal: true }),
    });
    expect(verified.status).toBe(200);
    return verified.cookie;
  }

  return {
    request,
    login,
    advance(ms: number) {
      now += ms;
    },
  };
}

describe("DashScope ASR provider", () => {
  it("sends OpenAI-compatible input_audio payload with en asr_options and extracts transcript", async () => {
    const mockFetch = vi.fn(async () => {
      return new Response(
        JSON.stringify({
          choices: [{ message: { content: "The library will stay open later." } }],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    });

    const provider = createDashScopeAsrProvider({
      apiKey: "sk-test-key",
      model: "qwen3-asr-flash",
      baseUrl: "https://dashscope.aliyuncs.com/compatible-mode/v1",
      fetchImpl: mockFetch as unknown as typeof fetch,
    });

    expect(provider.configured).toBe(true);
    const result = await provider.transcribe({
      audio: Buffer.from("fake-webm-bytes"),
      mimeType: "audio/webm;codecs=opus",
      language: "en",
    });

    expect(result).toEqual({
      text: "The library will stay open later.",
      provider: "dashscope",
      model: "qwen3-asr-flash",
    });
    expect(mockFetch).toHaveBeenCalledTimes(1);
    const [url, init] = mockFetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions");
    const parsed = JSON.parse(String(init.body));
    expect(parsed.model).toBe("qwen3-asr-flash");
    expect(parsed.asr_options).toEqual({ language: "en", enable_itn: false });
    expect(parsed.messages[0].content[0].input_audio.format).toBe("webm");
    expect(parsed.messages[0].content[0].input_audio.data).toContain("data:audio/webm;base64,");
  });

  it("rejects with 503 when DASHSCOPE_API_KEY is not configured", async () => {
    const provider = createDashScopeAsrProvider({ apiKey: "" });
    expect(provider.configured).toBe(false);
    await expect(
      provider.transcribe({ audio: Buffer.from("abc"), mimeType: "audio/webm" }),
    ).rejects.toMatchObject({ status: 503, body: { error: { code: "ASR_NOT_CONFIGURED" } } });
  });
});

describe("Shadowing HTTP API & Cloud Sync", () => {
  it("exposes public status and requires auth for evaluation routes", async () => {
    const stubAsr: ShadowingAsrProvider = {
      configured: true,
      provider: "dashscope",
      model: "qwen3-asr-flash",
      async transcribe() {
        return { text: "hello world", provider: "dashscope", model: "qwen3-asr-flash" };
      },
    };
    const app = await setupServer(stubAsr);

    const status = await app.request("/api/shadowing/status");
    expect(status.status).toBe(200);
    expect(status.data).toMatchObject({
      asrConfigured: true,
      provider: "dashscope",
      model: "qwen3-asr-flash",
      maxAudioBytes: 4096,
      limits: { perMinute: 2, perDay: 5 },
    });

    const unauth = await app.request("/api/shadowing/evaluate-text", {
      method: "POST",
      body: JSON.stringify({ expectedText: "hello world", recognizedText: "hello world" }),
    });
    expect(unauth.status).toBe(401);
  });

  it("evaluates audio via ASR, validates inputs, and enforces per-minute rate limit", async () => {
    const stubAsr: ShadowingAsrProvider = {
      configured: true,
      provider: "dashscope",
      model: "qwen3-asr-flash",
      async transcribe() {
        return {
          text: "I do not think it is ready",
          provider: "dashscope",
          model: "qwen3-asr-flash",
        };
      },
    };
    const app = await setupServer(stubAsr);
    const cookie = await app.login();
    const audioBase64 = Buffer.from("mock-audio-payload").toString("base64");

    // 1. 正常评测
    const ok1 = await app.request(
      "/api/shadowing/evaluate",
      {
        method: "POST",
        body: JSON.stringify({
          expectedText: "I don't think it's ready yet.",
          audioBase64,
          mimeType: "audio/webm;codecs=opus",
          durationSec: 4.5,
        }),
      },
      cookie,
    );
    expect(ok1.status).toBe(200);
    expect(ok1.data.grade).toBe("A");
    expect(ok1.data.score).toBe(83);
    expect(ok1.data.words[5]).toMatchObject({ text: "yet", status: "missing" });

    // 2. 格式和时长校验
    const badMime = await app.request(
      "/api/shadowing/evaluate",
      {
        method: "POST",
        body: JSON.stringify({ expectedText: "hi", audioBase64, mimeType: "image/png" }),
      },
      cookie,
    );
    expect(badMime.status).toBe(400);

    const tooLong = await app.request(
      "/api/shadowing/evaluate",
      {
        method: "POST",
        body: JSON.stringify({
          expectedText: "hi",
          audioBase64,
          mimeType: "audio/webm",
          durationSec: 40,
        }),
      },
      cookie,
    );
    expect(tooLong.status).toBe(400);

    const tooBig = await app.request(
      "/api/shadowing/evaluate",
      {
        method: "POST",
        body: JSON.stringify({
          expectedText: "hi",
          audioBase64: Buffer.alloc(4097, 1).toString("base64"),
          mimeType: "audio/webm",
        }),
      },
      cookie,
    );
    expect(tooBig.status).toBe(413);

    // 3. 触发每分钟限流（上限为 2 次）
    const ok2 = await app.request(
      "/api/shadowing/evaluate",
      {
        method: "POST",
        body: JSON.stringify({ expectedText: "hello", audioBase64, mimeType: "audio/webm" }),
      },
      cookie,
    );
    expect(ok2.status).toBe(200);

    const limited = await app.request(
      "/api/shadowing/evaluate",
      {
        method: "POST",
        body: JSON.stringify({ expectedText: "hello", audioBase64, mimeType: "audio/webm" }),
      },
      cookie,
    );
    expect(limited.status).toBe(429);
    expect(limited.data.error.code).toBe("SHADOWING_RATE_LIMITED");
  });

  it("persists shadowing progress in learning snapshot cloud sync", async () => {
    const app = await setupServer();
    const cookie = await app.login("13900139000");

    const snap = emptyLearningSnapshot();
    snap.shadowing = recordShadowingAttempt(
      emptyShadowingStore(),
      "cam20:t1-s1",
      2,
      "A",
      90,
      "2026-12-19T12:00:00.000Z",
    );

    const saved = await app.request(
      "/api/learning/sync",
      {
        method: "PUT",
        body: JSON.stringify({ baseRevision: 0, snapshot: snap }),
      },
      cookie,
    );
    expect(saved.status).toBe(200);
    expect(saved.data.snapshot.shadowing.sections["cam20:t1-s1"].sentences["2"].bestGrade).toBe("A");

    const loaded = await app.request("/api/learning/snapshot", {}, cookie);
    expect(loaded.status).toBe(200);
    expect(loaded.data.snapshot.shadowing).toEqual(snap.shadowing);
  });
});
