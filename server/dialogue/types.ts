export type { ExamId } from "../../src/lib/exam.ts";
export type { ListeningKind } from "../../src/lib/dialogue/kinds.ts";

export const ALLOWED_KINDS_BY_EXAM: Record<"ielts" | "cet4" | "cet6", readonly ("news" | "dialogue" | "passage" | "lecture")[]> = {
  ielts: ["dialogue", "passage"],
  cet4: ["news", "dialogue", "passage"],
  cet6: ["dialogue", "passage", "lecture"],
};

export function isKindAllowedForExam(exam: "ielts" | "cet4" | "cet6", kind: string): kind is "news" | "dialogue" | "passage" | "lecture" {
  return (ALLOWED_KINDS_BY_EXAM[exam] as readonly string[]).includes(kind);
}

export function isSingleSpeakerKind(kind: "news" | "dialogue" | "passage" | "lecture"): boolean {
  return kind !== "dialogue";
}
export interface WrongWordCandidate {
  wordKey: string;
  answer: string;
  latestAt?: string;
  sources?: string[];
  originalSentence?: string;
}
export interface SourceSentenceInfo { originalSentence: string }
export interface Turn { speaker: "A" | "B"; text: string }
export interface RawPartDraft { title: string; turns: Turn[]; cues: Record<string,string> }
export interface ValidationError { code: string; message: string; detail: string }
export interface Blank { answer: string; charStart: number; charEnd: number; notePrompt: string }
export interface SentenceBlank {
  id: string;
  kind: "frequent";
  questionNo: null;
  answer: string;
  accepted: string[];
  charStart: number;
  charEnd: number;
  notePrompt: string;
}
export interface DialogueSentence {
  index: number;
  speaker: "A" | "B";
  turn: number;
  text: string;
  blanks: SentenceBlank[];
}
export interface VoiceCast {
  lang: "en-gb" | "en-us";
  A: string;
  B: string;
}
export interface TimedDialogueSentence extends DialogueSentence {
  audio: string;
  start: number;
  end: number;
}
export interface PartAudioManifest {
  provider: string;
  audio: string;
  sha256: string;
  bytes: number;
  durationSec: number;
  initialDurationSec: number;
  speed: number;
  tempo: number;
  inferenceMs: number;
  encodeMs: number;
  totalMs: number;
  sentences: TimedDialogueSentence[];
}
export interface ValidationResult {
  ok: boolean; errors: ValidationError[]; wordCount: number; turnCount: number;
  text: string; sentences: string[]; sentenceItems: DialogueSentence[]; blanks: Blank[];
}
export type ReserveResult =
  | { ok: true; jobId: string; cycle: number; version: number; reusedExisting: boolean;
      kind?: "news" | "dialogue" | "passage" | "lecture";
      words: WrongWordCandidate[]; freshCount: number; reusedOldCount: number;
      claimedPrefetch?: boolean; stagedReveal?: boolean; lane?: "fast_cloud" | "bg_local";
      supersededPrefetchIds?: string[] }
  | { ok: false; reason: "too_few_words"|"pending_jobs"|"needs_top_up"|"cycle_complete"|"released_request";
      totalEligible: number; freshAvailable: number; needed: number; pendingJobIds?: string[] };

export type PrefetchEnqueueResult =
  | { ok: true; jobId: string; exam: "ielts" | "cet4" | "cet6"; kind: "news" | "dialogue" | "passage" | "lecture";
      cycle: number; words: WrongWordCandidate[]; freshCount: number; reusedOldCount: number }
  | {
      ok: false;
      reason: "already_has_prefetch" | "active_manual_job" | "too_few_words" | "pending_jobs" | "cycle_complete";
      existingJobId?: string;
    };
