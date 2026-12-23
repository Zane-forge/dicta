import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { shanghaiDay } from "../../src/lib/calendar.ts";
import {
  IMPORT_MAX_WORDS,
  IMPORT_MIN_WORDS,
  validateImportText,
} from "../../src/lib/imports/wordCount.ts";
import type { Config } from "../config.ts";
import type { DailyAudioSlice, DailyExamId, DailyQuestion, DailySentence } from "../daily.ts";
import { immediate } from "../db.ts";
import { HttpError } from "../errors.ts";
import type { ImportJobRunner, ImportJobStage } from "./runner.ts";

const VALID_EXAMS = new Set<DailyExamId>(["cet4", "cet6", "ielts"]);
const VALID_SOURCES = new Set<"text" | "image">(["text", "image"]);
const SAFE_ID_RE = /^[a-zA-Z0-9_-]{8,64}$/;
export const STALE_IMPORT_JOB_MS = 6 * 60 * 1000;

export type ImportJobStatus = ImportJobStage | "completed" | "failed";

export interface ImportJobDto {
  id: string;
  exam: DailyExamId;
  sourceType: "text" | "image";
  wordCount: number;
  status: ImportJobStatus;
  materialId: string | null;
  errorCode: string | null;
  errorMessage: string | null;
  createdAt: number;
  updatedAt: number;
}

export interface ImportQuotaDto {
  day: string;
  freeLimit: number;
  usedToday: number;
  remaining: number;
  activeJob: ImportJobDto | null;
}

export interface ImportedMaterialSummaryDto {
  id: string;
  exam: DailyExamId;
  sourceType: "text" | "image";
  title: string;
  summary: string;
  wordCount: number;
  durationSec: number;
  questionCount: number;
  createdAt: number;
}

export interface ImportedMaterialDetailDto {
  id: string;
  exam: DailyExamId;
  sourceType: "text" | "image";
  title: string;
  summary: string;
  difficulty: string;
  wordCount: number;
  durationSec: number;
  questionCount: number;
  audioUrl: string;
  sentences: DailySentence[];
  questions: DailyQuestion[];
  createdAt: number;
}

function assertExam(raw: unknown): DailyExamId {
  const val = typeof raw === "string" ? (raw.trim().toLowerCase() as DailyExamId) : ("" as DailyExamId);
  if (!VALID_EXAMS.has(val)) {
    throw new HttpError(400, "INVALID_EXAM", "无效考种");
  }
  return val;
}

function assertSourceType(raw: unknown): "text" | "image" {
  const val = typeof raw === "string" ? (raw.trim().toLowerCase() as "text" | "image") : "text";
  if (!VALID_SOURCES.has(val)) {
    throw new HttpError(400, "INVALID_SOURCE", "无效素材来源");
  }
  return val;
}

function assertSafeId(raw: string, code: string, message: string): string {
  if (!SAFE_ID_RE.test(raw)) {
    throw new HttpError(404, code, message);
  }
  return raw;
}

function toJobDto(row: Record<string, unknown>): ImportJobDto {
  return {
    id: String(row.id),
    exam: row.exam as DailyExamId,
    sourceType: row.source_type as "text" | "image",
    wordCount: Number(row.word_count),
    status: row.status as ImportJobStatus,
    materialId: row.material_id ? String(row.material_id) : null,
    errorCode: row.error_code ? String(row.error_code) : null,
    errorMessage: row.error_message ? String(row.error_message) : null,
    createdAt: Number(row.created_at),
    updatedAt: Number(row.updated_at),
  };
}

function materialFolder(rootDir: string, userId: string, materialId: string): string {
  return join(rootDir, userId, materialId);
}

export function recoverInterruptedImportJobs(db: DatabaseSync, now = Date.now()): number {
  const res = db
    .prepare(
      `UPDATE import_jobs
       SET status='failed',
           error_code='IMPORT_INTERRUPTED',
           error_message='生成过程因服务重启已中断，请重新提交',
           updated_at=?
       WHERE status IN ('queued','generating_audio','generating_questions')`,
    )
    .run(now);
  return Number(res.changes ?? 0);
}

