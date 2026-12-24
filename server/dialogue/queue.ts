import { randomUUID } from "node:crypto";
import { existsSync, rmSync } from "node:fs";
import { join, resolve, sep } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { sanitizeLearningSnapshot, type LearningSnapshot } from "../../src/lib/sync/snapshot.ts";
import { immediate } from "../db.ts";
import {
  generateDialoguePart,
  generateDialoguePlan,
  type DialoguePlanGroup,
  type Metric,
} from "./generator.ts";
import { buildSourceIndexForSnapshot, detectLatestExamForSnapshot, extractEligibleWrongWords } from "./pool.ts";
import { completeDialogueJob, enqueueDialoguePrefetch, getDialogueUserPref, releaseDialogueJob } from "./selection.ts";
import { pickVoiceCast, type TtsProvider } from "./tts.ts";
import type {
  ExamId,
  ListeningKind,
  PartAudioManifest,
  RawPartDraft,
  TimedDialogueSentence,
  ValidationResult,
  VoiceCast,
  WrongWordCandidate,
} from "./types.ts";

class LeaseLostError extends Error {
  constructor(jobId: string) {
    super(`Dialogue job lease lost or version changed: ${jobId}`);
  }
}

export interface ClaimedDialogueJob {
  id: string;
  userId: string;
  exam: ExamId;
  kind: ListeningKind;
  cycle: number;
  version: number;
  lane: "fast_cloud" | "bg_local";
  isPrefetch: boolean;
  claimedAt: number | null;
  words: WrongWordCandidate[];
  plan: DialoguePlanGroup[] | null;
}

const SAFE_JOB_ID_RE = /^[A-Za-z0-9_-]{8,128}$/;

/**
 * Safely deletes `<audioDir>/<jobId>` only when `jobId` is a strict single-segment identifier
 * and the resolved path stays strictly inside `audioDir`.
 */
export function safeRemoveJobAudioDir(audioDir: string, jobId: string): boolean {
  if (!SAFE_JOB_ID_RE.test(jobId)) return false;
  const base = resolve(audioDir);
  const target = resolve(base, jobId);
  if (target === base || !target.startsWith(base + sep)) return false;
  if (!existsSync(target)) return false;
  rmSync(target, { recursive: true, force: true });
  return true;
}

export interface PrefetchCleanupResult {
  cleanedJobIds: string[];
  releasedWordsCount: number;
  removedAudioDirs: number;
}

/**
 * Cleans up unclaimed background prefetch jobs belonging to users who have not been active
 * for at least `ttlDays` (based on `MAX(sessions.last_seen_at)`, falling back to `users.updated_at` / `created_at`).
 * Never touches user-claimed or manually created jobs.
 */
export function cleanupInactivePrefetchJobs(
  db: DatabaseSync,
  params: { audioDir: string; ttlDays?: number; now?: number },
): PrefetchCleanupResult {
  const now = params.now ?? Date.now();
  const ttlDays = params.ttlDays ?? 30;
  const cutoff = now - ttlDays * 86_400_000;

  const candidates = db
    .prepare(
      `SELECT j.id
       FROM dialogue_jobs j
       JOIN users u ON u.id = j.user_id
       WHERE j.is_prefetch = 1
         AND j.claimed_at IS NULL
         AND j.status IN ('reserved', 'generating', 'completed', 'partial', 'failed')
         AND COALESCE(
           (SELECT MAX(s.last_seen_at) FROM sessions s WHERE s.user_id = j.user_id),
           u.updated_at,
           u.created_at
         ) <= ?`,
    )
    .all(cutoff);

  const cleanedJobIds: string[] = [];
  let releasedWordsCount = 0;
  let removedAudioDirs = 0;

  for (const row of candidates) {
    const jobId = String(row.id);
    const result = immediate(db, () => {
      const target = db
        .prepare("SELECT id FROM dialogue_jobs WHERE id=? AND is_prefetch=1 AND claimed_at IS NULL AND status != 'released'")
        .get(jobId);
      if (!target) return { cleaned: false, released: 0 };
      const wordRes = db
        .prepare("UPDATE dialogue_words SET reserved_job_id=NULL, updated_at=? WHERE reserved_job_id=?")
        .run(now, jobId);
      const jobRes = db
        .prepare(
          `UPDATE dialogue_jobs
           SET status='released', lease_owner=NULL, lease_expires_at=NULL,
               failure_reason='prefetch_expired_inactive', updated_at=?
           WHERE id=? AND is_prefetch=1 AND claimed_at IS NULL AND status != 'released'`,
        )
        .run(now, jobId);
      return { cleaned: Number(jobRes.changes) > 0, released: Number(wordRes.changes) };
    });
    if (result.cleaned) {
      cleanedJobIds.push(jobId);
      releasedWordsCount += result.released;
      if (safeRemoveJobAudioDir(params.audioDir, jobId)) {
        removedAudioDirs++;
      }
    }
  }

  return { cleanedJobIds, releasedWordsCount, removedAudioDirs };
}

