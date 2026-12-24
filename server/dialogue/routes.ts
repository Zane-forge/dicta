import { existsSync, readFileSync, statSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { join } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import type { LearningSnapshot } from "../../src/lib/sync/snapshot.ts";
import { HttpError } from "../errors.ts";
import type { Config } from "../config.ts";
import { gradeDialogueSentence } from "./grade.ts";
import { buildSourceIndexForSnapshot, extractEligibleWrongWords } from "./pool.ts";
import {
  chooseDialogueLane,
  maybeEnqueuePrefetchForSnapshot,
  retryDialogueJob,
  safeRemoveJobAudioDir,
  type DialogueWorker,
} from "./queue.ts";
import { claimOrReserveDialogueWords, restartDialogueCycle } from "./selection.ts";
import {
  isKindAllowedForExam,
  type ExamId,
  type ListeningKind,
  type PartAudioManifest,
  type RawPartDraft,
  type SentenceBlank,
  type VoiceCast,
} from "./types.ts";

const VALID_EXAMS = new Set<ExamId>(["ielts", "cet4", "cet6"]);
const AUDIO_REL_RE = /^(?:part-[123]\.mp3|clips\/part-[123]-\d{2}\.mp3)$/;

export interface DialogueRouteContext {
  db: DatabaseSync;
  config: Config;
  userId: string;
  now: number;
  snapshot: LearningSnapshot;
  worker?: Pick<DialogueWorker, "wake">;
}

function parseExam(value: unknown): ExamId {
  if (typeof value === "string" && VALID_EXAMS.has(value as ExamId)) return value as ExamId;
  throw new HttpError(400, "INVALID_EXAM", "考试类型无效，仅支持 ielts、cet4、cet6");
}

function parseKind(exam: ExamId, value: unknown): ListeningKind {
  if (value === undefined || value === null || value === "") return "dialogue";
  if (typeof value === "string" && isKindAllowedForExam(exam, value)) return value;
  throw new HttpError(400, "INVALID_KIND", "当前考试不支持该听力类型");
}

function isoTime(ms: unknown): string {
  return new Date(Number(ms)).toISOString();
}

function maskSentenceText(text: string, blanks: readonly SentenceBlank[]): string {
  const sorted = [...blanks].sort((a, b) => a.charStart - b.charStart);
  let out = "";
  let cursor = 0;
  for (const b of sorted) {
    if (b.charStart < cursor || b.charEnd > text.length) continue;
    out += text.slice(cursor, b.charStart) + "____";
    cursor = b.charEnd;
  }
  out += text.slice(cursor);
  return out;
}

function buildJobView(db: DatabaseSync, jobRow: Record<string, unknown>) {
  const jobId = String(jobRow.id);
  const status = String(jobRow.status);
  const partsRows = db
    .prepare("SELECT part_no, status, script_json, voice_json, audio_json, failure_reason, retries_used, updated_at FROM dialogue_parts WHERE job_id=? ORDER BY part_no ASC")
    .all(jobId);

  const parts = [1, 2, 3].map((partNo) => {
    const row = partsRows.find((r) => Number(r.part_no) === partNo);
    if (!row) {
      return {
        partNo,
        status: "pending",
        title: null as string | null,
        durationSec: null as number | null,
        wordCount: null as number | null,
        voice: null as VoiceCast | null,
        failureReason: null as string | null,
        retriesUsed: 0,
      };
    }
    let title: string | null = null;
    let wordCount: number | null = null;
    if (row.script_json) {
      try {
        const parsed = JSON.parse(String(row.script_json)) as { draft?: RawPartDraft; validation?: { wordCount?: number } };
        title = parsed.draft?.title ?? null;
        wordCount = parsed.validation?.wordCount ?? null;
      } catch {
        /* ignore */
      }
    }
    let durationSec: number | null = null;
    if (row.audio_json) {
      try {
        const parsed = JSON.parse(String(row.audio_json)) as PartAudioManifest;
        durationSec = parsed.durationSec ?? null;
      } catch {
        /* ignore */
      }
    }
    let voice: VoiceCast | null = null;
    if (row.voice_json) {
      try {
        voice = JSON.parse(String(row.voice_json)) as VoiceCast;
      } catch {
        /* ignore */
      }
    }
    return {
      partNo,
      status: String(row.status),
      title,
      durationSec,
      wordCount,
      voice,
      failureReason: row.failure_reason ? String(row.failure_reason) : null,
      retriesUsed: Number(row.retries_used ?? 0),
    };
  });

  const playableParts = parts.filter((p) => p.status === "ready").map((p) => p.partNo);
  const failedParts = parts.filter((p) => p.status === "failed").map((p) => p.partNo);
  const allReady = playableParts.length === 3;
  const part1Ready = playableParts.includes(1);

  // Maps cleanly to the 4 agreed product UI states:
  // preparing | ready | partial_failed | failed
  let uiState: "preparing" | "ready" | "partial_failed" | "failed";
  if (status === "partial") {
    uiState = "partial_failed";
  } else if (status === "failed" || status === "released") {
    uiState = playableParts.length > 0 ? "partial_failed" : "failed";
  } else if (allReady || part1Ready) {
    uiState = "ready";
  } else {
    uiState = "preparing";
  }

  return {
    jobId,
    exam: String(jobRow.exam),
    kind: String(jobRow.kind ?? "dialogue"),
    cycle: Number(jobRow.cycle),
    version: Number(jobRow.version),
    status,
    uiState,
    readyCount: playableParts.length,
    playableParts,
    failedParts,
    allReady,
    canStart: playableParts.length > 0,
    canRetry: status === "partial" || status === "failed",
    failureReason: jobRow.failure_reason ? String(jobRow.failure_reason) : null,
    parts,
    createdAt: isoTime(jobRow.created_at),
    updatedAt: isoTime(jobRow.updated_at),
  };
}

function serveAudioFile(req: IncomingMessage, res: ServerResponse, filePath: string): void {
  if (!existsSync(filePath)) {
    throw new HttpError(404, "AUDIO_NOT_FOUND", "音频文件不存在");
  }
  const stat = statSync(filePath);
  const size = stat.size;
  res.setHeader("Content-Type", "audio/mpeg");
  res.setHeader("Accept-Ranges", "bytes");
  res.setHeader("Cache-Control", "private, max-age=86400");
  res.setHeader("X-Content-Type-Options", "nosniff");

  const rangeHeader = req.headers.range;
  if (typeof rangeHeader === "string" && rangeHeader.startsWith("bytes=")) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(rangeHeader.trim());
    if (!match) {
      res.statusCode = 416;
      res.setHeader("Content-Range", `bytes */${size}`);
      res.end();
      return;
    }
    let start = match[1] ? Number(match[1]) : 0;
    let end = match[2] ? Number(match[2]) : size - 1;
    if (!match[1] && match[2]) {
      const suffix = Number(match[2]);
      start = Math.max(0, size - suffix);
      end = size - 1;
    }
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || end < start || start >= size) {
      res.statusCode = 416;
      res.setHeader("Content-Range", `bytes */${size}`);
      res.end();
      return;
    }
    end = Math.min(end, size - 1);
    const bytes = readFileSync(filePath).subarray(start, end + 1);
    res.statusCode = 206;
    res.setHeader("Content-Range", `bytes ${start}-${end}/${size}`);
    res.setHeader("Content-Length", bytes.length);
    res.end(bytes);
    return;
  }

  const bytes = readFileSync(filePath);
  res.statusCode = 200;
  res.setHeader("Content-Length", bytes.length);
  res.end(bytes);
}

