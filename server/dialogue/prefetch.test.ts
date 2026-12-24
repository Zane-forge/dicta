import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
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
  cleanupInactivePrefetchJobs,
  DialogueWorker,
  enqueueDialoguePrefetch,
  reserveDialogueWords,
  safeRemoveJobAudioDir,
  validateDialoguePart,
  type RawPartDraft,
  type TtsProvider,
  type TtsSynthesizeRequest,
  type TtsSynthesizeResult,
  type WrongWordCandidate,
} from "./index.ts";

const WORDS = "apple bench candle daisy elbow forest glove hotel inlet jacket kettle lemon mango nectar".split(" ");

function makeDraft(targets: string[], singleSpeaker = false): RawPartDraft {
  return {
    title: "Booking arrangements",
    cues: Object.fromEntries(targets.map((w, i) => [w, `Detail item ${i + 1}`])),
    turns: Array.from({ length: 8 }, (_, i) => ({
      speaker: (singleSpeaker ? "A" : i % 2 ? "B" : "A") as "A" | "B",
      text: `We can confirm this arrangement together after the afternoon meeting because everyone stays available until Friday${targets[i] ? ` for ${targets[i]}` : ""}.`,
    })),
  };
}

function makeMockFetch(words: readonly WrongWordCandidate[], singleSpeaker = false) {
  const groups = [words.slice(0, 4), words.slice(4, 7), words.slice(7, 10)];
  return vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body ?? "{}")) as { messages: { role: string; content: string }[] };
    const sys = body.messages[0]?.content ?? "";
    const user = JSON.parse(body.messages[1]?.content ?? "{}") as { targets?: { answer: string }[]; kind?: string };
    let content: unknown;
    if (sys.startsWith("Group related targets")) {
      content = {
        groups: groups.map((g, idx) => ({
          scene: `Everyday scene ${idx + 1}`,
          targets: g.map((w) => ({ answer: w.answer, sense: "noun", usageNote: "Direct object" })),
        })),
      };
    } else if (sys.startsWith("Check:")) {
      content = { pass: true, issues: [] };
    } else {
      const mono = singleSpeaker || (user.kind !== undefined && user.kind !== "dialogue");
      content = makeDraft((user.targets ?? []).map((t) => t.answer), mono);
    }
    return Response.json({
      usage: { prompt_tokens: 100, prompt_cache_hit_tokens: 20, completion_tokens: 80 },
      choices: [{ message: { content: JSON.stringify(content) } }],
    });
  });
}

