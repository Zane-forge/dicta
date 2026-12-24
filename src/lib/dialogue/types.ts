import type { ExamId } from "../exam";
import type { ErrorType } from "../judge";
import type { ListeningKind } from "./kinds";

export type DialoguePartStatus = "pending" | "text_ready" | "synthesizing" | "ready" | "failed";

export interface DialoguePartState {
  partNo: number;
  status: DialoguePartStatus;
  failureReason: string | null;
}

export interface DialogueJobView {
  jobId: string;
  exam: ExamId;
  kind: ListeningKind;
  status: string;
  uiState: "preparing" | "ready" | "partial_failed" | "failed";
  playableParts: number[];
  failedParts: number[];
  canRetry: boolean;
  parts: DialoguePartState[];
  createdAt: string | null;
}

export type DialogueBlockReason = "too_few_words" | "needs_top_up" | "cycle_complete" | "pending_jobs";

export type CreateDialogueResult =
  | { ok: true; job: DialogueJobView; stagedReveal: boolean; revealDurationMs: number }
  | {
      ok: false;
      reason: DialogueBlockReason;
      totalEligible: number;
      freshAvailable: number;
      needed: number;
      pendingJobIds: string[];
    };

export interface DialogueBlankPayload {
  id: string;
  kind: "frequent" | "keypoint";
  questionNo: number | null;
  charStart: number;
  charEnd: number;
}

export interface DialogueSentencePayload {
  index: number;
  audioUrl: string;
  start: number;
  end: number;
  maskedText: string;
  blanks: DialogueBlankPayload[];
}

export interface DialoguePartPayload {
  jobId: string;
  partNo: number;
  sentences: DialogueSentencePayload[];
}

export interface DialogueGradedBlank {
  id: string;
  kind: "frequent" | "keypoint";
  questionNo: number | null;
  charStart: number;
  charEnd: number;
  answer: string;
  accepted: string[];
  input: string;
  correct: boolean;
  errorType: ErrorType | null;
}

export interface DialogueGrade {
  index: number;
  text: string;
  blanks: DialogueGradedBlank[];
}
