import type { ExamId } from "../exam";
import type { ErrorType } from "../judge";
import type { ListeningKind } from "./kinds";
import type {
  CreateDialogueResult,
  DialogueBlankPayload,
  DialogueBlockReason,
  DialogueGrade,
  DialogueGradedBlank,
  DialogueJobView,
  DialoguePartPayload,
  DialoguePartState,
  DialoguePartStatus,
  DialogueSentencePayload,
} from "./types";

const EXAMS = new Set<ExamId>(["ielts", "cet4", "cet6"]);
const KINDS = new Set<ListeningKind>(["news", "dialogue", "passage", "lecture"]);
const PART_STATUSES = new Set<DialoguePartStatus>(["pending", "text_ready", "synthesizing", "ready", "failed"]);
const BLOCKS = new Set<DialogueBlockReason>(["too_few_words", "needs_top_up", "cycle_complete", "pending_jobs"]);
const ERRORS = new Set<ErrorType>(["empty", "plural", "spelling", "wordCount", "misheard"]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function numberValue(value: unknown, fallback = 0): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function stringOrNull(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

export function parseDialogueJob(data: unknown): DialogueJobView | null {
  if (!isRecord(data) || typeof data.jobId !== "string" || !EXAMS.has(data.exam as ExamId)) return null;
  if (!Array.isArray(data.parts)) return null;
  const parts: DialoguePartState[] = [];
  for (const item of data.parts) {
    if (!isRecord(item) || typeof item.partNo !== "number") return null;
    const status = PART_STATUSES.has(item.status as DialoguePartStatus) ? (item.status as DialoguePartStatus) : "pending";
    parts.push({
      partNo: item.partNo,
      status,
      failureReason: stringOrNull(item.failureReason),
    });
  }
  const uiState = data.uiState;
  if (uiState !== "preparing" && uiState !== "ready" && uiState !== "partial_failed" && uiState !== "failed") return null;
  const kind: ListeningKind = KINDS.has(data.kind as ListeningKind) ? (data.kind as ListeningKind) : "dialogue";
  return {
    jobId: data.jobId,
    exam: data.exam as ExamId,
    kind,
    status: typeof data.status === "string" ? data.status : "",
    uiState,
    playableParts: Array.isArray(data.playableParts) ? data.playableParts.filter((item) => typeof item === "number") : [],
    failedParts: Array.isArray(data.failedParts) ? data.failedParts.filter((item) => typeof item === "number") : [],
    canRetry: data.canRetry === true,
    parts,
    createdAt: stringOrNull(data.createdAt),
  };
}

export function parseDialogueJobList(data: unknown): DialogueJobView[] | null {
  if (!isRecord(data) || !Array.isArray(data.jobs)) return null;
  const jobs: DialogueJobView[] = [];
  for (const item of data.jobs) {
    const parsed = parseDialogueJob(item);
    if (parsed) jobs.push(parsed);
  }
  return jobs;
}

export function parseCreateDialogue(data: unknown): CreateDialogueResult | null {
  if (!isRecord(data)) return null;
  if (data.ok === false) {
    if (!BLOCKS.has(data.reason as DialogueBlockReason)) return null;
    return {
      ok: false,
      reason: data.reason as DialogueBlockReason,
      totalEligible: numberValue(data.totalEligible),
      freshAvailable: numberValue(data.freshAvailable),
      needed: numberValue(data.needed),
      pendingJobIds: Array.isArray(data.pendingJobIds)
        ? data.pendingJobIds.filter((item): item is string => typeof item === "string" && item.length > 0)
        : [],
    };
  }
  if (data.ok !== true) return null;
  const job = parseDialogueJob(data);
  if (!job) return null;
  const stagedReveal = data.stagedReveal === true;
  const rawDuration = typeof data.revealDurationMs === "number" && Number.isFinite(data.revealDurationMs) && data.revealDurationMs > 0
    ? data.revealDurationMs
    : 15_000;
  return { ok: true, job, stagedReveal, revealDurationMs: rawDuration };
}

function parseBlank(data: unknown): DialogueBlankPayload | null {
  if (!isRecord(data) || typeof data.id !== "string") return null;
  return {
    id: data.id,
    kind: data.kind === "keypoint" ? "keypoint" : "frequent",
    questionNo: typeof data.questionNo === "number" ? data.questionNo : null,
    charStart: numberValue(data.charStart),
    charEnd: numberValue(data.charEnd),
  };
}

export function parseDialoguePart(data: unknown): DialoguePartPayload | null {
  if (!isRecord(data) || typeof data.jobId !== "string" || typeof data.partNo !== "number" || !Array.isArray(data.sentences)) {
    return null;
  }
  const sentences: DialogueSentencePayload[] = [];
  for (const item of data.sentences) {
    if (!isRecord(item) || typeof item.index !== "number" || typeof item.maskedText !== "string" || typeof item.audioUrl !== "string") {
      return null;
    }
    if (!Array.isArray(item.blanks)) return null;
    const blanks: DialogueBlankPayload[] = [];
    for (const blank of item.blanks) {
      const parsed = parseBlank(blank);
      if (!parsed) return null;
      blanks.push(parsed);
    }
    sentences.push({
      index: item.index,
      audioUrl: item.audioUrl,
      start: numberValue(item.start),
      end: numberValue(item.end),
      maskedText: item.maskedText,
      blanks,
    });
  }
  return { jobId: data.jobId, partNo: data.partNo, sentences };
}

function parseGradedBlank(data: unknown): DialogueGradedBlank | null {
  if (!isRecord(data) || typeof data.id !== "string" || typeof data.answer !== "string") return null;
  if (typeof data.correct !== "boolean") return null;
  const errorType = data.errorType === null ? null : ERRORS.has(data.errorType as ErrorType) ? (data.errorType as ErrorType) : null;
  if (data.errorType !== null && errorType === null) return null;
  return {
    id: data.id,
    kind: data.kind === "keypoint" ? "keypoint" : "frequent",
    questionNo: typeof data.questionNo === "number" ? data.questionNo : null,
    charStart: numberValue(data.charStart),
    charEnd: numberValue(data.charEnd),
    answer: data.answer,
    accepted: Array.isArray(data.accepted) ? data.accepted.filter((item): item is string => typeof item === "string") : [],
    input: typeof data.input === "string" ? data.input : "",
    correct: data.correct,
    errorType,
  };
}

export function parseDialogueGrade(data: unknown): DialogueGrade | null {
  if (!isRecord(data) || typeof data.index !== "number" || typeof data.text !== "string" || !Array.isArray(data.blanks)) return null;
  const blanks: DialogueGradedBlank[] = [];
  for (const item of data.blanks) {
    const parsed = parseGradedBlank(item);
    if (!parsed) return null;
    blanks.push(parsed);
  }
  return { index: data.index, text: data.text, blanks };
}
