import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { request, type IncomingHttpHeaders, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { duplexPair } from "node:stream";
import type { DatabaseSync } from "node:sqlite";
import { createApp } from "../app.ts";
import { loadConfig, type Config } from "../config.ts";
import { openDb } from "../db.ts";
import { runMigrations } from "../migrate.ts";
import { MemoryStubSmsGateway } from "../sms/stub.ts";

let dir: string;
let db: DatabaseSync;
let config: Config;
let server: Server;
let stub: MemoryStubSmsGateway;

function call(
  method: string,
  path: string,
  body?: unknown,
  headers: Record<string, string> = {},
): Promise<{ status: number; data: any; headers: IncomingHttpHeaders }> {
  return new Promise((resolve, reject) => {
    const [client, peer] = duplexPair();
    server.emit("connection", peer);
    const payload = body === undefined ? "" : JSON.stringify(body);
    const req = request(
      {
        method,
        path: "/api/" + path,
        headers: {
          host: "localhost",
          "x-dicta-requested-with": "1",
          connection: "close",
          "content-length": Buffer.byteLength(payload),
          ...headers,
        },
        createConnection: () => client,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (chunk) => chunks.push(chunk));
        res.on("error", reject);
        res.on("end", () => {
          const raw = Buffer.concat(chunks).toString("utf8");
          const data = raw ? JSON.parse(raw) : null;
          resolve({ status: res.statusCode!, data, headers: res.headers });
        });
      },
    );
    req.on("error", reject);
    req.end(payload);
  });
}

async function login(phone: string) {
  await call("POST", "auth/sms/send", { phone });
  const verified = await call("POST", "auth/sms/verify", { phone, code: "123456", agreedLegal: true });
  return { cookie: verified.headers["set-cookie"]?.[0]?.split(";")[0] ?? "", userId: verified.data.user.id as string };
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "dicta-grade-"));
  config = loadConfig({ DB_PATH: join(dir, "db.sqlite"), DIALOGUE_AUDIO_DIR: join(dir, "audio") });
  db = openDb(config.dbPath);
  runMigrations(db);
  stub = new MemoryStubSmsGateway();
  server = createApp(db, config, stub, () => Date.parse("2026-12-18T08:00:00Z"));
});

afterEach(() => {
  db.close();
  rmSync(dir, { recursive: true, force: true });
});

describe("dialogue sentence grading", () => {
  it("hides the answer until the sentence is submitted, then grades only that sentence", async () => {
    const user = await login("13800003333");
    const other = await login("13900003333");
    const now = Date.parse("2026-12-18T08:00:00Z");
    const text = "Could we move the appointment to Friday?";
    const answer = "appointment";
    const charStart = text.indexOf(answer);
    const charEnd = charStart + answer.length;
    const audio = {
      provider: "fake",
      audio: "part-1.mp3",
      sha256: "abc",
      bytes: 4,
      durationSec: 12,
      initialDurationSec: 12,
      speed: 1,
      tempo: 1,
      inferenceMs: 1,
      encodeMs: 1,
      totalMs: 1,
      sentences: [
        {
          index: 0,
          speaker: "A",
          turn: 0,
          text,
          audio: "clips/part-1-00.mp3",
          start: 0,
          end: 4,
          blanks: [
            {
              id: "s0-b1",
              kind: "frequent",
              questionNo: null,
              answer,
              accepted: ["appointments"],
              charStart,
              charEnd,
              notePrompt: "move the ____",
            },
          ],
        },
        {
          index: 1,
          speaker: "B",
          turn: 1,
          text: "Thanks, that sounds much better.",
          audio: "clips/part-1-01.mp3",
          start: 4,
          end: 8,
          blanks: [],
        },
      ],
    };
    db.prepare(
      `INSERT INTO dialogue_jobs(id,user_id,exam,cycle,request_id,version,status,words_json,created_at,updated_at)
       VALUES(?,?,?,?,?,?,?,?,?,?)`,
    ).run("job-grade", user.userId, "ielts", 1, "req-grade", 1, "generating", "{}", now, now);
    const insertPart = db.prepare(
      `INSERT INTO dialogue_parts(job_id,part_no,version,status,targets_json,script_json,audio_json,retries_used,updated_at)
       VALUES(?,?,?,?,?,?,?,?,?)`,
    );
    insertPart.run(
      "job-grade",
      1,
      1,
      "ready",
      "[]",
      JSON.stringify({
        draft: { title: "Zebra Workshop Booking", turns: [], cues: {} },
        validation: { wordCount: 8, turnCount: 2 },
      }),
      JSON.stringify(audio),
      0,
      now,
    );
    insertPart.run("job-grade", 2, 1, "pending", "[]", null, null, 0, now);
    insertPart.run("job-grade", 3, 1, "synthesizing", "[]", null, null, 0, now);

    const hidden = await call("GET", "ai-dialogues/job-grade/parts/1", undefined, { cookie: user.cookie });
    expect(hidden.status).toBe(200);
    expect(JSON.stringify(hidden.data)).not.toContain('"answer":');
    expect(hidden.data.sentences[0].maskedText).toBe("Could we move the ____ to Friday?");

    const blocked = await call("POST", "ai-dialogues/job-grade/parts/2/sentences/0", { inputs: {} }, { cookie: user.cookie });
    expect(blocked.status).toBe(409);

    const wrong = await call(
      "POST",
      "ai-dialogues/job-grade/parts/1/sentences/0",
      { inputs: { "s0-b1": "appointmant" } },
      { cookie: user.cookie },
    );
    expect(wrong.status).toBe(200);
    expect(wrong.data.index).toBe(0);
    expect(wrong.data.text).toBe(text);
    expect(wrong.data.blanks).toEqual([
      expect.objectContaining({
        id: "s0-b1",
        input: "appointmant",
        answer,
        correct: false,
        errorType: "spelling",
      }),
    ]);
    expect(JSON.stringify(wrong.data)).not.toContain("Zebra");
    expect(JSON.stringify(wrong.data)).not.toContain("better");
    expect(JSON.stringify(wrong.data)).not.toContain("notePrompt");

    const accepted = await call(
      "POST",
      "ai-dialogues/job-grade/parts/1/sentences/0",
      { inputs: { "s0-b1": "appointments" } },
      { cookie: user.cookie },
    );
    expect(accepted.data.blanks[0]).toMatchObject({ correct: true, errorType: null, answer });

    const missing = await call(
      "POST",
      "ai-dialogues/job-grade/parts/1/sentences/0",
      { inputs: {} },
      { cookie: user.cookie },
    );
    expect(missing.data.blanks[0]).toMatchObject({ input: "", correct: false, errorType: "empty" });

    const stranger = await call(
      "POST",
      "ai-dialogues/job-grade/parts/1/sentences/0",
      { inputs: { "s0-b1": answer } },
      { cookie: other.cookie },
    );
    expect(stranger.status).toBe(404);

    const unknown = await call(
      "POST",
      "ai-dialogues/job-grade/parts/1/sentences/9",
      { inputs: {} },
      { cookie: user.cookie },
    );
    expect(unknown.status).toBe(404);
  });
});
