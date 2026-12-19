import type { JudgeResult } from "../judge";

export interface ProgressStore {
  lastSectionId: string | null;
  sections: Record<string, SectionProgress>;
}

export interface SectionProgress {
  currentIndex: number;
  inputs: Record<string, string>;
  firstResults: Record<string, BlankAttempt>;
  retryResults: Record<string, BlankAttempt>;
  revealed: number[];
  completedAt: string | null;
}

export interface BlankAttempt {
  input: string;
  result: JudgeResult;
}

export interface LoadProgressResult {
  store: ProgressStore;
  discardedSectionIds: string[];
  reset: boolean;
}
