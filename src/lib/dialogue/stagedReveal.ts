import { copy } from "../../copy";
import type { ListeningKind } from "./kinds";
import type { DialogueJobView, DialoguePartStatus } from "./types";

export const DEFAULT_STAGED_REVEAL_MS = 15_000;

export type StagedRevealOrbState = "thinking" | "planning" | "writing" | "working";

export interface StagedRevealCue {
  state: StagedRevealOrbState;
  label: string;
}

export interface StagedRevealFrame {
  active: boolean;
  done: boolean;
  cue: StagedRevealCue | null;
  partStatuses: [DialoguePartStatus, DialoguePartStatus, DialoguePartStatus];
}

export function dialoguePlanningCopy(kind: ListeningKind = "dialogue"): string {
  return kind === "dialogue" ? copy.dialogueOrbPlanning : copy.dialogueOrbPlanningMonologue;
}

export function dialogueWorkingFirstCopy(kind: ListeningKind = "dialogue"): string {
  if (kind === "news") return copy.dialogueOrbWorkingFirstNews;
  if (kind === "passage") return copy.dialogueOrbWorkingFirstPassage;
  if (kind === "lecture") return copy.dialogueOrbWorkingFirstLecture;
  return copy.dialogueOrbWorkingFirst;
}

const BASE_MS = 15_000;

/**
 * Pure time-driven state machine for the fixed 15-second progressive reveal
 * when claiming a pre-generated (3/3 ready) dialogue set.
 * Scales proportionally if `durationMs` differs from 15000ms.
 */
export function evaluateStagedReveal(
  elapsedMs: number,
  durationMs: number = DEFAULT_STAGED_REVEAL_MS,
  kind: ListeningKind = "dialogue",
): StagedRevealFrame {
  const safeDuration = Number.isFinite(durationMs) && durationMs > 0 ? durationMs : DEFAULT_STAGED_REVEAL_MS;
  const elapsed = Math.max(0, Number.isFinite(elapsedMs) ? elapsedMs : 0);

  if (elapsed >= safeDuration) {
    return {
      active: false,
      done: true,
      cue: null,
      partStatuses: ["ready", "ready", "ready"],
    };
  }

  const normalized = (elapsed / safeDuration) * BASE_MS;

  if (normalized < 2_500) {
    return {
      active: true,
      done: false,
      cue: { state: "thinking", label: copy.dialogueOrbThinking },
      partStatuses: ["pending", "pending", "pending"],
    };
  }
  if (normalized < 5_500) {
    return {
      active: true,
      done: false,
      cue: { state: "planning", label: dialoguePlanningCopy(kind) },
      partStatuses: ["pending", "pending", "pending"],
    };
  }
  if (normalized < 8_500) {
    return {
      active: true,
      done: false,
      cue: { state: "writing", label: copy.dialogueOrbWriting },
      partStatuses: ["pending", "pending", "pending"],
    };
  }
  if (normalized < 11_500) {
    return {
      active: true,
      done: false,
      cue: { state: "working", label: dialogueWorkingFirstCopy(kind) },
      partStatuses: ["synthesizing", "pending", "pending"],
    };
  }
  if (normalized < 13_500) {
    return {
      active: true,
      done: false,
      cue: { state: "working", label: copy.dialogueOrbWorkingSecond },
      partStatuses: ["ready", "synthesizing", "pending"],
    };
  }
  return {
    active: true,
    done: false,
    cue: { state: "working", label: copy.dialogueOrbWorkingThird },
    partStatuses: ["ready", "ready", "synthesizing"],
  };
}

/** Projects a ready DialogueJobView into the staged progressive state while reveal is active. */
export function projectStagedRevealJob(job: DialogueJobView, frame: StagedRevealFrame | null): DialogueJobView {
  if (!frame || !frame.active) return job;
  const parts = job.parts.map((part, idx) => {
    const slot = part.partNo >= 1 && part.partNo <= 3 ? part.partNo - 1 : idx;
    const status = frame.partStatuses[slot] ?? "pending";
    return { ...part, status, failureReason: null };
  });
  const playableParts = parts.filter((part) => part.status === "ready").map((part) => part.partNo);
  return {
    ...job,
    status: "generating",
    uiState: playableParts.length > 0 ? "ready" : "preparing",
    playableParts,
    failedParts: [],
    canRetry: false,
    parts,
  };
}
