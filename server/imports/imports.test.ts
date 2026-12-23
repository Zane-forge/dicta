import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../app.ts";
import { loadConfig } from "../config.ts";
import { openDb } from "../db.ts";
import { runMigrations } from "../migrate.ts";
import type { SmsGateway } from "../sms/pnvs.ts";
import type { ImportOcrProvider } from "./ocr.ts";
import type { ImportJobRunner } from "./runner.ts";

const VALID_PNG_BASE64 = Buffer.concat([
  Buffer.from("89504e470d0a1a0a", "hex"),
  Buffer.from("0000000d49484452", "hex"),
]).toString("base64");

function makeWords(n: number): string {
  return Array.from({ length: n }, (_, i) => `campus${i}`).join(" ");
}

function fakeSms(): SmsGateway {
  return {
    configured: true,
    async send() {
      return { bizId: "biz-1", requestId: "req-1" };
    },
    async verify(_phone: string, _challengeId: string, code: string) {
      return code === "123456";
    },
  };
}

function writeFakeMaterialFiles(outDir: string) {
  mkdirSync(outDir, { recursive: true });
  writeFileSync(
    join(outDir, "section.json"),
    JSON.stringify({
      id: "t1s1",
      test: 1,
      section: 1,
      title: "Quiet Room",
      sentences: [
        { index: 0, text: "First sentence on campus.", start: 0, end: 4.5 },
        { index: 1, text: "Second sentence in library.", start: 4.5, end: 9.0 },
        { index: 2, text: "Third sentence with garden.", start: 9.0, end: 14.0 },
      ],
    }),
  );
  writeFileSync(
    join(outDir, "questions.json"),
    JSON.stringify([
      {
        stem: "Where did it open?",
        options: ["Library", "Lab", "Gym", "Cafe"],
        answer: 0,
        evidenceIndex: 0,
        phrase: "on campus",
        explanation: "原文提到校园。",
      },
      {
        stem: "What is in the room?",
        options: ["Chairs", "Desks", "Beds", "TVs"],
        answer: 0,
        evidenceIndex: 1,
        phrase: "in library",
        explanation: "原文提到图书馆。",
      },
      {
        stem: "What is the view?",
        options: ["Garden", "Lake", "Street", "Roof"],
        answer: 0,
        evidenceIndex: 2,
        phrase: "with garden",
        explanation: "原文提到花园。",
      },
    ]),
  );
  writeFileSync(join(outDir, "audio.mp3"), Buffer.from("ID3FAKEAUDIOBYTES0123456789"));
}

async function loginUser(baseUrl: string, phone: string): Promise<string> {
  const sendRes = await fetch(`${baseUrl}/api/auth/sms/send`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Dicta-Requested-With": "1" },
    body: JSON.stringify({ phone }),
  });
  const sendJson = (await sendRes.json()) as { challengeId: string };
  const verifyRes = await fetch(`${baseUrl}/api/auth/sms/verify`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Dicta-Requested-With": "1" },
    body: JSON.stringify({
      phone,
      code: "123456",
      agreedLegal: true,
    }),
  });
  const cookie = verifyRes.headers.get("set-cookie")?.split(";")[0] ?? "";
  expect(cookie).toContain("dicta_sid=");
  return cookie;
}