/**
 * Quietly enqueues at most 1 background prefetch set PER USER GLOBALLY:
 * - If `target` is given (after claiming or completing a set), prefetches for `(target.exam, target.kind)`.
 * - Otherwise (e.g. after learning sync), uses the user's remembered `(last_exam, last_kind)` from
 *   `dialogue_user_prefs`, or for brand-new users infers their most recent exam with `kind = "dialogue"`.
 */
export function maybeEnqueuePrefetchForSnapshot(
  db: DatabaseSync,
  params: {
    userId: string;
    snapshot: LearningSnapshot;
    contentDir: string;
    now?: number;
    target?: { exam: ExamId; kind: ListeningKind };
    worker?: Pick<DialogueWorker, "wake">;
  },
): string[] {
  const sourceIndex = buildSourceIndexForSnapshot(params.contentDir, params.snapshot);
  const eligibleWords = extractEligibleWrongWords(params.snapshot, sourceIndex);
  if (eligibleWords.length < 10) return [];

  let target = params.target ?? null;
  if (!target) {
    const remembered = getDialogueUserPref(db, params.userId);
    if (remembered) {
      target = remembered;
    } else {
      const latestExam = detectLatestExamForSnapshot(params.snapshot);
      if (latestExam) target = { exam: latestExam, kind: "dialogue" };
    }
  }
  if (!target) return [];

  const res = enqueueDialoguePrefetch(db, {
    userId: params.userId,
    exam: target.exam,
    kind: target.kind,
    eligibleWords,
    now: params.now,
  });
  if (!res.ok) return [];
  params.worker?.wake();
  return [res.jobId];
}

/**
 * Decides fast cloud TTS vs free background local Kokoro lane:
 * - First set for a user in this (exam, kind) -> fast_cloud (best first impression)
 * - Explicit fast priority -> fast_cloud
 * - Local slow-lane backlog >= threshold -> fast_cloud fallback
 * - Otherwise -> bg_local (¥0 voice API cost)
 */
export function chooseDialogueLane(
  db: DatabaseSync,
  params: { userId: string; exam: ExamId; kind?: ListeningKind; priority?: "fast" | "background"; maxLocalBacklog?: number },
): "fast_cloud" | "bg_local" {
  if (params.priority === "fast") return "fast_cloud";
  const kind = params.kind ?? "dialogue";
  const completedCount = Number(
    db
      .prepare(
        `SELECT count(*) AS n FROM dialogue_jobs
         WHERE user_id=? AND exam=? AND kind=? AND status IN ('completed','partial')
           AND (is_prefetch = 0 OR claimed_at IS NOT NULL)`,
      )
      .get(params.userId, params.exam, kind)?.n ?? 0,
  );
  if (completedCount === 0) return "fast_cloud";
  const backlogLimit = params.maxLocalBacklog ?? 5;
  const activeJobs = db
    .prepare("SELECT words_json FROM dialogue_jobs WHERE status IN ('reserved','generating')")
    .all();
  let localBacklog = 0;
  for (const row of activeJobs) {
    try {
      const parsed = JSON.parse(String(row.words_json)) as { lane?: string };
      if (parsed.lane === "bg_local") localBacklog++;
    } catch {
      /* ignore */
    }
  }
  if (localBacklog >= backlogLimit) return "fast_cloud";
  return "bg_local";
}

