import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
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
import {
  chooseDialogueLane,
  completeDialogueJob,
  DeepSeekTtsProvider,
  DialogueWorker,
  HybridTtsProvider,
  KokoroLocalTtsProvider,
  pickVoiceCast,
  reserveDialogueWords,
  type RawPartDraft,
  type TtsProvider,
  type TtsSynthesizeRequest,
  type TtsSynthesizeResult,
  type WrongWordCandidate,
} from "./index.ts";

const WORDS = "apple bench candle daisy elbow forest glove hotel inlet jacket kettle lemon".split(" ");

function makeDraft(targets: string[]): RawPartDraft {
  return {
    title: "Booking arrangements",
    cues: Object.fromEntries(targets.map((w, i) => [w, `Detail item ${i + 1}`])),
    turns: Array.from({ length: 8 }, (_, i) => ({
      speaker: (i % 2 ? "B" : "A") as "A" | "B",
      text: `We can confirm this arrangement together after the afternoon meeting because everyone stays available until Friday${targets[i] ? ` for ${targets[i]}` : ""}.`,
    })),
  };
}

function makeMockFetch(words: readonly WrongWordCandidate[]) {
  let planCalls = 0;
  let writeCalls = 0;
  let reviewCalls = 0;
  const groups = [words.slice(0, 4), words.slice(4, 7), words.slice(7, 10)];

  const fetchImpl = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body ?? "{}")) as { messages: { role: string; content: string }[] };
    const sys = body.messages[0]?.content ?? "";
    const user = JSON.parse(body.messages[1]?.content ?? "{}") as { targets?: { answer: string }[] };
    let content: unknown;
    if (sys.startsWith("Group related targets")) {
      planCalls++;
      content = {
        groups: groups.map((g, idx) => ({
          scene: `Everyday scene ${idx + 1}`,
          targets: g.map((w) => ({ answer: w.answer, sense: "noun", usageNote: "Direct object" })),
        })),
      };
    } else if (sys.startsWith("Check:")) {
      reviewCalls++;
      content = { pass: true, issues: [] };
    } else {
      writeCalls++;
      content = makeDraft((user.targets ?? []).map((t) => t.answer));
    }
    return Response.json({
      usage: { prompt_tokens: 100, prompt_cache_hit_tokens: 20, completion_tokens: 80 },
      choices: [{ message: { content: JSON.stringify(content) } }],
    });
  });

  return { fetchImpl, counts: () => ({ planCalls, writeCalls, reviewCalls }) };
}

function makeFakeTts(opts?: { failPartOnce?: number }): TtsProvider & { calls: TtsSynthesizeRequest[] } {
  const calls: TtsSynthesizeRequest[] = [];
  let failedOnce = false;
  return {
    name: "fake_tts",
    calls,
    async synthesize(req: TtsSynthesizeRequest): Promise<TtsSynthesizeResult> {
      calls.push(req);
      if (opts?.failPartOnce === req.partNo && !failedOnce) {
        failedOnce = true;
        throw new Error("Simulated transient TTS crash on part " + req.partNo);
      }
      mkdirSync(join(req.outDir, "clips"), { recursive: true });
      const fullName = `part-${req.partNo}.mp3`;
      const fullBytes = Buffer.from(`ID3-FAKE-PART-${req.partNo}-AUDIO-DATA`);
      writeFileSync(join(req.outDir, fullName), fullBytes);
      let cursor = 0;
      const sentences = req.sentences.map((s, idx) => {
        const clipRel = `clips/part-${req.partNo}-${String(idx).padStart(2, "0")}.mp3`;
        writeFileSync(join(req.outDir, clipRel), Buffer.from(`CLIP-${req.partNo}-${idx}`));
        const start = cursor;
        const end = cursor + 6.0;
        cursor = end + 0.24;
        return { index: s.index, audio: clipRel, start, end };
      });
      return {
        provider: "fake_tts",
        audio: fullName,
        sha256: createHash("sha256").update(fullBytes).digest("hex"),
        bytes: fullBytes.length,
        durationSec: 48.5,
        initialDurationSec: 48.5,
        speed: 0.85,
        tempo: 1.0,
        inferenceMs: 120,
        encodeMs: 30,
        totalMs: 150,
        sentences,
      };
    },
    async close() {},
  };
}