/**
 * Handles `/api/ai-dialogues*` routes. Returns `undefined` if the route does not match.
 */
export async function handleDialogueRoute(
  req: IncomingMessage,
  res: ServerResponse,
  pathname: string,
  body: Record<string, unknown>,
  ctx: DialogueRouteContext,
): Promise<unknown | undefined> {
  const method = req.method ?? "GET";
  if (!pathname.startsWith("/api/ai-dialogues")) return undefined;

  // 0. GET /api/ai-dialogues?exam=ielts[&kind=dialogue] — List non-released, claimed/manual jobs (hides unclaimed prefetch)
  if (method === "GET" && pathname === "/api/ai-dialogues") {
    const query = new URL(req.url ?? "/api/ai-dialogues", "http://localhost").searchParams;
    const exam = parseExam(query.get("exam"));
    const rawKind = query.get("kind");
    const rows = rawKind
      ? ctx.db
          .prepare(
            `SELECT * FROM dialogue_jobs
             WHERE user_id=? AND exam=? AND kind=? AND status != 'released'
               AND (is_prefetch = 0 OR claimed_at IS NOT NULL)
             ORDER BY COALESCE(claimed_at, created_at) DESC, rowid DESC
             LIMIT 30`,
          )
          .all(ctx.userId, exam, parseKind(exam, rawKind))
      : ctx.db
          .prepare(
            `SELECT * FROM dialogue_jobs
             WHERE user_id=? AND exam=? AND status != 'released'
               AND (is_prefetch = 0 OR claimed_at IS NOT NULL)
             ORDER BY COALESCE(claimed_at, created_at) DESC, rowid DESC
             LIMIT 30`,
          )
          .all(ctx.userId, exam);
    return { jobs: rows.map((row) => buildJobView(ctx.db, row as Record<string, unknown>)) };
  }

  // 1. POST /api/ai-dialogues — Claim ready/in-flight prefetch or create/idempotently reuse a generation job
  if (method === "POST" && pathname === "/api/ai-dialogues") {
    const exam = parseExam(body.exam);
    const kind = parseKind(exam, body.kind);
    const requestId = typeof body.requestId === "string" ? body.requestId.trim() : "";
    if (!requestId || requestId.length > 128) {
      throw new HttpError(400, "INVALID_REQUEST_ID", "缺少有效的请求标识 requestId");
    }
    const allowReuse = body.allowReuse !== false;
    const priority = body.priority === "fast" || body.priority === "background" ? body.priority : undefined;
    const lane = chooseDialogueLane(ctx.db, { userId: ctx.userId, exam, kind, priority });
    const sourceIndex = buildSourceIndexForSnapshot(ctx.config.dialogueContentDir, ctx.snapshot);
    const eligibleWords = extractEligibleWrongWords(ctx.snapshot, sourceIndex);

    const reserved = claimOrReserveDialogueWords(ctx.db, {
      userId: ctx.userId,
      exam,
      kind,
      requestId,
      allowReuse,
      lane,
      eligibleWords,
      now: ctx.now,
    });

    if (!reserved.ok) {
      if (reserved.reason === "released_request") {
        throw new HttpError(409, "RELEASED_REQUEST", "该请求已放弃，请使用新的请求标识重新发起");
      }
      const uiState = reserved.reason === "pending_jobs" ? "preparing" : "needs_words";
      return {
        ok: false,
        uiState,
        reason: reserved.reason,
        totalEligible: reserved.totalEligible,
        freshAvailable: reserved.freshAvailable,
        needed: reserved.needed,
        ...(reserved.pendingJobIds ? { pendingJobIds: reserved.pendingJobIds } : {}),
      };
    }

    if (reserved.supersededPrefetchIds?.length) {
      for (const staleId of reserved.supersededPrefetchIds) {
        try {
          safeRemoveJobAudioDir(ctx.config.dialogueAudioDir, staleId);
        } catch {
          /* best-effort temp cleanup */
        }
      }
    }

    const row = ctx.db.prepare("SELECT * FROM dialogue_jobs WHERE id=? AND user_id=?").get(reserved.jobId, ctx.userId);
    if (!row) throw new HttpError(500, "JOB_LOOKUP_FAILED", "任务创建后查询失败");
    const stagedReveal = reserved.stagedReveal === true;
    if (stagedReveal) {
      if (ctx.config.dialoguePrefetchEnabled) {
        try {
          maybeEnqueuePrefetchForSnapshot(ctx.db, {
            userId: ctx.userId,
            snapshot: ctx.snapshot,
            contentDir: ctx.config.dialogueContentDir,
            now: ctx.now,
            target: { exam, kind },
            worker: ctx.worker,
          });
        } catch {
          /* background replenishment must not fail user claim */
        }
      }
    } else if (!reserved.reusedExisting || String(row.status) === "reserved") {
      ctx.worker?.wake();
    }
    res.statusCode = 202;
    return {
      ok: true,
      reusedExisting: reserved.reusedExisting,
      freshCount: reserved.freshCount,
      reusedOldCount: reserved.reusedOldCount,
      stagedReveal,
      ...(stagedReveal ? { revealDurationMs: ctx.config.dialogueStagedRevealMs } : {}),
      ...buildJobView(ctx.db, row as Record<string, unknown>),
    };
  }

  // 2. POST /api/ai-dialogues/cycles — Start a new cycle explicitly once current cycle is covered
  if (method === "POST" && pathname === "/api/ai-dialogues/cycles") {
    const exam = parseExam(body.exam);
    const eligibleWords = extractEligibleWrongWords(ctx.snapshot);
    const restarted = restartDialogueCycle(ctx.db, {
      userId: ctx.userId,
      exam,
      eligibleWords,
      now: ctx.now,
    });
    if (!restarted.ok) {
      res.statusCode = 409;
      return { ok: false, reason: restarted.reason, remainingFresh: restarted.remainingFresh };
    }
    return { ok: true, exam, cycle: restarted.cycle };
  }

  // 3. GET /api/ai-dialogues/:id — Poll job progress & 4 UI states
  const jobMatch = /^\/api\/ai-dialogues\/([A-Za-z0-9-]+)$/.exec(pathname);
  if (method === "GET" && jobMatch) {
    const jobId = jobMatch[1]!;
    const row = ctx.db
      .prepare("SELECT * FROM dialogue_jobs WHERE id=? AND user_id=? AND (is_prefetch = 0 OR claimed_at IS NOT NULL)")
      .get(jobId, ctx.userId);
    if (!row) throw new HttpError(404, "JOB_NOT_FOUND", "练习任务不存在");
    return buildJobView(ctx.db, row as Record<string, unknown>);
  }

  // 4. POST /api/ai-dialogues/:id/retry — Retry only failed parts, keeping ready parts & voices
  const retryMatch = /^\/api\/ai-dialogues\/([A-Za-z0-9-]+)\/retry$/.exec(pathname);
  if (method === "POST" && retryMatch) {
    const jobId = retryMatch[1]!;
    const visible = ctx.db
      .prepare("SELECT id FROM dialogue_jobs WHERE id=? AND user_id=? AND (is_prefetch = 0 OR claimed_at IS NOT NULL)")
      .get(jobId, ctx.userId);
    if (!visible) throw new HttpError(404, "JOB_NOT_FOUND", "练习任务不存在");
    const retried = retryDialogueJob(ctx.db, { userId: ctx.userId, jobId, now: ctx.now });
    if (!retried.ok) {
      if (retried.reason === "not_found") throw new HttpError(404, "JOB_NOT_FOUND", "练习任务不存在");
      throw new HttpError(409, retried.reason.toUpperCase(), "当前任务状态不支持重试");
    }
    ctx.worker?.wake();
    const row = ctx.db.prepare("SELECT * FROM dialogue_jobs WHERE id=? AND user_id=?").get(jobId, ctx.userId);
    if (!row) throw new HttpError(404, "JOB_NOT_FOUND", "练习任务不存在");
    res.statusCode = 202;
    return { ok: true, alreadyQueued: retried.alreadyQueued, ...buildJobView(ctx.db, row as Record<string, unknown>) };
  }

  // 5. GET /api/ai-dialogues/:id/parts/:n — Playable part manifest (hides answers & raw full text)
  const partMatch = /^\/api\/ai-dialogues\/([A-Za-z0-9-]+)\/parts\/([123])$/.exec(pathname);
  if (method === "GET" && partMatch) {
    const jobId = partMatch[1]!;
    const partNo = Number(partMatch[2]!);
    const job = ctx.db
      .prepare("SELECT id, exam, status FROM dialogue_jobs WHERE id=? AND user_id=? AND (is_prefetch = 0 OR claimed_at IS NOT NULL)")
      .get(jobId, ctx.userId);
    if (!job) throw new HttpError(404, "JOB_NOT_FOUND", "练习任务不存在");
    const part = ctx.db
      .prepare("SELECT status, script_json, voice_json, audio_json, failure_reason FROM dialogue_parts WHERE job_id=? AND part_no=?")
      .get(jobId, partNo);
    if (!part) throw new HttpError(404, "PART_NOT_FOUND", "该段练习尚未生成");
    if (String(part.status) !== "ready" || !part.audio_json || !part.script_json) {
      throw new HttpError(409, "PART_NOT_READY", "该段练习仍在准备中或生成失败");
    }
    const script = JSON.parse(String(part.script_json)) as { draft: RawPartDraft; validation: { wordCount: number; turnCount: number } };
    const voice = part.voice_json ? (JSON.parse(String(part.voice_json)) as VoiceCast) : null;
    const audio = JSON.parse(String(part.audio_json)) as PartAudioManifest;

    return {
      jobId,
      partNo,
      exam: String(job.exam),
      title: script.draft.title,
      voice,
      audioUrl: `/api/ai-dialogues/${jobId}/audio/${audio.audio}`,
      durationSec: audio.durationSec,
      wordCount: script.validation.wordCount,
      turnCount: script.validation.turnCount,
      sentences: audio.sentences.map((s) => ({
        index: s.index,
        speaker: s.speaker,
        turn: s.turn,
        start: s.start,
        end: s.end,
        audioUrl: `/api/ai-dialogues/${jobId}/audio/${s.audio}`,
        maskedText: maskSentenceText(s.text, s.blanks),
        blanks: s.blanks.map((b) => ({
          id: b.id,
          kind: b.kind,
          questionNo: b.questionNo,
          charStart: b.charStart,
          charEnd: b.charEnd,
          answerWordCount: b.answer.trim().split(/\s+/).length,
          notePrompt: b.notePrompt,
        })),
      })),
    };
  }

  // 6. POST /api/ai-dialogues/:id/parts/:n/sentences/:index — Grade one sentence and reveal only that sentence
  const gradeMatch = /^\/api\/ai-dialogues\/([A-Za-z0-9-]+)\/parts\/([123])\/sentences\/(\d+)$/.exec(pathname);
  if (method === "POST" && gradeMatch) {
    const jobId = gradeMatch[1]!;
    const partNo = Number(gradeMatch[2]!);
    const sentenceIndex = Number(gradeMatch[3]!);
    if (!Number.isSafeInteger(sentenceIndex) || sentenceIndex > 200) {
      throw new HttpError(404, "SENTENCE_NOT_FOUND", "这一句不存在");
    }
    const job = ctx.db
      .prepare("SELECT id FROM dialogue_jobs WHERE id=? AND user_id=? AND (is_prefetch = 0 OR claimed_at IS NOT NULL)")
      .get(jobId, ctx.userId);
    if (!job) throw new HttpError(404, "JOB_NOT_FOUND", "练习任务不存在");
    const part = ctx.db
      .prepare("SELECT status, audio_json FROM dialogue_parts WHERE job_id=? AND part_no=?")
      .get(jobId, partNo);
    if (!part) throw new HttpError(404, "PART_NOT_FOUND", "该段练习尚未生成");
    if (String(part.status) !== "ready" || !part.audio_json) {
      throw new HttpError(409, "PART_NOT_READY", "该段练习仍在准备中或生成失败");
    }
    const audio = JSON.parse(String(part.audio_json)) as PartAudioManifest;
    const sentence = audio.sentences.find((item) => item.index === sentenceIndex);
    if (!sentence) throw new HttpError(404, "SENTENCE_NOT_FOUND", "这一句不存在");
    return gradeDialogueSentence(sentence, body.inputs);
  }

  // 7. GET /api/ai-dialogues/:id/audio/* — Private authenticated MP3 file serving with Range support
  const audioMatch = /^\/api\/ai-dialogues\/([A-Za-z0-9-]+)\/audio\/(.+)$/.exec(pathname);
  if (method === "GET" && audioMatch) {
    const jobId = audioMatch[1]!;
    const relPath = audioMatch[2]!;
    if (!AUDIO_REL_RE.test(relPath)) {
      throw new HttpError(404, "AUDIO_NOT_FOUND", "音频文件不存在");
    }
    const job = ctx.db
      .prepare("SELECT id FROM dialogue_jobs WHERE id=? AND user_id=? AND (is_prefetch = 0 OR claimed_at IS NOT NULL)")
      .get(jobId, ctx.userId);
    if (!job) throw new HttpError(404, "AUDIO_NOT_FOUND", "音频文件不存在");
    serveAudioFile(req, res, join(ctx.config.dialogueAudioDir, jobId, relPath));
    return null;
  }

  throw new HttpError(404, "NOT_FOUND", "接口不存在");
}