export interface PartReadyEvent {
  jobId: string;
  partNo: number;
  elapsedMs: number;
  audio: PartAudioManifest;
}

export interface DialogueWorkerOptions {
  db: DatabaseSync;
  audioDir: string;
  apiKey: string;
  tts: TtsProvider;
  contentDir?: string;
  prefetchEnabled?: boolean;
  prefetchTtlDays?: number;
  cleanupIntervalMs?: number;
  workerId?: string;
  leaseMs?: number;
  pollMs?: number;
  clock?: () => number;
  random?: () => number;
  fetchImpl?: typeof fetch;
  onPartReady?: (event: PartReadyEvent) => void;
  onJobDone?: (event: { jobId: string; status: string; elapsedMs: number }) => void;
}

interface StoredScriptPayload {
  draft?: RawPartDraft;
  validation?: ValidationResult;
}

function hasValidAudioFiles(jobAudioDir: string, audio: PartAudioManifest | null): boolean {
  if (!audio || !audio.audio || !Array.isArray(audio.sentences) || !audio.sentences.length) return false;
  if (!existsSync(join(jobAudioDir, audio.audio))) return false;
  return audio.sentences.every((s) => Boolean(s.audio) && existsSync(join(jobAudioDir, s.audio)));
}

export function retryDialogueJob(
  db: DatabaseSync,
  params: { userId: string; jobId: string; now?: number },
):
  | { ok: true; jobId: string; version: number; alreadyQueued: boolean }
  | { ok: false; reason: "not_found" | "already_completed" | "already_released" } {
  const now = params.now ?? Date.now();
  return immediate(db, () => {
    const job = db
      .prepare("SELECT id, status, version FROM dialogue_jobs WHERE id=? AND user_id=?")
      .get(params.jobId, params.userId);
    if (!job) return { ok: false, reason: "not_found" };
    const status = String(job.status);
    const version = Number(job.version);
    if (status === "completed") return { ok: false, reason: "already_completed" };
    if (status === "released") return { ok: false, reason: "already_released" };
    if (status === "reserved" || status === "generating") {
      return { ok: true, jobId: params.jobId, version, alreadyQueued: true };
    }
    const nextVersion = version + 1;
    db.prepare(
      `UPDATE dialogue_jobs
       SET status='reserved', version=?, lease_owner=NULL, lease_expires_at=NULL, failure_reason=NULL, updated_at=?
       WHERE id=?`,
    ).run(nextVersion, now, params.jobId);

    const parts = db
      .prepare("SELECT part_no, status, script_json FROM dialogue_parts WHERE job_id=?")
      .all(params.jobId);
    for (const row of parts) {
      if (String(row.status) === "ready") continue;
      let nextPartStatus = "pending";
      if (row.script_json) {
        try {
          const parsed = JSON.parse(String(row.script_json)) as StoredScriptPayload;
          if (parsed?.draft && parsed?.validation?.ok) nextPartStatus = "text_ready";
        } catch {
          /* fall back to pending */
        }
      }
      db.prepare(
        `UPDATE dialogue_parts
         SET status=?, version=?, failure_reason=NULL, updated_at=?
         WHERE job_id=? AND part_no=?`,
      ).run(nextPartStatus, nextVersion, now, params.jobId, Number(row.part_no));
    }
    return { ok: true, jobId: params.jobId, version: nextVersion, alreadyQueued: false };
  });
}