let dir: string;
let db: DatabaseSync;
let config: Config;
let server: Server;
let stub: MemoryStubSmsGateway;
let now: number;

function call(
  method: string,
  path: string,
  body?: unknown,
  headers: Record<string, string> = {},
): Promise<{ status: number; data: any; raw: Buffer; headers: IncomingHttpHeaders; cookie: string }> {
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
        res.on("data", (c) => chunks.push(c));
        res.on("error", reject);
        res.on("end", () => {
          const raw = Buffer.concat(chunks);
          const ct = String(res.headers["content-type"] ?? "");
          const data = ct.startsWith("application/json") && raw.length ? JSON.parse(raw.toString("utf8")) : raw;
          resolve({ status: res.statusCode!, data, raw, headers: res.headers, cookie: res.headers["set-cookie"]?.[0] ?? "" });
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
  return { cookie: verified.cookie.split(";")[0]!, userId: verified.data.user.id as string };
}

async function syncWrongWords(cookie: string, answers: string[], baseRevision = 0) {
  const entries = answers.map((answer, i) => ({
    id: `wrong-first:0:cam20:t1s1:b${i}`,
    submissionId: `first:0:cam20:t1s1:${i}`,
    kind: "wrong",
    bookId: "cam20",
    sectionId: "t1s1",
    sentenceIndex: i,
    blankId: `b${i}`,
    answer,
    input: "",
    errorType: "misheard",
    epoch: 0,
    createdAt: `2026-12-18T00:00:${String(i).padStart(2, "0")}Z`,
  }));
  const res = await call(
    "PUT",
    "learning/sync",
    {
      baseRevision,
      snapshot: {
        version: 1,
        progress: { version: 1, sections: {} },
        notebook: { version: 1, epochs: {}, entries },
        notebookLinks: { version: 1, words: [], sentences: [], savedQuestions: [], removedPaperAttempts: [], redos: [] },
        paperActivity: { version: 1, drafts: {}, attempts: [] },
        meta: {
          sections: {},
          removedNotebookIds: {},
          removedLinkKeys: {},
          removedAttemptTombstones: {},
          restoredAttemptTombstones: {},
          clearedDrafts: {},
        },
      },
    },
    { cookie },
  );
  expect(res.status).toBe(200);
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "dicta-p2-"));
  config = loadConfig({ DB_PATH: join(dir, "db.sqlite"), DIALOGUE_AUDIO_DIR: join(dir, "audio") });
  db = openDb(config.dbPath);
  runMigrations(db);
  stub = new MemoryStubSmsGateway();
  now = Date.parse("2026-12-18T08:00:00Z");
  server = createApp(db, config, stub, () => now);
});

afterEach(() => {
  db.close();
  rmSync(dir, { recursive: true, force: true });
  vi.restoreAllMocks();
});

