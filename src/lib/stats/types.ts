import type { DailyCheckInResponse } from "../auth/types";
import type { ExamId } from "../exam";
import type { ErrorType } from "../judge";
import type { ListeningTimeStore } from "../listeningTime";
import type { NotebookLinksStore } from "../notebook/paperLinks";
import type { NotebookStore } from "../notebook/types";
import type { PaperActivityStore } from "../papers/storage";
import type { QuestionGroup } from "../papers/types";
import type { ShadowingStore } from "../shadowing";
import type { ProgressStore } from "../storage/types";

export type StatsRange = "7d" | "30d" | "all";

export interface StatsInput {
  /** 兼容保留字段；统计口径已统一为全考试汇总，不再按单考试过滤。 */
  exam?: ExamId;
  range: StatsRange;
  now?: Date;
  catalog: readonly QuestionGroup[];
  progress: ProgressStore;
  paperActivity: PaperActivityStore;
  notebook: NotebookStore;
  links: NotebookLinksStore;
  shadowing?: ShadowingStore;
  listeningTime?: ListeningTimeStore;
  cloudCheckIn: DailyCheckInResponse | null;
  cloudPointsTotal?: number | null;
}

export interface GrowthTrendPoint {
  label: string;
  dayKey: string;
  dailyMinutes: number;
  cumulativeMinutes: number;
  dailyActivities: number;
  cumulativeActivities: number;
}

export interface GrowthTrendStats {
  totalSeconds: number;
  totalMinutes: number;
  totalActivities: number;
  points: GrowthTrendPoint[];
  hasData: boolean;
}

export type PracticeMapKey = "paper" | "intensive" | "daily" | "shadowing" | "redo";

export interface PracticeMapRow {
  key: PracticeMapKey;
  label: string;
  count: number;
  unit: string;
  percent: number;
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
  isToday: boolean;
}

export interface ActivityHeatmapStats {
  cells: HeatmapCell[];
  streakDays: number;
  longestStreak: number;
  monthActiveDays: number;
  totalActiveDays: number;
}

export interface AssetWallStats {
  /** 累计听对的词 + 刷题答对的题 */
  conqueredItems: number;
  /** 累计跟读去重句数 */
  shadowingSentences: number;
  /** 累计开口跟读总次数 */
  shadowingAttempts: number;
  /** 累计完成的精听节数 */
  intensiveSections: number;
  /** 累计复盘盖章（听力日签）数 */
  stamps: number;
  /** 累计获得积分（未登录时为 null） */
  totalPoints: number | null;
}

export interface NextTargetWordItem {
  wordId: string;
  answer: string;
  wrongCount: number;
  errorTypes: ErrorType[];
}

export interface ConquestStats {
  /** 累计已攻克的难词与错题总数（只增不减） */
  conqueredCount: number;
  /** 累计重练逆袭次数（首刷错重练对 + 错词本重做对） */
  retryComebackCount: number;
  /** 尚未攻克的待巩固数量 */
  pendingCount: number;
  /** 最多 3 个“差一步就能拿下”的待巩固词 */
  nextTargets: NextTargetWordItem[];
}

export interface StatsSnapshot {
  range: StatsRange;
  hasAnyActivity: boolean;
  growth: GrowthTrendStats;
  practiceMap: PracticeMapRow[];
  errors: ErrorDiagnosisStats;
  heatmap: ActivityHeatmapStats;
  assets: AssetWallStats;
  conquest: ConquestStats;
}