export class DialogueWorker {
  private readonly db: DatabaseSync;
  private readonly audioDir: string;
  private readonly apiKey: string;
  private readonly tts: TtsProvider;
  private readonly contentDir?: string;
  private readonly prefetchEnabled: boolean;
  private readonly prefetchTtlDays: number;
  private readonly cleanupIntervalMs: number;
  private readonly workerId: string;
  private readonly leaseMs: number;
  private readonly pollMs: number;
  private readonly clock: () => number;
  private readonly random: () => number;
  private readonly fetchImpl?: typeof fetch;
  private readonly onPartReady?: (event: PartReadyEvent) => void;
  private readonly onJobDone?: (event: { jobId: string; status: string; elapsedMs: number }) => void;
  private timer: NodeJS.Timeout | null = null;
  private cleanupTimer: NodeJS.Timeout | null = null;
  private running = false;
  private stopped = false;
  private drainPromise: Promise<void> | null = null;

  constructor(opts: DialogueWorkerOptions) {
    this.db = opts.db;
    this.audioDir = opts.audioDir;
    this.apiKey = opts.apiKey;
    this.tts = opts.tts;
    this.contentDir = opts.contentDir;
    this.prefetchEnabled = opts.prefetchEnabled ?? true;
    this.prefetchTtlDays = opts.prefetchTtlDays ?? 30;
    this.cleanupIntervalMs = opts.cleanupIntervalMs ?? 3_600_000;
    this.workerId = opts.workerId ?? `worker-${randomUUID().slice(0, 8)}`;
    this.leaseMs = opts.leaseMs ?? 120_000;
    this.pollMs = opts.pollMs ?? 2_000;
    this.clock = opts.clock ?? Date.now;
    this.random = opts.random ?? Math.random;
    this.fetchImpl = opts.fetchImpl;
    this.onPartReady = opts.onPartReady;
    this.onJobDone = opts.onJobDone;
  }

  runCleanup(): PrefetchCleanupResult {
    return cleanupInactivePrefetchJobs(this.db, {
      audioDir: this.audioDir,
      ttlDays: this.prefetchTtlDays,
      now: this.clock(),
    });
  }

  start(): void {
    if (this.timer) return;
    this.stopped = false;
    try {
      this.runCleanup();
    } catch {
      /* never fail worker startup on cleanup error */
    }
    this.cleanupTimer = setInterval(() => {
      try {
        this.runCleanup();
      } catch {
        /* periodic cleanup errors are non-fatal */
      }
    }, this.cleanupIntervalMs);
    this.cleanupTimer.unref?.();
    this.timer = setInterval(() => {
      this.wake();
    }, this.pollMs);
    this.timer.unref?.();
    this.wake();
  }

  wake(): void {
    if (this.stopped || this.running) return;
    this.drainPromise = this.drain().catch(() => {
      /* errors are persisted on job/part rows */
    });
  }

  async stop(): Promise<void> {
    this.stopped = true;
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    if (this.cleanupTimer) {
      clearInterval(this.cleanupTimer);
      this.cleanupTimer = null;
    }
    if (this.drainPromise) {
      await this.drainPromise.catch(() => {});
    }
    await this.tts.close();
  }

  private async drain(): Promise<void> {
    if (this.running || this.stopped) return;
    this.running = true;
    try {
      while (!this.stopped) {
        const processed = await this.runOnce();
        if (!processed) break;
      }
    } finally {
      this.running = false;
    }
  }

  claimNextJob(): ClaimedDialogueJob | null {
    const now = this.clock();
    return immediate(this.db, () => {
      const row = this.db
        .prepare(
          `SELECT id, user_id, exam, kind, cycle, version, words_json, plan_json, is_prefetch, claimed_at
           FROM dialogue_jobs
           WHERE status='reserved'
              OR (status='generating' AND (lease_expires_at IS NULL OR lease_expires_at <= ?))
           ORDER BY
             CASE WHEN is_prefetch = 1 AND claimed_at IS NULL THEN 1 ELSE 0 END ASC,
             created_at ASC
           LIMIT 1`,
        )
        .get(now);
      if (!row) return null;
      const id = String(row.id);
      const version = Number(row.version);
      const res = this.db
        .prepare(
          `UPDATE dialogue_jobs
           SET status='generating', lease_owner=?, lease_expires_at=?, updated_at=?
           WHERE id=? AND version=?`,
        )
        .run(this.workerId, now + this.leaseMs, now, id, version);
      if (!res.changes) return null;
      const parsedWords = JSON.parse(String(row.words_json)) as { words: WrongWordCandidate[]; lane?: "fast_cloud" | "bg_local" };
      const words = parsedWords.words;
      const lane = parsedWords.lane ?? "fast_cloud";
      const plan = row.plan_json ? (JSON.parse(String(row.plan_json)) as DialoguePlanGroup[]) : null;
      return {
        id,
        userId: String(row.user_id),
        exam: String(row.exam) as ExamId,
        kind: String(row.kind ?? "dialogue") as ListeningKind,
        cycle: Number(row.cycle),
        version,
        lane,
        isPrefetch: Number(row.is_prefetch) === 1,
        claimedAt: row.claimed_at == null ? null : Number(row.claimed_at),
        words,
        plan,
      };
    });
  }