describe("Phase 2 voice cast, queue, failure recovery and HTTP routes", () => {
  it("picks same-accent male+female voices without immediate adjacent repeats", () => {
    let seed = 7;
    const rng = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
    const c1 = pickVoiceCast(undefined, rng);
    const c2 = pickVoiceCast(c1, rng);
    const c3 = pickVoiceCast(c2, rng);
    expect([c1.A, c1.B].some((v) => v.includes("f_")) && [c1.A, c1.B].some((v) => v.includes("m_"))).toBe(true);
    expect(c2).not.toEqual(c1);
    expect(c3).not.toEqual(c2);
  });

  it("handles Part 2 failure, preserves Part 1 & 3 + Part 2 text/voice, and retries ONLY Part 2 TTS", async () => {
    const user = await login("13800001111");
    await syncWrongWords(user.cookie, WORDS.slice(0, 10));

    // Create job via HTTP route
    const createRes = await call("POST", "ai-dialogues", { exam: "ielts", requestId: "req-1" }, { cookie: user.cookie });
    expect(createRes.status).toBe(202);
    expect(createRes.data.uiState).toBe("preparing");
    const jobId = createRes.data.jobId as string;

    // Idempotent duplicate request returns same job
    const dupRes = await call("POST", "ai-dialogues", { exam: "ielts", requestId: "req-1" }, { cookie: user.cookie });
    expect(dupRes.status).toBe(202);
    expect(dupRes.data.jobId).toBe(jobId);
    expect(dupRes.data.reusedExisting).toBe(true);

    const jobRow = db.prepare("SELECT words_json FROM dialogue_jobs WHERE id=?").get(jobId)!;
    const drawnWords = (JSON.parse(String(jobRow.words_json)) as { words: WrongWordCandidate[] }).words;
    const mockApi = makeMockFetch(drawnWords);
    const fakeTts = makeFakeTts({ failPartOnce: 2 });
    const readyEvents: number[] = [];

    const worker = new DialogueWorker({
      db,
      audioDir: config.dialogueAudioDir,
      apiKey: "mock",
      tts: fakeTts,
      fetchImpl: mockApi.fetchImpl,
      clock: () => now,
      onPartReady: (e) => readyEvents.push(e.partNo),
    });

    // Run 1: Part 1 & 3 succeed, Part 2 TTS fails -> partial
    await worker.runOnce();
    expect(readyEvents).toEqual([1, 3]);
    expect(mockApi.counts()).toEqual({ planCalls: 1, writeCalls: 3, reviewCalls: 3 });

    const partialStatus = await call("GET", `ai-dialogues/${jobId}`, undefined, { cookie: user.cookie });
    expect(partialStatus.status).toBe(200);
    expect(partialStatus.data.uiState).toBe("partial_failed");
    expect(partialStatus.data.playableParts).toEqual([1, 3]);
    expect(partialStatus.data.failedParts).toEqual([2]);
    expect(partialStatus.data.canRetry).toBe(true);

    // Words remain reserved during partial retry window (not prematurely marked used)
    const usedCountBeforeRetry = db.prepare("SELECT count(*) AS n FROM dialogue_words WHERE last_used_seq IS NOT NULL").get()?.n;
    expect(usedCountBeforeRetry).toBe(0);

    const part2VoiceBefore = partialStatus.data.parts[1].voice;

    // Playable Part 1 hides answers and raw text
    const part1Res = await call("GET", `ai-dialogues/${jobId}/parts/1`, undefined, { cookie: user.cookie });
    expect(part1Res.status).toBe(200);
    expect(part1Res.data.sentences.length).toBeGreaterThan(0);
    expect(JSON.stringify(part1Res.data)).not.toContain('"answer":');
    expect(part1Res.data.sentences.some((s: { maskedText: string }) => s.maskedText.includes("____"))).toBe(true);

    // Unfinished Part 2 returns 409
    const part2Blocked = await call("GET", `ai-dialogues/${jobId}/parts/2`, undefined, { cookie: user.cookie });
    expect(part2Blocked.status).toBe(409);

    // Private audio access + Range support + cross-user isolation
    const audioFull = await call("GET", `ai-dialogues/${jobId}/audio/part-1.mp3`, undefined, { cookie: user.cookie });
    expect(audioFull.status).toBe(200);
    expect(audioFull.headers["content-type"]).toBe("audio/mpeg");
    expect(audioFull.raw.toString()).toContain("ID3-FAKE-PART-1");

    const audioRange = await call("GET", `ai-dialogues/${jobId}/audio/part-1.mp3`, undefined, {
      cookie: user.cookie,
      range: "bytes=0-3",
    });
    expect(audioRange.status).toBe(206);
    expect(audioRange.raw.toString()).toBe("ID3-");

    const otherUser = await login("13900002222");
    const otherJob = await call("GET", `ai-dialogues/${jobId}`, undefined, { cookie: otherUser.cookie });
    expect(otherJob.status).toBe(404);
    const otherAudio = await call("GET", `ai-dialogues/${jobId}/audio/part-1.mp3`, undefined, { cookie: otherUser.cookie });
    expect(otherAudio.status).toBe(404);
    const traversal = await call("GET", `ai-dialogues/${jobId}/audio/../db.sqlite`, undefined, { cookie: user.cookie });
    expect(traversal.status).toBe(404);

    // Trigger retry via HTTP route -> run worker again
    const retryRes = await call("POST", `ai-dialogues/${jobId}/retry`, {}, { cookie: user.cookie });
    expect(retryRes.status).toBe(202);
    await worker.runOnce();

    // Verify ZERO extra plan/write/review calls and ONLY 1 extra TTS call for Part 2 with SAME voice!
    expect(mockApi.counts()).toEqual({ planCalls: 1, writeCalls: 3, reviewCalls: 3 });
    expect(fakeTts.calls.map((c) => c.partNo)).toEqual([1, 2, 3, 2]);
    expect(fakeTts.calls[3]!.voice).toEqual(part2VoiceBefore);

    const finalStatus = await call("GET", `ai-dialogues/${jobId}`, undefined, { cookie: user.cookie });
    expect(finalStatus.data.status).toBe("completed");
    expect(finalStatus.data.uiState).toBe("ready");
    expect(finalStatus.data.allReady).toBe(true);
    expect(finalStatus.data.playableParts).toEqual([1, 2, 3]);

    // All 10 words now marked used and cycle can restart!
    const usedCountAfter = db.prepare("SELECT count(*) AS n FROM dialogue_words WHERE last_used_seq IS NOT NULL").get()?.n;
    expect(usedCountAfter).toBe(10);

    const cycleRes = await call("POST", "ai-dialogues/cycles", { exam: "ielts" }, { cookie: user.cookie });
    expect(cycleRes.status).toBe(200);
    expect(cycleRes.data).toEqual({ ok: true, exam: "ielts", cycle: 2 });
  });

  it("recovers an abandoned job after worker crash and lease expiry without redoing ready parts", async () => {
    const user = await login("13800003333");
    const eligible = WORDS.slice(0, 10).map((w) => ({ wordKey: w, answer: w }));
    const res = reserveDialogueWords(db, { userId: user.userId, exam: "cet4", requestId: "crash-1", eligibleWords: eligible, now });
    expect(res.ok).toBe(true);
    if (!res.ok) return;

    const mockApi = makeMockFetch(res.words);
    const fakeTts = makeFakeTts();

    // Pre-seed crashed state: job in 'generating' with expired lease, plan saved, Part 1 already ready on disk!
    const plan = [res.words.slice(0, 4), res.words.slice(4, 7), res.words.slice(7, 10)].map((g, i) => ({
      scene: `Scene ${i + 1}`,
      targets: g.map((w) => ({ answer: w.answer, sense: "noun", usageNote: "Direct" })),
    }));
    const p1Audio = await fakeTts.synthesize({
      outDir: join(config.dialogueAudioDir, res.jobId),
      partNo: 1,
      voice: { lang: "en-gb", A: "bf_emma", B: "bm_george" },
      sentences: [{ index: 0, speaker: "A", turn: 0, text: "Test.", blanks: [] }],
    });
    fakeTts.calls.length = 0;

    db.prepare("UPDATE dialogue_jobs SET status='generating', plan_json=?, lease_owner='dead-worker', lease_expires_at=? WHERE id=?")
      .run(JSON.stringify(plan), now - 5000, res.jobId);
    db.prepare(`INSERT INTO dialogue_parts(job_id,part_no,version,status,targets_json,script_json,voice_json,audio_json,updated_at)
      VALUES(?,?,1,'ready',?,?,?,?,?)`).run(
      res.jobId, 1, JSON.stringify(plan[0]!.targets), JSON.stringify({ draft: makeDraft(plan[0]!.targets.map((t) => t.answer)), validation: { ok: true } }),
      JSON.stringify({ lang: "en-gb", A: "bf_emma", B: "bm_george" }), JSON.stringify({ ...p1Audio, sentences: [{ speaker: "A", turn: 0, text: "Test.", blanks: [], ...p1Audio.sentences[0] }] }), now,
    );
    db.prepare(`INSERT INTO dialogue_parts(job_id,part_no,version,status,targets_json,voice_json,updated_at) VALUES(?,?,1,'pending',?,?,?)`)
      .run(res.jobId, 2, JSON.stringify(plan[1]!.targets), JSON.stringify({ lang: "en-us", A: "af_heart", B: "am_michael" }), now);
    db.prepare(`INSERT INTO dialogue_parts(job_id,part_no,version,status,targets_json,voice_json,updated_at) VALUES(?,?,1,'pending',?,?,?)`)
      .run(res.jobId, 3, JSON.stringify(plan[2]!.targets), JSON.stringify({ lang: "en-gb", A: "bf_isabella", B: "bm_lewis" }), now);

    const recoveredWorker = new DialogueWorker({
      db,
      audioDir: config.dialogueAudioDir,
      apiKey: "mock",
      tts: fakeTts,
      fetchImpl: mockApi.fetchImpl,
      clock: () => now,
    });

    await recoveredWorker.runOnce();
    // Skipped plan and Part 1 completely! Only generated Parts 2 & 3!
    expect(mockApi.counts()).toEqual({ planCalls: 0, writeCalls: 2, reviewCalls: 2 });
    expect(fakeTts.calls.map((c) => c.partNo)).toEqual([2, 3]);

    const status = db.prepare("SELECT status FROM dialogue_jobs WHERE id=?").get(res.jobId)?.status;
    expect(status).toBe("completed");
  });

  it("returns structured needs_words when user has fewer than 10 wrong words", async () => {
    const user = await login("13800004444");
    await syncWrongWords(user.cookie, WORDS.slice(0, 4));
    const res = await call("POST", "ai-dialogues", { exam: "ielts", requestId: "few-1" }, { cookie: user.cookie });
    expect(res.status).toBe(200);
    expect(res.data).toMatchObject({ ok: false, uiState: "needs_words", reason: "too_few_words", totalEligible: 4, needed: 6 });
  });

  it("automatically restarts the persistent Kokoro worker process once if it crashes mid-request", async () => {
    const crashMarker = join(dir, "crashed-once");
    const fakeScript = join(dir, "fake_kokoro.py");
    writeFileSync(
      fakeScript,
      `import json, os, sys
print(json.dumps({"event": "ready", "loadMs": 1}), flush=True)
for line in sys.stdin:
    req = json.loads(line)
    if req.get("cmd") == "shutdown":
        print(json.dumps({"id": req["id"], "ok": True}), flush=True)
        break
    if not os.path.exists(${JSON.stringify(crashMarker)}):
        open(${JSON.stringify(crashMarker)}, "w").write("1")
        sys.exit(137)
    print(json.dumps({
        "id": req["id"], "ok": True, "audio": "part-1.mp3", "sha256": "abc", "bytes": 100,
        "durationSec": 46.2, "initialDurationSec": 46.2, "speed": 0.85, "tempo": 1.0,
        "inferenceMs": 10, "encodeMs": 5, "totalMs": 15,
        "sentences": [{"index": 0, "audio": "clips/part-1-00.mp3", "start": 0.0, "end": 4.2}]
    }), flush=True)
`,
    );
    const provider = new KokoroLocalTtsProvider({
      pythonPath: "python3",
      modelDir: dir,
      scriptPath: fakeScript,
    });
    try {
      const result = await provider.synthesize({
        outDir: join(dir, "out"),
        partNo: 1,
        voice: { lang: "en-gb", A: "bf_emma", B: "bm_george" },
        sentences: [{ index: 0, speaker: "A", turn: 0, text: "Hello there.", blanks: [] }],
      });
      expect(result.audio).toBe("part-1.mp3");
      expect(result.durationSec).toBe(46.2);
    } finally {
      await provider.close();
    }
  });

  it("routes first set to fast_cloud, subsequent sets to bg_local, and falls back to fast_cloud on backlog", async () => {
    const user = await login("13800005555");
    expect(chooseDialogueLane(db, { userId: user.userId, exam: "ielts" })).toBe("fast_cloud");

    // Insert one completed set -> next set routes to bg_local
    db.prepare(
      `INSERT INTO dialogue_jobs(id,user_id,exam,cycle,request_id,version,status,words_json,created_at,updated_at)
       VALUES('done-1',?, 'ielts', 1, 'r0', 1, 'completed', '{"words":[]}', ?, ?)`,
    ).run(user.userId, now, now);
    expect(chooseDialogueLane(db, { userId: user.userId, exam: "ielts" })).toBe("bg_local");
    expect(chooseDialogueLane(db, { userId: user.userId, exam: "ielts", priority: "fast" })).toBe("fast_cloud");

    // Seed 2 queued bg_local jobs with maxLocalBacklog=2 -> falls back to fast_cloud
    for (let i = 1; i <= 2; i++) {
      db.prepare(
        `INSERT INTO dialogue_jobs(id,user_id,exam,cycle,request_id,version,status,words_json,created_at,updated_at)
         VALUES(?, ?, 'ielts', 1, ?, 1, 'reserved', '{"words":[],"lane":"bg_local"}', ?, ?)`,
      ).run(`bg-${i}`, user.userId, `r-bg-${i}`, now, now);
    }
    expect(chooseDialogueLane(db, { userId: user.userId, exam: "ielts", maxLocalBacklog: 2 })).toBe("fast_cloud");

    // HybridTtsProvider delegates by lane
    const fast = makeFakeTts();
    const slow = makeFakeTts();
    const hybrid = new HybridTtsProvider({ fastProvider: fast, slowProvider: slow });
    await hybrid.synthesize({
      outDir: join(dir, "h1"),
      partNo: 1,
      lane: "fast_cloud",
      voice: { lang: "en-gb", A: "bf_emma", B: "bm_george" },
      sentences: [{ index: 0, speaker: "A", turn: 0, text: "Hi.", blanks: [] }],
    });
    await hybrid.synthesize({
      outDir: join(dir, "h2"),
      partNo: 2,
      lane: "bg_local",
      voice: { lang: "en-gb", A: "bf_emma", B: "bm_george" },
      sentences: [{ index: 0, speaker: "B", turn: 0, text: "Hello.", blanks: [] }],
    });
    expect(fast.calls.map((c) => c.partNo)).toEqual([1]);
    expect(slow.calls.map((c) => c.partNo)).toEqual([2]);
  });

  it("synthesizes, stitches, encodes, and verifies full + clip MP3s via DeepSeekTtsProvider", async () => {
    // Build a valid 2-second 24kHz mono 16-bit PCM WAV buffer with a 440Hz tone
    function makeToneWav(seconds: number): Buffer {
      const rate = 24000;
      const numSamples = Math.round(rate * seconds);
      const dataBytes = numSamples * 2;
      const buf = Buffer.alloc(44 + dataBytes);
      buf.write("RIFF", 0);
      buf.writeUInt32LE(36 + dataBytes, 4);
      buf.write("WAVEfmt ", 8);
      buf.writeUInt32LE(16, 16);
      buf.writeUInt16LE(1, 20); // PCM
      buf.writeUInt16LE(1, 22); // mono
      buf.writeUInt32LE(rate, 24);
      buf.writeUInt32LE(rate * 2, 28);
      buf.writeUInt16LE(2, 32);
      buf.writeUInt16LE(16, 34);
      buf.write("data", 36);
      buf.writeUInt32LE(dataBytes, 40);
      for (let i = 0; i < numSamples; i++) {
        buf.writeInt16LE(Math.round(Math.sin((2 * Math.PI * 440 * i) / rate) * 12000), 44 + i * 2);
      }
      return buf;
    }

    const tone = makeToneWav(6.0);
    const seenVoices: string[] = [];
    const fetchImpl = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body ?? "{}")) as { voice_id: string };
      seenVoices.push(body.voice_id);
      return new Response(new Uint8Array(tone), { status: 200, headers: { "Content-Type": "audio/wav" } });
    });

    const provider = new DeepSeekTtsProvider({ apiKey: "mock", fetchImpl, concurrency: 2 });
    const sentences = Array.from({ length: 8 }, (_, i) => ({
      index: i,
      speaker: (i % 2 ? "B" : "A") as "A" | "B",
      turn: i,
      text: `Sentence number ${i + 1}.`,
      blanks: [],
    }));
    const res = await provider.synthesize({
      outDir: join(dir, "ds-out"),
      partNo: 1,
      voice: { lang: "en-gb", A: "bf_emma", B: "bm_george" },
      sentences,
    });
    expect(res.provider).toBe("deepseek_tts");
    expect(res.audio).toBe("part-1.mp3");
    expect(res.durationSec).toBeGreaterThanOrEqual(45);
    expect(res.durationSec).toBeLessThanOrEqual(55);
    expect(res.sentences).toHaveLength(8);
    expect(seenVoices.filter((v) => v === "stella")).toHaveLength(4);
    expect(seenVoices.filter((v) => v === "tide")).toHaveLength(4);
  });

  it("lists current user's non-released jobs for an exam newest-first and isolates other users/exams", async () => {
    const u1 = await login("13800006666");
    const u2 = await login("13800007777");
    const ins = db.prepare(
      `INSERT INTO dialogue_jobs(id,user_id,exam,cycle,request_id,version,status,words_json,created_at,updated_at)
       VALUES(?,?,?,?,?,1,?,'{"words":[]}',?,?)`,
    );
    ins.run("job-old", u1.userId, "ielts", 1, "r1", "completed", now - 2000, now - 2000);
    ins.run("job-new", u1.userId, "ielts", 1, "r2", "partial", now - 1000, now - 1000);
    ins.run("job-rel", u1.userId, "ielts", 1, "r3", "released", now - 500, now - 500);
    ins.run("job-cet4", u1.userId, "cet4", 1, "r4", "completed", now - 100, now - 100);
    ins.run("job-u2", u2.userId, "ielts", 1, "r5", "completed", now, now);

    const res = await call("GET", "ai-dialogues?exam=ielts", undefined, { cookie: u1.cookie });
    expect(res.status).toBe(200);
    expect(res.data.jobs.map((j: { jobId: string }) => j.jobId)).toEqual(["job-new", "job-old"]);

    const bad = await call("GET", "ai-dialogues?exam=unknown", undefined, { cookie: u1.cookie });
    expect(bad.status).toBe(400);
  });

  it("silently auto-tops up with oldest used words when fewer than 10 fresh words remain", async () => {
    const user = await login("13800008888");
    await syncWrongWords(user.cookie, WORDS.slice(0, 12));

    const first = await call("POST", "ai-dialogues", { exam: "ielts", requestId: "auto-top-1" }, { cookie: user.cookie });
    expect(first.status).toBe(202);
    expect(first.data.ok).toBe(true);
    const done = completeDialogueJob(db, { jobId: first.data.jobId, expectedVersion: 1, now: now + 1000 });
    expect(done.ok).toBe(true);

    // Explicitly passing allowReuse: false still blocks with needs_top_up
    const blocked = await call(
      "POST",
      "ai-dialogues",
      { exam: "ielts", requestId: "auto-top-optout", allowReuse: false },
      { cookie: user.cookie },
    );
    expect(blocked.status).toBe(200);
    expect(blocked.data).toMatchObject({ ok: false, reason: "needs_top_up", freshAvailable: 2, needed: 8 });

    // Default call (no allowReuse flag) silently auto-tops up 2 fresh + 8 old
    const second = await call("POST", "ai-dialogues", { exam: "ielts", requestId: "auto-top-2" }, { cookie: user.cookie });
    expect(second.status).toBe(202);
    expect(second.data.ok).toBe(true);
    const row = db.prepare("SELECT words_json FROM dialogue_jobs WHERE id=?").get(second.data.jobId) as { words_json: string };
    const draw = JSON.parse(row.words_json) as { words: unknown[]; freshCount: number; reusedOldCount: number };
    expect(draw.words).toHaveLength(10);
    expect(draw.freshCount).toBe(2);
    expect(draw.reusedOldCount).toBe(8);
  });
});