export function reapStaleImportJobs(db: DatabaseSync, now: number, userId?: string): number {
  const cutoff = now - STALE_IMPORT_JOB_MS;
  const res = userId
    ? db
        .prepare(
          `UPDATE import_jobs
           SET status='failed',
               error_code='IMPORT_TIMEOUT',
               error_message='生成超时，请重新提交',
               updated_at=?
           WHERE user_id=?
             AND status IN ('queued','generating_audio','generating_questions')
             AND updated_at < ?`,
        )
        .run(now, userId, cutoff)
    : db
        .prepare(
          `UPDATE import_jobs
           SET status='failed',
               error_code='IMPORT_TIMEOUT',
               error_message='生成超时，请重新提交',
               updated_at=?
           WHERE status IN ('queued','generating_audio','generating_questions')
             AND updated_at < ?`,
        )
        .run(now, cutoff);
  return Number(res.changes ?? 0);
}

export function getImportQuota(
  db: DatabaseSync,
  config: Config,
  userId: string,
  now: number,
): ImportQuotaDto {
  reapStaleImportJobs(db, now, userId);
  const day = shanghaiDay(now);
  const usedRow = db
    .prepare("SELECT COUNT(*) AS cnt FROM imported_materials WHERE user_id=? AND day_key=?")
    .get(userId, day) as { cnt: number } | undefined;
  const usedToday = Number(usedRow?.cnt ?? 0);
  const activeRow = db
    .prepare(
      `SELECT * FROM import_jobs WHERE user_id=? AND status IN ('queued','generating_audio','generating_questions')
       ORDER BY created_at DESC LIMIT 1`,
    )
    .get(userId) as Record<string, unknown> | undefined;

  return {
    day,
    freeLimit: config.importFreeDailyLimit,
    usedToday,
    remaining: Math.max(0, config.importFreeDailyLimit - usedToday),
    activeJob: activeRow ? toJobDto(activeRow) : null,
  };
}

export function listImportedMaterials(
  db: DatabaseSync,
  userId: string,
  limit = 50,
): { items: ImportedMaterialSummaryDto[] } {
  const safeLimit = Math.max(1, Math.min(100, Math.floor(limit)));
  const rows = db
    .prepare(
      `SELECT id, exam, source_type, title, summary, word_count, duration_sec, question_count, created_at
       FROM imported_materials
       WHERE user_id=?
       ORDER BY created_at DESC
       LIMIT ?`,
    )
    .all(userId, safeLimit) as Record<string, unknown>[];

  return {
    items: rows.map((row) => ({
      id: String(row.id),
      exam: row.exam as DailyExamId,
      sourceType: row.source_type as "text" | "image",
      title: String(row.title),
      summary: String(row.summary),
      wordCount: Number(row.word_count),
      durationSec: Number(row.duration_sec),
      questionCount: Number(row.question_count),
      createdAt: Number(row.created_at),
    })),
  };
}

export function getImportJob(
  db: DatabaseSync,
  userId: string,
  rawJobId: string,
  now = Date.now(),
): ImportJobDto {
  reapStaleImportJobs(db, now, userId);
  const jobId = assertSafeId(rawJobId, "IMPORT_JOB_NOT_FOUND", "导入任务不存在");
  const row = db
    .prepare("SELECT * FROM import_jobs WHERE id=? AND user_id=?")
    .get(jobId, userId) as Record<string, unknown> | undefined;
  if (!row) {
    throw new HttpError(404, "IMPORT_JOB_NOT_FOUND", "导入任务不存在");
  }
  return toJobDto(row);
}