  private getLiveJobLane(jobId: string, fallback: "fast_cloud" | "bg_local"): "fast_cloud" | "bg_local" {
    const row = this.db.prepare("SELECT words_json FROM dialogue_jobs WHERE id=?").get(jobId);
    if (!row?.words_json) return fallback;
    try {
      const parsed = JSON.parse(String(row.words_json)) as { lane?: "fast_cloud" | "bg_local" };
      return parsed.lane === "fast_cloud" || parsed.lane === "bg_local" ? parsed.lane : fallback;
    } catch {
      return fallback;
    }
  }

  private isStillUnclaimedPrefetch(jobId: string): boolean {
    const row = this.db.prepare("SELECT is_prefetch, claimed_at FROM dialogue_jobs WHERE id=?").get(jobId);
    return Boolean(row && Number(row.is_prefetch) === 1 && row.claimed_at == null);
  }

  private discardFailedUnclaimedPrefetch(jobId: string, version: number, reason: string): void {
    const now = this.clock();
    releaseDialogueJob(this.db, { jobId, deliveredWordKeys: [], now });
    this.db
      .prepare(
        `UPDATE dialogue_jobs
         SET failure_reason=?, lease_owner=NULL, lease_expires_at=NULL, updated_at=?
         WHERE id=? AND version=?`,
      )
      .run(reason, now, jobId, version);
    safeRemoveJobAudioDir(this.audioDir, jobId);
  }

  private replenishPrefetchAfterManualCompletion(userId: string, exam: ExamId, kind: ListeningKind): void {
    if (!this.prefetchEnabled || !this.contentDir) return;
    const row = this.db.prepare("SELECT payload_json FROM user_learning_data WHERE user_id=?").get(userId);
    if (!row?.payload_json) return;
    try {
      const parsed = sanitizeLearningSnapshot(JSON.parse(String(row.payload_json)) as unknown);
      if (!parsed) return;
      maybeEnqueuePrefetchForSnapshot(this.db, {
        userId,
        snapshot: parsed,
        contentDir: this.contentDir,
        now: this.clock(),
        target: { exam, kind },
      });
    } catch {
      /* replenishment is best-effort */
    }
  }

  private touchLease(jobId: string, version: number): void {
    const now = this.clock();
    const res = this.db
      .prepare(
        `UPDATE dialogue_jobs
         SET lease_expires_at=?, updated_at=?
         WHERE id=? AND version=? AND lease_owner=? AND status='generating'`,
      )
      .run(now + this.leaseMs, now, jobId, version, this.workerId);
    if (!res.changes) throw new LeaseLostError(jobId);
  }

