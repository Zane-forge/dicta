import type { DailyCheckInResponse } from "../auth/types";
import type { CetMaterialType, ExamId } from "../exam";
import type { ErrorType } from "../judge";
import type { NotebookLinksStore } from "../notebook/paperLinks";
import type { NotebookStore } from "../notebook/types";
import type { PaperActivityStore } from "../papers/storage";
import type { QuestionGroup, QuestionKind } from "../papers/types";
import type { ProgressStore } from "../storage/types";

export type StatsRange = "7d" | "30d" | "all";

export interface StatsInput {
  exam: ExamId;
  range: StatsRange;
  now?: Date;
  catalog: readonly QuestionGroup[];
  progress: ProgressStore;
  paperActivity: PaperActivityStore;
  notebook: NotebookStore;
  links: NotebookLinksStore;
  cloudCheckIn: DailyCheckInResponse | null;
}

export interface AccuracyTrendPoint {
  label: string;
  dayKey: string;
  firstAccuracy: number | null;
  retryAccuracy: number | null;
  firstCount: number;
  retryCount: number;
}

export interface AccuracyTrendStats {
  overallAccuracy: number | null;
  deltaPercent: number | null;
  points: AccuracyTrendPoint[];
  hasFirstData: boolean;
  hasRetryData: boolean;
}

export interface StrengthRow {
  key: QuestionKind | CetMaterialType;
  label: string;
  accuracy: number | null;
  correct: number;
  total: number;
}

export interface ErrorDiagnosisRow {
  type: ErrorType;
  count: number;
  percent: number;
}

export interface ErrorDiagnosisStats {
  totalErrors: number;
  rows: ErrorDiagnosisRow[];
}

export interface HeatmapCell {
  dayKey: string;
  count: number;
  level: 0 | 1 | 2 | 3 | 4;
}

export interface ActivityHeatmapStats {
  cells: HeatmapCell[];
  streakDays: number;
  monthActiveDays: number;
  totalActiveDays: number;
}

export interface AccumulationStats {
  intensiveSections: number;
  paperQuestions: number;
  stamps: number;
}

export interface StubbornWordItem {
  wordId: string;
  answer: string;
  wrongCount: number;
  errorTypes: ErrorType[];
}

export interface DigestionStats {
  masteredCount: number;
  totalCount: number;
  percent: number;
  topStubborn: StubbornWordItem[];
}

export interface StatsSnapshot {
  exam: ExamId;
  range: StatsRange;
  trend: AccuracyTrendStats;
  strengths: StrengthRow[];
  errors: ErrorDiagnosisStats;
  heatmap: ActivityHeatmapStats;
  accumulation: AccumulationStats;
  digestion: DigestionStats;
}