function makeFakeTts(opts?: { failPart?: number }): TtsProvider & { calls: TtsSynthesizeRequest[] } {
  const calls: TtsSynthesizeRequest[] = [];
  return {
    name: "fake_tts",
    calls,
    async synthesize(req: TtsSynthesizeRequest): Promise<TtsSynthesizeResult> {
      calls.push(req);
      if (opts?.failPart === req.partNo) {
        throw new Error(`Simulated TTS failure on part ${req.partNo}`);
      }
      mkdirSync(join(req.outDir, "clips"), { recursive: true });
      const fullName = `part-${req.partNo}.mp3`;
      const fullBytes = Buffer.from(`ID3-FAKE-PART-${req.partNo}-AUDIO`);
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
        durationSec: 48.0,
        initialDurationSec: 48.0,
        speed: 0.85,
        tempo: 1.0,
        inferenceMs: 50,
        encodeMs: 10,
        totalMs: 60,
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

async function syncWrongWords(cookie: string, answers: string[], baseRevision = 0, bookId = "cam20") {
  const entries = answers.map((answer, i) => ({
    id: `wrong-first:0:${bookId}:t1s1:b${i}`,
    submissionId: `first:0:${bookId}:t1s1:${i}`,
    kind: "wrong",
    bookId,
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
        version: 2,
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
  return res.data.revision as number;
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "dicta-prefetch-"));
  config = loadConfig({
    DB_PATH: join(dir, "db.sqlite"),
    DIALOGUE_AUDIO_DIR: join(dir, "audio"),
    DIALOGUE_PREFETCH_ENABLED: "true",
    DIALOGUE_PREFETCH_TTL_DAYS: "30",
    DIALOGUE_STAGED_REVEAL_MS: "15000",
  });
  db = openDb(config.dbPath);
  runMigrations(db);
  now = Date.parse("2026-12-24T08:00:00Z");
  server = createApp(db, config, new MemoryStubSmsGateway(), () => now);
});

afterEach(() => {
  db.close();
  rmSync(dir, { recursive: true, force: true });
  vi.restoreAllMocks();
});

describe("Dialogue background prefetch, promotion, staged reveal, and 30-day cleanup", () => {
  it("enforces >=10 wrong-word threshold, max 1 unclaimed prefetch per exam, and hides unclaimed sets from user APIs", async () => {
    const user = await login("13811110001");

    // 9 words: below threshold -> no prefetch created
    const rev1 = await syncWrongWords(user.cookie, WORDS.slice(0, 9), 0, "cam20");
    expect(db.prepare("SELECT count(*) AS n FROM dialogue_jobs").get()?.n).toBe(0);

    // 12 words: triggers 1 low-cost bg_local prefetch for ielts only
    const rev2 = await syncWrongWords(user.cookie, WORDS.slice(0, 12), rev1, "cam20");
    const jobsAfter12 = db.prepare("SELECT id, exam, is_prefetch, claimed_at, status, words_json FROM dialogue_jobs").all();
    expect(jobsAfter12).toHaveLength(1);
    const prefJob = jobsAfter12[0]!;
    expect(prefJob.exam).toBe("ielts");
    expect(Number(prefJob.is_prefetch)).toBe(1);
    expect(prefJob.claimed_at).toBeNull();
    expect(prefJob.status).toBe("reserved");
    expect(JSON.parse(String(prefJob.words_json)).lane).toBe("bg_local");

    // Re-syncing does NOT create a second prefetch (cap = 1)
    await syncWrongWords(user.cookie, WORDS.slice(0, 14), rev2, "cam20");
    expect(db.prepare("SELECT count(*) AS n FROM dialogue_jobs WHERE user_id=? AND exam='ielts'").get(user.userId)?.n).toBe(1);

    // Unclaimed prefetch is completely invisible on GET list, GET detail, parts, and audio
    const listRes = await call("GET", "ai-dialogues?exam=ielts", undefined, { cookie: user.cookie });
    expect(listRes.status).toBe(200);
    expect(listRes.data.jobs).toEqual([]);

    const detailRes = await call("GET", `ai-dialogues/${String(prefJob.id)}`, undefined, { cookie: user.cookie });
    expect(detailRes.status).toBe(404);

    // Complete the prefetch via worker -> still hidden until claimed, and words stay reserved (not consumed yet)
    const words = JSON.parse(String(prefJob.words_json)).words as WrongWordCandidate[];
    const tts = makeFakeTts();
    const worker = new DialogueWorker({
      db,
      audioDir: config.dialogueAudioDir,
      contentDir: config.dialogueContentDir,
      apiKey: "mock",
      tts,
      fetchImpl: makeMockFetch(words),
      clock: () => now,
    });
    await worker.runOnce();
    expect(tts.calls.every((c) => c.lane === "bg_local")).toBe(true);

    const listAfterComplete = await call("GET", "ai-dialogues?exam=ielts", undefined, { cookie: user.cookie });
    expect(listAfterComplete.data.jobs).toEqual([]);
    const usedBeforeClaim = db.prepare("SELECT count(*) AS n FROM dialogue_words WHERE last_used_seq IS NOT NULL").get()?.n;
    expect(usedBeforeClaim).toBe(0);

    // User clicks Generate -> atomically claims ready prefetch with stagedReveal=true + 15000ms + replenishes next prefetch (0->1)
    const claimRes = await call(
      "POST",
      "ai-dialogues",
      { exam: "ielts", requestId: "claim-ready-1" },
      { cookie: user.cookie },
    );
    expect(claimRes.status).toBe(202);
    expect(claimRes.data.ok).toBe(true);
    expect(claimRes.data.jobId).toBe(String(prefJob.id));
    expect(claimRes.data.stagedReveal).toBe(true);
    expect(claimRes.data.revealDurationMs).toBe(15000);
    expect(claimRes.data.playableParts).toEqual([1, 2, 3]);

    // Words of claimed job are now settled, and a fresh replenishment prefetch (0->1) was queued!
    const usedAfterClaim = db.prepare("SELECT count(*) AS n FROM dialogue_words WHERE last_used_seq IS NOT NULL").get()?.n;
    expect(usedAfterClaim).toBe(10);
    const nextPrefetch = db
      .prepare("SELECT id, status, is_prefetch, claimed_at, words_json FROM dialogue_jobs WHERE is_prefetch=1 AND claimed_at IS NULL")
      .all();
    expect(nextPrefetch).toHaveLength(1);
    expect(String(nextPrefetch[0]!.id)).not.toBe(String(prefJob.id));
    expect(JSON.parse(String(nextPrefetch[0]!.words_json)).lane).toBe("bg_local");

    // Idempotent retry with same requestId returns same claimed job and does NOT double-claim
    const dupClaim = await call(
      "POST",
      "ai-dialogues",
      { exam: "ielts", requestId: "claim-ready-1" },
      { cookie: user.cookie },
    );
    expect(dupClaim.status).toBe(202);
    expect(dupClaim.data.jobId).toBe(String(prefJob.id));
    expect(dupClaim.data.reusedExisting).toBe(true);
    expect(dupClaim.data.stagedReveal).toBe(false);

    // List now exposes ONLY the claimed set (still hides the newly replenished unclaimed prefetch)
    const listAfterClaim = await call("GET", "ai-dialogues?exam=ielts", undefined, { cookie: user.cookie });
    expect(listAfterClaim.data.jobs.map((j: { jobId: string }) => j.jobId)).toEqual([String(prefJob.id)]);
  });

  it("promotes an in-flight prefetch without returning pending_jobs and upgrades lane to fast_cloud before TTS", async () => {
    const user = await login("13811110002");
    await syncWrongWords(user.cookie, WORDS.slice(0, 12), 0, "cam20");

    const prefRow = db.prepare("SELECT id, words_json FROM dialogue_jobs WHERE user_id=? AND is_prefetch=1").get(user.userId)!;
    const prefId = String(prefRow.id);
    expect(JSON.parse(String(prefRow.words_json)).lane).toBe("bg_local");

    // Simulate job already picked up in 'generating' (plan/writing phase, before TTS starts)
    db.prepare("UPDATE dialogue_jobs SET status='generating' WHERE id=?").run(prefId);

    const promoteRes = await call(
      "POST",
      "ai-dialogues",
      { exam: "ielts", requestId: "promote-inflight-1" },
      { cookie: user.cookie },
    );
    expect(promoteRes.status).toBe(202);
    expect(promoteRes.data.ok).toBe(true);
    expect(promoteRes.data.jobId).toBe(prefId);
    expect(promoteRes.data.stagedReveal).toBe(false);

    const promotedRow = db.prepare("SELECT claimed_at, request_id, words_json FROM dialogue_jobs WHERE id=?").get(prefId)!;
    expect(promotedRow.claimed_at).toBe(now);
    expect(promotedRow.request_id).toBe("promote-inflight-1");
    expect(JSON.parse(String(promotedRow.words_json)).lane).toBe("fast_cloud");

    // Worker executes TTS using the upgraded fast_cloud lane
    db.prepare("UPDATE dialogue_jobs SET status='reserved', lease_owner=NULL, lease_expires_at=NULL WHERE id=?").run(prefId);
    const words = JSON.parse(String(promotedRow.words_json)).words as WrongWordCandidate[];
    const tts = makeFakeTts();
    const worker = new DialogueWorker({
      db,
      audioDir: config.dialogueAudioDir,
      contentDir: config.dialogueContentDir,
      apiKey: "mock",
      tts,
      fetchImpl: makeMockFetch(words),
      clock: () => now,
    });
    await worker.runOnce();
    expect(tts.calls.length).toBe(3);
    expect(tts.calls.every((c) => c.lane === "fast_cloud")).toBe(true);
  });

  it("prioritizes manual/claimed jobs ahead of background unclaimed prefetch jobs in DialogueWorker", async () => {
    const u1 = await login("13811110003");
    const u2 = await login("13811110004");
    const eligible = WORDS.slice(0, 10).map((w) => ({ wordKey: w, answer: w }));

    // Prefetch queued earlier at now - 5000
    const pref = enqueueDialoguePrefetch(db, { userId: u1.userId, exam: "ielts", eligibleWords: eligible, now: now - 5000 });
    expect(pref.ok).toBe(true);
    if (!pref.ok) return;

    // Manual job queued later at now
    const manual = reserveDialogueWords(db, {
      userId: u2.userId,
      exam: "ielts",
      requestId: "manual-priority-1",
      eligibleWords: eligible,
      lane: "fast_cloud",
      now,
    });
    expect(manual.ok).toBe(true);
    if (!manual.ok) return;

    const worker = new DialogueWorker({
      db,
      audioDir: config.dialogueAudioDir,
      apiKey: "mock",
      tts: makeFakeTts(),
      clock: () => now,
    });

    const firstClaim = worker.claimNextJob();
    const secondClaim = worker.claimNextJob();
    expect(firstClaim?.id).toBe(manual.jobId);
    expect(secondClaim?.id).toBe(pref.jobId);
  });

  it("discards incomplete/failed unclaimed prefetch sets, releases reserved words, and removes temp audio directory", async () => {
    const user = await login("13811110005");
    await syncWrongWords(user.cookie, WORDS.slice(0, 10), 0, "cam20");

    const prefRow = db.prepare("SELECT id, words_json FROM dialogue_jobs WHERE user_id=? AND is_prefetch=1").get(user.userId)!;
    const prefId = String(prefRow.id);
    const words = JSON.parse(String(prefRow.words_json)).words as WrongWordCandidate[];

    // Part 2 fails -> Part 1 & 3 created temp audio files, but overall prefetch is incomplete
    const worker = new DialogueWorker({
      db,
      audioDir: config.dialogueAudioDir,
      apiKey: "mock",
      tts: makeFakeTts({ failPart: 2 }),
      fetchImpl: makeMockFetch(words),
      clock: () => now,
    });
    await worker.runOnce();

    const afterJob = db.prepare("SELECT status FROM dialogue_jobs WHERE id=?").get(prefId)!;
    expect(afterJob.status).toBe("released");
    // Reserved words released and not consumed
    const reservedWords = db.prepare("SELECT count(*) AS n FROM dialogue_words WHERE reserved_job_id IS NOT NULL").get()?.n;
    const usedWords = db.prepare("SELECT count(*) AS n FROM dialogue_words WHERE last_used_seq IS NOT NULL").get()?.n;
    expect(reservedWords).toBe(0);
    expect(usedWords).toBe(0);
    // Temp audio directory deleted
    expect(existsSync(join(config.dialogueAudioDir, prefId))).toBe(false);
  });

  it("cleans up unclaimed prefetch audio & releases words after 30 days of inactivity while preserving claimed sets and active users", async () => {
    const inactiveWithSession = await login("13811110006");
    const inactiveNoSession = await login("13811110007");
    const activeUser = await login("13811110008");
    const eligible = WORDS.slice(0, 12).map((w) => ({ wordKey: w, answer: w }));

    const dayMs = 86_400_000;
    const oldTime = now - 31 * dayMs;
    const recentTime = now - 5 * dayMs;

    // 1. User A (inactive 31d via sessions.last_seen_at): has 1 claimed historical job + 1 unclaimed prefetch job
    const claimedManual = reserveDialogueWords(db, {
      userId: inactiveWithSession.userId,
      exam: "ielts",
      requestId: "claimed-keep-1",
      eligibleWords: eligible,
      lane: "fast_cloud",
      now: oldTime,
    });
    expect(claimedManual.ok).toBe(true);
    if (!claimedManual.ok) return;
    db.prepare("UPDATE dialogue_jobs SET status='completed' WHERE id=?").run(claimedManual.jobId);
    db.prepare("UPDATE dialogue_words SET reserved_job_id=NULL, last_used_seq=1 WHERE reserved_job_id=?").run(claimedManual.jobId);

    const prefA = enqueueDialoguePrefetch(db, {
      userId: inactiveWithSession.userId,
      exam: "ielts",
      eligibleWords: eligible,
      now: oldTime,
    });
    expect(prefA.ok).toBe(true);
    if (!prefA.ok) return;
    db.prepare("UPDATE dialogue_jobs SET status='completed' WHERE id=?").run(prefA.jobId);
    db.prepare("UPDATE sessions SET last_seen_at=? WHERE user_id=?").run(oldTime, inactiveWithSession.userId);

    // 2. User B (no sessions rows; fallback to users.updated_at = 31d ago)
    const prefB = enqueueDialoguePrefetch(db, {
      userId: inactiveNoSession.userId,
      exam: "cet4",
      eligibleWords: eligible,
      now: oldTime,
    });
    expect(prefB.ok).toBe(true);
    if (!prefB.ok) return;
    db.prepare("UPDATE dialogue_jobs SET status='completed' WHERE id=?").run(prefB.jobId);
    db.prepare("DELETE FROM sessions WHERE user_id=?").run(inactiveNoSession.userId);
    db.prepare("UPDATE users SET updated_at=?, created_at=? WHERE id=?").run(oldTime, oldTime, inactiveNoSession.userId);

    // 3. User C (active 5d ago)
    const prefC = enqueueDialoguePrefetch(db, {
      userId: activeUser.userId,
      exam: "cet6",
      eligibleWords: eligible,
      now: oldTime,
    });
    expect(prefC.ok).toBe(true);
    if (!prefC.ok) return;
    db.prepare("UPDATE dialogue_jobs SET status='completed' WHERE id=?").run(prefC.jobId);
    db.prepare("UPDATE sessions SET last_seen_at=? WHERE user_id=?").run(recentTime, activeUser.userId);

    // Seed audio directories for all 4 jobs + an outside sentinel directory for path-traversal safety check
    for (const id of [claimedManual.jobId, prefA.jobId, prefB.jobId, prefC.jobId]) {
      const p = join(config.dialogueAudioDir, id);
      mkdirSync(p, { recursive: true });
      writeFileSync(join(p, "part-1.mp3"), "MP3");
    }
    const outsideSentinel = join(dir, "outside-keep");
    mkdirSync(outsideSentinel, { recursive: true });
    writeFileSync(join(outsideSentinel, "important.txt"), "keep");
    expect(safeRemoveJobAudioDir(config.dialogueAudioDir, "../outside-keep")).toBe(false);
    expect(existsSync(join(outsideSentinel, "important.txt"))).toBe(true);

    const summary = cleanupInactivePrefetchJobs(db, {
      audioDir: config.dialogueAudioDir,
      ttlDays: 30,
      now,
    });

    expect(summary.cleanedJobIds.sort()).toEqual([prefA.jobId, prefB.jobId].sort());
    expect(summary.removedAudioDirs).toBe(2);
    expect(summary.releasedWordsCount).toBe(20);

    // Unclaimed prefetches for inactive A & B are released, words freed, audio removed
    expect(db.prepare("SELECT status FROM dialogue_jobs WHERE id=?").get(prefA.jobId)?.status).toBe("released");
    expect(db.prepare("SELECT status FROM dialogue_jobs WHERE id=?").get(prefB.jobId)?.status).toBe("released");
    expect(db.prepare("SELECT count(*) AS n FROM dialogue_words WHERE reserved_job_id IN (?,?)").get(prefA.jobId, prefB.jobId)?.n).toBe(0);
    expect(existsSync(join(config.dialogueAudioDir, prefA.jobId))).toBe(false);
    expect(existsSync(join(config.dialogueAudioDir, prefB.jobId))).toBe(false);

    // Claimed historical set for inactive A AND active user C's prefetch are completely preserved!
    expect(db.prepare("SELECT status FROM dialogue_jobs WHERE id=?").get(claimedManual.jobId)?.status).toBe("completed");
    expect(existsSync(join(config.dialogueAudioDir, claimedManual.jobId, "part-1.mp3"))).toBe(true);
    expect(db.prepare("SELECT status FROM dialogue_jobs WHERE id=?").get(prefC.jobId)?.status).toBe("completed");
    expect(existsSync(join(config.dialogueAudioDir, prefC.jobId, "part-1.mp3"))).toBe(true);
  });

  it("supports news/passage/lecture single-speaker generation, shares exam word pool, enforces global 1-per-user prefetch, and switches replenishment kind", async () => {
    // 1. Single-speaker validator accepts all-A monologue and rejects B speaker
    const pool = WORDS.slice(0, 10).map((w) => ({ wordKey: w, answer: w }));
    const assigned = pool.slice(0, 4);
    expect(validateDialoguePart({ draft: makeDraft(assigned.map((w) => w.answer), true), assigned, allPool: pool, kind: "news" }).ok).toBe(true);
    expect(validateDialoguePart({ draft: makeDraft(assigned.map((w) => w.answer), false), assigned, allPool: pool, kind: "lecture" }).ok).toBe(false);

    // 2. User syncs 14 CET-4 wrong words -> prefetches exactly 1 global set: (cet4, dialogue)
    const user = await login("13811110009");
    await syncWrongWords(user.cookie, WORDS.slice(0, 14), 0, "cet4y202606");
    const initialPrefetches = db.prepare("SELECT id, exam, kind, status FROM dialogue_jobs WHERE user_id=? AND is_prefetch=1 AND claimed_at IS NULL").all(user.userId);
    expect(initialPrefetches).toHaveLength(1);
    expect(initialPrefetches[0]).toMatchObject({ exam: "cet4", kind: "dialogue", status: "reserved" });
    const oldPrefId = String(initialPrefetches[0]!.id);

    // Invalid (exam, kind) combinations are rejected with 400
    const badCombo1 = await call("POST", "ai-dialogues", { exam: "ielts", kind: "news", requestId: "bad-1" }, { cookie: user.cookie });
    expect(badCombo1.status).toBe(400);
    const badCombo2 = await call("POST", "ai-dialogues", { exam: "cet4", kind: "lecture", requestId: "bad-2" }, { cookie: user.cookie });
    expect(badCombo2.status).toBe(400);

    // 3. First time user clicks Generate on CET-4 News -> supersedes stale (cet4, dialogue) prefetch,
    //    uses shared word pool cleanly (zero pending_jobs), and runs on fast_cloud!
    const newsRes = await call(
      "POST",
      "ai-dialogues",
      { exam: "cet4", kind: "news", requestId: "cet4-news-1" },
      { cookie: user.cookie },
    );
    expect(newsRes.status).toBe(202);
    expect(newsRes.data.ok).toBe(true);
    expect(newsRes.data.kind).toBe("news");
    expect(newsRes.data.stagedReveal).toBe(false);

    const oldPrefAfter = db.prepare("SELECT status, failure_reason FROM dialogue_jobs WHERE id=?").get(oldPrefId)!;
    expect(oldPrefAfter.status).toBe("released");
    expect(oldPrefAfter.failure_reason).toBe("superseded_by_kind_switch");

    const newsJobId = String(newsRes.data.jobId);
    const newsRow = db.prepare("SELECT words_json FROM dialogue_jobs WHERE id=?").get(newsJobId)!;
    const newsDraw = JSON.parse(String(newsRow.words_json)) as { words: WrongWordCandidate[]; lane: string };
    expect(newsDraw.lane).toBe("fast_cloud");

    // 4. Worker generates the single-speaker news set -> all TTS sentences have speaker "A",
    //    and upon completion automatically replenishes 1 global prefetch for (cet4, news) using remaining 4 fresh + 6 old!
    const tts = makeFakeTts();
    const worker = new DialogueWorker({
      db,
      audioDir: config.dialogueAudioDir,
      contentDir: config.dialogueContentDir,
      apiKey: "mock",
      tts,
      fetchImpl: makeMockFetch(newsDraw.words, true),
      clock: () => now,
    });
    await worker.runOnce();
    expect(tts.calls).toHaveLength(3);
    expect(tts.calls.every((c) => c.lane === "fast_cloud")).toBe(true);
    expect(tts.calls.every((c) => c.sentences.every((s) => s.speaker === "A"))).toBe(true);

    // Replenished prefetch is now (cet4, news) with shared pool (4 fresh + 6 old), global count = 1
    const nextPrefs = db
      .prepare("SELECT id, exam, kind, words_json FROM dialogue_jobs WHERE user_id=? AND is_prefetch=1 AND claimed_at IS NULL AND status='reserved'")
      .all(user.userId);
    expect(nextPrefs).toHaveLength(1);
    expect(nextPrefs[0]).toMatchObject({ exam: "cet4", kind: "news" });
    const nextDraw = JSON.parse(String(nextPrefs[0]!.words_json)) as { freshCount: number; reusedOldCount: number; lane: string };
    expect(nextDraw.freshCount).toBe(4);
    expect(nextDraw.reusedOldCount).toBe(6);
    expect(nextDraw.lane).toBe("bg_local");

    // 5. History listing filters cleanly by kind
    const newsList = await call("GET", "ai-dialogues?exam=cet4&kind=news", undefined, { cookie: user.cookie });
    expect(newsList.data.jobs.map((j: { jobId: string }) => j.jobId)).toEqual([newsJobId]);
    const dlgList = await call("GET", "ai-dialogues?exam=cet4&kind=dialogue", undefined, { cookie: user.cookie });
    expect(dlgList.data.jobs).toEqual([]);
  });
});