describe("imports API", () => {
  let workDir: string;
  let baseUrl: string;
  let server: ReturnType<typeof createApp>;
  let db: ReturnType<typeof openDb>;
  let shouldFailJob = false;
  let runnerCalls = 0;

  beforeEach(async () => {
    workDir = mkdtempSync(join(tmpdir(), "dicta-imports-test-"));
    shouldFailJob = false;
    runnerCalls = 0;
    const config = loadConfig({
      DB_PATH: join(workDir, "dicta.sqlite"),
      IMPORT_MATERIALS_DIR: join(workDir, "imports"),
      IMPORT_FREE_DAILY_LIMIT: "1",
      IMPORT_MAX_IMAGE_BYTES: String(256 * 1024),
    });
    db = openDb(config.dbPath);
    runMigrations(db, config.pointsPolicy);

    const fakeOcr: ImportOcrProvider = {
      configured: true,
      model: "qwen-vl-ocr",
      async recognizeImages(images) {
        const pageTexts = images.map((_, i) => `Page ${i + 1} ${makeWords(30)}`);
        const text = pageTexts.join("\n\n");
        return { text, wordCount: images.length * 31, pageTexts, model: "qwen-vl-ocr" };
      },
    };

    const fakeRunner: ImportJobRunner = async (input) => {
      runnerCalls += 1;
      input.onStage("generating_audio");
      await new Promise((r) => setTimeout(r, 15));
      if (shouldFailJob) {
        throw new Error("Simulated TTS failure");
      }
      input.onStage("generating_questions");
      await new Promise((r) => setTimeout(r, 15));
      writeFakeMaterialFiles(input.outDir);
      return {
        title: "Quiet Room",
        summary: "A quiet library room",
        difficulty: "B1",
        wordCount: 85,
        durationSec: 34,
        questionCount: 3,
        voice: "af_heart",
        accent: "en-us",
      };
    };

    server = createApp(db, config, fakeSms(), () => Date.UTC(2026, 11, 22, 4, 0, 0), undefined, undefined, undefined, fakeOcr, fakeRunner);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
    const addr = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  afterEach(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    db.close();
    rmSync(workDir, { recursive: true, force: true });
  });

  it("blocks unauthenticated requests with 401", async () => {
    const res = await fetch(`${baseUrl}/api/imports/quota`);
    expect(res.status).toBe(401);
  });

  it("validates 79 / 80 / 450 / 451 words and enforces OCR image rules", async () => {
    const cookie = await loginUser(baseUrl, "13800138001");
    const headers = {
      "Content-Type": "application/json",
      "X-Dicta-Requested-With": "1",
      Cookie: cookie,
    };

    // 79 words -> 400
    const shortRes = await fetch(`${baseUrl}/api/imports/jobs`, {
      method: "POST",
      headers,
      body: JSON.stringify({ exam: "cet4", sourceType: "text", text: makeWords(79), requestId: "req-short-01" }),
    });
    expect(shortRes.status).toBe(400);

    // 451 words -> 400
    const longRes = await fetch(`${baseUrl}/api/imports/jobs`, {
      method: "POST",
      headers,
      body: JSON.stringify({ exam: "cet4", sourceType: "text", text: makeWords(451), requestId: "req-long-001" }),
    });
    expect(longRes.status).toBe(400);

    // 4 images -> 400
    const tooManyImg = await fetch(`${baseUrl}/api/imports/ocr`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        images: Array.from({ length: 4 }, () => ({ data: VALID_PNG_BASE64 })),
      }),
    });
    expect(tooManyImg.status).toBe(400);

    // Non-image bytes -> 400
    const badImg = await fetch(`${baseUrl}/api/imports/ocr`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        images: [{ data: Buffer.from("not-an-image-at-all").toString("base64") }],
      }),
    });
    expect(badImg.status).toBe(400);

    // Valid 3 images -> 200 in order
    const okOcr = await fetch(`${baseUrl}/api/imports/ocr`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        images: [{ data: VALID_PNG_BASE64 }, { data: VALID_PNG_BASE64 }, { data: VALID_PNG_BASE64 }],
      }),
    });
    expect(okOcr.status).toBe(200);
    const ocrJson = (await okOcr.json()) as { pageTexts: string[]; wordCount: number };
    expect(ocrJson.pageTexts).toHaveLength(3);
    expect(ocrJson.pageTexts[0]).toContain("Page 1");
    expect(ocrJson.pageTexts[2]).toContain("Page 3");
  });

  it("does not consume quota on failure, prevents duplicate submit, enforces quota, and isolates accounts", async () => {
    const cookieA = await loginUser(baseUrl, "13800138002");
    const cookieB = await loginUser(baseUrl, "13800138003");
    const headersA = {
      "Content-Type": "application/json",
      "X-Dicta-Requested-With": "1",
      Cookie: cookieA,
    };

    // 1. Failing job does not consume quota
    shouldFailJob = true;
    const failCreate = await fetch(`${baseUrl}/api/imports/jobs`, {
      method: "POST",
      headers: headersA,
      body: JSON.stringify({ exam: "cet4", sourceType: "text", text: makeWords(80), requestId: "req-fail-001" }),
    });
    expect(failCreate.status).toBe(200);
    const failJobId = ((await failCreate.json()) as { job: { id: string } }).job.id;
    await new Promise((r) => setTimeout(r, 80));

    const failPoll = await fetch(`${baseUrl}/api/imports/jobs/${failJobId}`, { headers: { Cookie: cookieA } });
    const failStatus = (await failPoll.json()) as { job: { status: string } };
    expect(failStatus.job.status).toBe("failed");

    const quotaAfterFail = (await (
      await fetch(`${baseUrl}/api/imports/quota`, { headers: { Cookie: cookieA } })
    ).json()) as { remaining: number };
    expect(quotaAfterFail.remaining).toBe(1);

    // 2. Succeeding job + idempotent duplicate requestId
    shouldFailJob = false;
    const create1 = await fetch(`${baseUrl}/api/imports/jobs`, {
      method: "POST",
      headers: headersA,
      body: JSON.stringify({ exam: "ielts", sourceType: "text", text: makeWords(450), requestId: "req-ok-00001" }),
    });
    expect(create1.status).toBe(200);
    const job1 = ((await create1.json()) as { job: { id: string } }).job;

    // Duplicate requestId returns same job without spawning another runner
    const createDup = await fetch(`${baseUrl}/api/imports/jobs`, {
      method: "POST",
      headers: headersA,
      body: JSON.stringify({ exam: "ielts", sourceType: "text", text: makeWords(450), requestId: "req-ok-00001" }),
    });
    expect(createDup.status).toBe(200);
    expect(((await createDup.json()) as { job: { id: string } }).job.id).toBe(job1.id);
    expect(runnerCalls).toBe(2);

    await new Promise((r) => setTimeout(r, 100));
    const doneRes = (await (
      await fetch(`${baseUrl}/api/imports/jobs/${job1.id}`, { headers: { Cookie: cookieA } })
    ).json()) as { job: { status: string; materialId: string } };
    expect(doneRes.job.status).toBe("completed");
    expect(doneRes.job.materialId).toBeTruthy();

    // 3. Quota exhausted on 2nd generation today
    const secondRes = await fetch(`${baseUrl}/api/imports/jobs`, {
      method: "POST",
      headers: headersA,
      body: JSON.stringify({ exam: "cet6", sourceType: "text", text: makeWords(120), requestId: "req-second-1" }),
    });
    expect(secondRes.status).toBe(429);

    // 4. Owner can list & read detail & audio (with Range), Account B is isolated
    const listA = await fetch(`${baseUrl}/api/imports`, {
      headers: { Cookie: cookieA },
    });
    expect(listA.status).toBe(200);
    const listABody = (await listA.json()) as { items: Array<{ id: string }> };
    expect(listABody.items.map((item) => item.id)).toEqual([doneRes.job.materialId]);

    const listB = await fetch(`${baseUrl}/api/imports`, {
      headers: { Cookie: cookieB },
    });
    expect(listB.status).toBe(200);
    const listBBody = (await listB.json()) as { items: Array<{ id: string }> };
    expect(listBBody.items).toEqual([]);

    const detailA = await fetch(`${baseUrl}/api/imports/${doneRes.job.materialId}`, {
      headers: { Cookie: cookieA },
    });
    expect(detailA.status).toBe(200);

    const audioRangeA = await fetch(`${baseUrl}/api/imports/${doneRes.job.materialId}/audio`, {
      headers: { Cookie: cookieA, Range: "bytes=0-9" },
    });
    expect(audioRangeA.status).toBe(206);
    expect((await audioRangeA.arrayBuffer()).byteLength).toBe(10);

    const jobB = await fetch(`${baseUrl}/api/imports/jobs/${job1.id}`, { headers: { Cookie: cookieB } });
    expect(jobB.status).toBe(404);
    const detailB = await fetch(`${baseUrl}/api/imports/${doneRes.job.materialId}`, {
      headers: { Cookie: cookieB },
    });
    expect(detailB.status).toBe(404);
    const audioB = await fetch(`${baseUrl}/api/imports/${doneRes.job.materialId}/audio`, {
      headers: { Cookie: cookieB },
    });
    expect(audioB.status).toBe(404);
  });

  it("recovers interrupted jobs on boot and reaps stale in-flight jobs on quota read", async () => {
    const { recoverInterruptedImportJobs, STALE_IMPORT_JOB_MS } = await import("./service.ts");
    const now = Date.now();
    const cookie = await loginUser(baseUrl, "13800138077");
    const userRow = db.prepare("SELECT id FROM users WHERE phone='13800138077'").get() as { id: string };
    const staleAt = 1_000_000;
    expect(STALE_IMPORT_JOB_MS).toBeGreaterThan(0);

    db.prepare(
      `INSERT INTO import_jobs(id,user_id,exam,source_type,request_id,day_key,word_count,status,created_at,updated_at)
       VALUES('stale-job-0001',?,'ielts','text','req-stale-1','2026-12-22',334,'generating_audio',?,?)`,
    ).run(userRow.id, staleAt, staleAt);

    const quotaAfterStale = await fetch(`${baseUrl}/api/imports/quota`, { headers: { Cookie: cookie } });
    expect(quotaAfterStale.status).toBe(200);
    const quotaBody = (await quotaAfterStale.json()) as { activeJob: unknown };
    expect(quotaBody.activeJob).toBeNull();

    const staleRow = db.prepare("SELECT status, error_code FROM import_jobs WHERE id='stale-job-0001'").get() as {
      status: string;
      error_code: string;
    };
    expect(staleRow).toEqual({ status: "failed", error_code: "IMPORT_TIMEOUT" });

    db.prepare(
      `INSERT INTO import_jobs(id,user_id,exam,source_type,request_id,day_key,word_count,status,created_at,updated_at)
       VALUES('boot-job-0002',?,'cet4','text','req-boot-2','2026-12-23',200,'generating_audio',?,?)`,
    ).run(userRow.id, now - 5_000, now - 5_000);

    const recovered = recoverInterruptedImportJobs(db, now);
    expect(recovered).toBe(1);

    const bootRow = db.prepare("SELECT status, error_code FROM import_jobs WHERE id='boot-job-0002'").get() as {
      status: string;
      error_code: string;
    };
    expect(bootRow).toEqual({ status: "failed", error_code: "IMPORT_INTERRUPTED" });
  });
});