export function submitImportJob(
  db: DatabaseSync,
  config: Config,
  userId: string,
  body: Record<string, unknown>,
  now: number,
  runner: ImportJobRunner,
): { job: ImportJobDto; quota: ImportQuotaDto } {
  const exam = assertExam(body.exam);
  const sourceType = assertSourceType(body.sourceType);
  const text = typeof body.text === "string" ? body.text : "";
  const requestId =
    typeof body.requestId === "string" && SAFE_ID_RE.test(body.requestId.trim())
      ? body.requestId.trim()
      : randomUUID();

  const validation = validateImportText(text);
  if (!validation.ok) {
    if (validation.reason === "too_short") {
      throw new HttpError(
        400,
        "TEXT_TOO_SHORT",
        `还差 ${validation.diff} 词，至少需要 ${IMPORT_MIN_WORDS} 个英文单词`,
      );
    }
    if (validation.reason === "too_long") {
      throw new HttpError(
        400,
        "TEXT_TOO_LONG",
        `超出 ${validation.diff} 词，最多支持 ${IMPORT_MAX_WORDS} 个英文单词`,
      );
    }
    throw new HttpError(400, "TEXT_EMPTY", `请输入 ${IMPORT_MIN_WORDS}–${IMPORT_MAX_WORDS} 个英文单词`);
  }

  reapStaleImportJobs(db, now, userId);
  const day = shanghaiDay(now);

  const created = immediate(db, () => {
    const existingByReq = db
      .prepare("SELECT * FROM import_jobs WHERE user_id=? AND request_id=?")
      .get(userId, requestId) as Record<string, unknown> | undefined;
    if (existingByReq) {
      return { job: toJobDto(existingByReq), isNew: false };
    }

    const activeRow = db
      .prepare(
        `SELECT * FROM import_jobs WHERE user_id=? AND status IN ('queued','generating_audio','generating_questions')
         ORDER BY created_at DESC LIMIT 1`,
      )
      .get(userId) as Record<string, unknown> | undefined;
    if (activeRow) {
      throw new HttpError(409, "IMPORT_JOB_IN_PROGRESS", "当前已有正在生成的听力练习，请等待完成", {}, {
        job: toJobDto(activeRow),
      });
    }

    const usedRow = db
      .prepare("SELECT COUNT(*) AS cnt FROM imported_materials WHERE user_id=? AND day_key=?")
      .get(userId, day) as { cnt: number } | undefined;
    const usedToday = Number(usedRow?.cnt ?? 0);
    if (usedToday >= config.importFreeDailyLimit) {
      throw new HttpError(429, "IMPORT_QUOTA_EXCEEDED", "今日免费次数已用完");
    }

    const jobId = randomUUID();
    db.prepare(
      `INSERT INTO import_jobs(
        id, user_id, exam, source_type, request_id, day_key, word_count, status, created_at, updated_at
      ) VALUES(?,?,?,?,?,?,?,'queued',?,?)`,
    ).run(jobId, userId, exam, sourceType, requestId, day, validation.wordCount, now, now);

    const inserted = db.prepare("SELECT * FROM import_jobs WHERE id=?").get(jobId) as Record<string, unknown>;
    return { job: toJobDto(inserted), isNew: true };
  });

  if (created.isNew) {
    const materialId = randomUUID();
    const outDir = materialFolder(config.importMaterialsDir, userId, materialId);
    mkdirSync(join(config.importMaterialsDir, userId), { recursive: true, mode: 0o700 });

    const setStage = (stage: ImportJobStage) => {
      try {
        db.prepare(
          "UPDATE import_jobs SET status=?, updated_at=? WHERE id=? AND status IN ('queued','generating_audio','generating_questions')",
        ).run(stage, Date.now(), created.job.id);
      } catch {
        // DB may be closed during test teardown.
      }
    };

    void runner({
      materialId,
      outDir,
      exam,
      text,
      onStage: setStage,
    })
      .then((result) => {
        const doneAt = Date.now();
        try {
          immediate(db, () => {
            db.prepare(
              `INSERT INTO imported_materials(
                id, user_id, exam, source_type, title, summary, difficulty, word_count,
                duration_sec, question_count, voice, accent, day_key, created_at
              ) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
            ).run(
              materialId,
              userId,
              exam,
              sourceType,
              result.title,
              result.summary,
              result.difficulty,
              result.wordCount || validation.wordCount,
              result.durationSec,
              result.questionCount,
              result.voice,
              result.accent,
              day,
              doneAt,
            );
            db.prepare(
              "UPDATE import_jobs SET status='completed', material_id=?, error_code=NULL, error_message=NULL, updated_at=? WHERE id=?",
            ).run(materialId, doneAt, created.job.id);
          });
        } catch {
          // Ignore if DB was closed during shutdown.
        }
      })
      .catch((err) => {
        rmSync(outDir, { recursive: true, force: true });
        const failAt = Date.now();
        const message =
          err instanceof HttpError
            ? err.message
            : "生成听力练习失败，请重试（本次不扣次）";
        try {
          db.prepare(
            "UPDATE import_jobs SET status='failed', error_code='GENERATION_FAILED', error_message=?, updated_at=? WHERE id=?",
          ).run(message, failAt, created.job.id);
        } catch {
          // Ignore if DB was closed during shutdown.
        }
      });
  }

  return {
    job: created.job,
    quota: getImportQuota(db, config, userId, now),
  };
}

function readJsonSafe(filePath: string): unknown {
  try {
    return JSON.parse(readFileSync(filePath, "utf8"));
  } catch {
    return null;
  }
}

export function getImportedMaterialDetail(
  db: DatabaseSync,
  config: Config,
  userId: string,
  rawMaterialId: string,
): ImportedMaterialDetailDto {
  const materialId = assertSafeId(rawMaterialId, "IMPORT_NOT_FOUND", "该导入素材不存在");
  const row = db
    .prepare("SELECT * FROM imported_materials WHERE id=? AND user_id=?")
    .get(materialId, userId) as Record<string, unknown> | undefined;
  if (!row) {
    throw new HttpError(404, "IMPORT_NOT_FOUND", "该导入素材不存在");
  }

  const slotDir = materialFolder(config.importMaterialsDir, userId, materialId);
  const sectionPath = join(slotDir, "section.json");
  const questionsPath = join(slotDir, "questions.json");
  const audioPath = join(slotDir, "audio.mp3");

  if (!existsSync(sectionPath) || !existsSync(questionsPath) || !existsSync(audioPath)) {
    throw new HttpError(404, "IMPORT_NOT_FOUND", "该导入素材文件缺失");
  }

  const section = readJsonSafe(sectionPath) as { sentences?: unknown } | null;
  const rawQuestions = readJsonSafe(questionsPath);
  if (!section || !Array.isArray(section.sentences) || !Array.isArray(rawQuestions)) {
    throw new HttpError(500, "IMPORT_CORRUPT", "导入素材数据格式异常");
  }

  const sentences: DailySentence[] = section.sentences
    .map((s, idx) => {
      if (!s || typeof s !== "object") return null;
      const rec = s as Record<string, unknown>;
      return {
        index: typeof rec.index === "number" ? rec.index : idx,
        text: typeof rec.text === "string" ? rec.text : "",
        start: typeof rec.start === "number" ? rec.start : 0,
        end: typeof rec.end === "number" ? rec.end : 0,
      };
    })
    .filter((s): s is DailySentence => s !== null && s.text.length > 0);

  const questions: DailyQuestion[] = rawQuestions
    .map((q) => {
      if (!q || typeof q !== "object") return null;
      const rec = q as Record<string, unknown>;
      if (
        typeof rec.stem !== "string" ||
        !Array.isArray(rec.options) ||
        rec.options.length < 3 ||
        rec.options.length > 4 ||
        typeof rec.answer !== "number" ||
        rec.answer < 0 ||
        rec.answer >= rec.options.length ||
        typeof rec.evidenceIndex !== "number"
      ) {
        return null;
      }
      return {
        stem: rec.stem,
        options: rec.options.map((o) => String(o)),
        answer: rec.answer,
        evidenceIndex: rec.evidenceIndex,
        phrase: typeof rec.phrase === "string" ? rec.phrase : "",
        explanation: typeof rec.explanation === "string" ? rec.explanation : "",
      };
    })
    .filter((q): q is DailyQuestion => q !== null);

  if (!sentences.length || !questions.length) {
    throw new HttpError(500, "IMPORT_CORRUPT", "导入素材题目或原文缺失");
  }

  return {
    id: materialId,
    exam: row.exam as DailyExamId,
    sourceType: row.source_type as "text" | "image",
    title: String(row.title),
    summary: String(row.summary),
    difficulty: String(row.difficulty),
    wordCount: Number(row.word_count),
    durationSec: Number(row.duration_sec),
    questionCount: questions.length,
    audioUrl: `/api/imports/${materialId}/audio`,
    sentences,
    questions,
    createdAt: Number(row.created_at),
  };
}

export function readImportedMaterialAudio(
  db: DatabaseSync,
  config: Config,
  userId: string,
  rawMaterialId: string,
  rangeHeader?: string,
): DailyAudioSlice {
  const materialId = assertSafeId(rawMaterialId, "IMPORT_NOT_FOUND", "音频不存在");
  const row = db
    .prepare("SELECT id FROM imported_materials WHERE id=? AND user_id=?")
    .get(materialId, userId);
  if (!row) {
    throw new HttpError(404, "AUDIO_NOT_FOUND", "音频不存在");
  }

  const audioPath = join(materialFolder(config.importMaterialsDir, userId, materialId), "audio.mp3");
  if (!existsSync(audioPath)) {
    throw new HttpError(404, "AUDIO_NOT_FOUND", "音频不存在");
  }
  const totalSize = statSync(audioPath).size;
  const full = readFileSync(audioPath);

  if (rangeHeader) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(rangeHeader.trim());
    if (match) {
      const start = match[1] ? Number(match[1]) : 0;
      const end = match[2] ? Math.min(totalSize - 1, Number(match[2])) : totalSize - 1;
      if (Number.isInteger(start) && Number.isInteger(end) && start >= 0 && start <= end && end < totalSize) {
        return {
          status: 206,
          bytes: full.subarray(start, end + 1),
          totalSize,
          start,
          end,
        };
      }
    }
  }

  return {
    status: 200,
    bytes: full,
    totalSize,
    start: 0,
    end: Math.max(0, totalSize - 1),
  };
}