  async runOnce(): Promise<boolean> {
    const job = this.claimNextJob();
    if (!job) return false;
    const jobStart = performance.now();
    const jobAudioDir = join(this.audioDir, job.id);

    try {
      // 1. Ensure 4+3+3 plan and 3 part shells with stable voice casts.
      let plan = job.plan;
      if (!plan || plan.length !== 3) {
        const planned = await generateDialoguePlan({
          apiKey: this.apiKey,
          fetchImpl: this.fetchImpl,
          exam: job.exam,
          kind: job.kind,
          words: job.words,
        });
        if (planned.plan.length !== 3) {
          const reason = planned.planErrors.at(-1) || "Plan generation failed";
          if (this.isStillUnclaimedPrefetch(job.id)) {
            this.discardFailedUnclaimedPrefetch(job.id, job.version, reason);
            this.onJobDone?.({ jobId: job.id, status: "released", elapsedMs: performance.now() - jobStart });
            return true;
          }
          immediate(this.db, () => {
            this.touchLease(job.id, job.version);
            this.db
              .prepare(
                `UPDATE dialogue_jobs
                 SET status='failed', failure_reason=?, lease_owner=NULL, lease_expires_at=NULL, updated_at=?
                 WHERE id=? AND version=?`,
              )
              .run(reason, this.clock(), job.id, job.version);
          });
          this.onJobDone?.({ jobId: job.id, status: "failed", elapsedMs: performance.now() - jobStart });
          return true;
        }
        plan = planned.plan;
        let prevCast: VoiceCast | undefined;
        immediate(this.db, () => {
          this.touchLease(job.id, job.version);
          const now = this.clock();
          this.db
            .prepare("UPDATE dialogue_jobs SET plan_json=?, updated_at=? WHERE id=? AND version=?")
            .run(JSON.stringify(plan), now, job.id, job.version);
          for (let idx = 0; idx < 3; idx++) {
            const cast = pickVoiceCast(prevCast, this.random);
            prevCast = cast;
            this.db
              .prepare(
                `INSERT OR IGNORE INTO dialogue_parts
                 (job_id, part_no, version, status, targets_json, voice_json, metrics_json, retries_used, updated_at)
                 VALUES(?, ?, ?, 'pending', ?, ?, ?, 0, ?)`,
              )
              .run(
                job.id,
                idx + 1,
                job.version,
                JSON.stringify(plan![idx].targets),
                JSON.stringify(cast),
                idx === 0 ? JSON.stringify(planned.metrics) : "[]",
                now,
              );
          }
        });
      }

      // 2. Part-1-first pipeline: text generation for part N+1 overlaps with TTS of part N!
      let ttsChain: Promise<void> = Promise.resolve();
      let ttsLeaseError: LeaseLostError | null = null;

      for (let partNo = 1; partNo <= 3; partNo++) {
        if (ttsLeaseError) throw ttsLeaseError;
        const group = plan[partNo - 1]!;
        const existing = this.db
          .prepare("SELECT status, script_json, voice_json, audio_json, metrics_json FROM dialogue_parts WHERE job_id=? AND part_no=?")
          .get(job.id, partNo);

        const existingVoice: VoiceCast = existing?.voice_json
          ? (JSON.parse(String(existing.voice_json)) as VoiceCast)
          : pickVoiceCast(undefined, this.random);
        const existingAudio: PartAudioManifest | null = existing?.audio_json
          ? (JSON.parse(String(existing.audio_json)) as PartAudioManifest)
          : null;

        // Already finished and verified on disk: keep untouched on retry/recovery!
        if (String(existing?.status) === "ready" && hasValidAudioFiles(jobAudioDir, existingAudio)) {
          continue;
        }

        let scriptPayload: StoredScriptPayload | null = null;
        if (existing?.script_json) {
          try {
            const parsed = JSON.parse(String(existing.script_json)) as StoredScriptPayload;
            if (parsed?.draft && parsed?.validation?.ok && parsed.validation.sentenceItems?.length) {
              scriptPayload = parsed;
            }
          } catch {
            scriptPayload = null;
          }
        }

        // Generate text only if we don't already have an accepted script for this part.
        if (!scriptPayload) {
          const partResult = await generateDialoguePart({
            apiKey: this.apiKey,
            fetchImpl: this.fetchImpl,
            exam: job.exam,
            kind: job.kind,
            group,
            allPool: job.words,
          });
          const prevMetrics: Metric[] = existing?.metrics_json ? (JSON.parse(String(existing.metrics_json)) as Metric[]) : [];
          const combinedMetrics = [...prevMetrics, ...partResult.metrics];

          if (!partResult.passed || !partResult.finalDraft || !partResult.validation?.ok) {
            immediate(this.db, () => {
              this.touchLease(job.id, job.version);
              this.db
                .prepare(
                  `UPDATE dialogue_parts
                   SET status='failed', version=?, script_json=?, attempts_json=?, metrics_json=?,
                       failure_reason=?, retries_used=?, voice_json=?, updated_at=?
                   WHERE job_id=? AND part_no=?`,
                )
                .run(
                  job.version,
                  JSON.stringify({ draft: partResult.finalDraft, validation: partResult.validation }),
                  JSON.stringify({
                    initialDraft: partResult.initialDraft,
                    rewrites: partResult.rewrites,
                    reviews: partResult.reviews,
                  }),
                  JSON.stringify(combinedMetrics),
                  partResult.failureReason ?? "text_failed",
                  partResult.rewrites.length,
                  JSON.stringify(existingVoice),
                  this.clock(),
                  job.id,
                  partNo,
                );
            });
            continue;
          }

          scriptPayload = { draft: partResult.finalDraft, validation: partResult.validation };
          immediate(this.db, () => {
            this.touchLease(job.id, job.version);
            this.db
              .prepare(
                `UPDATE dialogue_parts
                 SET status='text_ready', version=?, script_json=?, attempts_json=?, metrics_json=?,
                     failure_reason=NULL, retries_used=?, voice_json=?, updated_at=?
                 WHERE job_id=? AND part_no=?`,
              )
              .run(
                job.version,
                JSON.stringify(scriptPayload),
                JSON.stringify({
                  initialDraft: partResult.initialDraft,
                  rewrites: partResult.rewrites,
                  reviews: partResult.reviews,
                }),
                JSON.stringify(combinedMetrics),
                partResult.rewrites.length,
                JSON.stringify(existingVoice),
                this.clock(),
                job.id,
                partNo,
              );
          });
        }

        // Enqueue TTS on single-concurrency chain while loop immediately proceeds to next part's text!
        const finalScript = scriptPayload;
        const capturedPartNo = partNo;
        const capturedVoice = existingVoice;
        ttsChain = ttsChain.then(async () => {
          if (ttsLeaseError) return;
          try {
            immediate(this.db, () => {
              this.touchLease(job.id, job.version);
              this.db
                .prepare("UPDATE dialogue_parts SET status='synthesizing', updated_at=? WHERE job_id=? AND part_no=?")
                .run(this.clock(), job.id, capturedPartNo);
            });
            const validation = finalScript.validation!;
            const liveLane = this.getLiveJobLane(job.id, job.lane);
            const ttsRes = await this.tts.synthesize({
              outDir: jobAudioDir,
              partNo: capturedPartNo,
              voice: capturedVoice,
              lane: liveLane,
              sentences: validation.sentenceItems,
            });
            if (ttsRes.sentences.length !== validation.sentenceItems.length) {
              throw new Error(
                `TTS sentence count mismatch: expected ${validation.sentenceItems.length}, got ${ttsRes.sentences.length}`,
              );
            }
            const timedSentences: TimedDialogueSentence[] = validation.sentenceItems.map((s, idx) => {
              const timing = ttsRes.sentences[idx]!;
              return { ...s, audio: timing.audio, start: timing.start, end: timing.end };
            });
            const audioManifest: PartAudioManifest = {
              provider: ttsRes.provider,
              audio: ttsRes.audio,
              sha256: ttsRes.sha256,
              bytes: ttsRes.bytes,
              durationSec: ttsRes.durationSec,
              initialDurationSec: ttsRes.initialDurationSec,
              speed: ttsRes.speed,
              tempo: ttsRes.tempo,
              inferenceMs: ttsRes.inferenceMs,
              encodeMs: ttsRes.encodeMs,
              totalMs: ttsRes.totalMs,
              sentences: timedSentences,
            };
            immediate(this.db, () => {
              this.touchLease(job.id, job.version);
              this.db
                .prepare(
                  `UPDATE dialogue_parts
                   SET status='ready', version=?, audio_json=?, failure_reason=NULL, updated_at=?
                   WHERE job_id=? AND part_no=?`,
                )
                .run(job.version, JSON.stringify(audioManifest), this.clock(), job.id, capturedPartNo);
            });
            this.onPartReady?.({
              jobId: job.id,
              partNo: capturedPartNo,
              elapsedMs: performance.now() - jobStart,
              audio: audioManifest,
            });
          } catch (err) {
            if (err instanceof LeaseLostError) {
              ttsLeaseError = err;
              return;
            }
            const reason = `tts_failed: ${err instanceof Error ? err.message : String(err)}`;
            try {
              immediate(this.db, () => {
                this.touchLease(job.id, job.version);
                this.db
                  .prepare(
                    `UPDATE dialogue_parts
                     SET status='failed', failure_reason=?, updated_at=?
                     WHERE job_id=? AND part_no=?`,
                  )
                  .run(reason, this.clock(), job.id, capturedPartNo);
              });
            } catch (leaseErr) {
              if (leaseErr instanceof LeaseLostError) ttsLeaseError = leaseErr;
            }
          }
        });
      }

      await ttsChain;
      if (ttsLeaseError) throw ttsLeaseError;

      // 3. Final settlement based on how many parts are ready.
      const unclaimedPrefetch = this.isStillUnclaimedPrefetch(job.id);
      const finalStatus = immediate(this.db, () => {
        this.touchLease(job.id, job.version);
        const rows = this.db
          .prepare("SELECT status FROM dialogue_parts WHERE job_id=?")
          .all(job.id);
        const readyCount = rows.filter((r) => String(r.status) === "ready").length;
        if (readyCount === 3) {
          this.db
            .prepare("UPDATE dialogue_jobs SET lease_owner=NULL, lease_expires_at=NULL, failure_reason=NULL WHERE id=?")
            .run(job.id);
          return "completed" as const;
        }
        if (unclaimedPrefetch) {
          return "prefetch_discard" as const;
        }
        const status = readyCount > 0 ? ("partial" as const) : ("failed" as const);
        const reason = readyCount > 0 ? "partial_parts_failed" : "all_parts_failed";
        this.db
          .prepare(
            `UPDATE dialogue_jobs
             SET status=?, failure_reason=?, lease_owner=NULL, lease_expires_at=NULL, updated_at=?
             WHERE id=? AND version=?`,
          )
          .run(status, reason, this.clock(), job.id, job.version);
        return status;
      });

      if (finalStatus === "prefetch_discard") {
        this.discardFailedUnclaimedPrefetch(job.id, job.version, "prefetch_incomplete_parts");
        this.onJobDone?.({ jobId: job.id, status: "released", elapsedMs: performance.now() - jobStart });
        return true;
      }

      if (finalStatus === "completed") {
        completeDialogueJob(this.db, { jobId: job.id, expectedVersion: job.version, now: this.clock() });
        if (!this.isStillUnclaimedPrefetch(job.id)) {
          this.replenishPrefetchAfterManualCompletion(job.userId, job.exam, job.kind);
        }
      }
      this.onJobDone?.({ jobId: job.id, status: finalStatus, elapsedMs: performance.now() - jobStart });
      return true;
    } catch (err) {
      if (err instanceof LeaseLostError) return true;
      try {
        if (this.isStillUnclaimedPrefetch(job.id)) {
          this.discardFailedUnclaimedPrefetch(job.id, job.version, String(err));
          return true;
        }
        immediate(this.db, () => {
          this.touchLease(job.id, job.version);
          this.db
            .prepare(
              `UPDATE dialogue_jobs
               SET status='failed', failure_reason=?, lease_owner=NULL, lease_expires_at=NULL, updated_at=?
               WHERE id=? AND version=?`,
            )
            .run(String(err), this.clock(), job.id, job.version);
        });
      } catch {
        /* ignore if lease already lost */
      }
      return true;
    }
  }
}
