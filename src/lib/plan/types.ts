import type { HomeCard } from "../../features/home/sectionState";
import type { ExamId } from "../exam";

export type PlanMode = "auto" | "manual";

export type PlanTaskId = "review_words" | "daily_material" | "replay_real";

export interface PlanDailyState {
  day: string;
  skippedIds: PlanTaskId[];
  completedIds: PlanTaskId[];
  replayOffset: number;
}

export interface ExamCountdownInfo {
  exam: ExamId;
  examLabel: string;
  daysRemaining: number;
  /** 当前为占位假数据，待后续按官方考期/自定义考期测算后置为 false。 */
  isPlaceholder: boolean;
}

export interface ReviewWordsTask {
  id: "review_words";
  status: "done" | "ready" | "empty";
  wordCount: number;
  previewWords: string[];
  skipped: boolean;
}

export interface DailyMaterialTask {
  id: "daily_material";
  status: "done" | "ready";
  topicLabel: string;
  title: string;
  subtitle: string;
  durationLabel: string;
  skipped: boolean;
  isPlaceholder: true;
}

export interface ReplayRealTask {
  id: "replay_real";
  status: "done" | "ready" | "empty";
  card: HomeCard | null;
  title: string;
  bookLabel?: string;
  sectionLabel?: string;
  subtitle: string;
  durationLabel: string;
  canSwap: boolean;
  skipped: boolean;
}

export interface PracticeCardData {
  reviewWords: ReviewWordsTask;
  dailyMaterial: DailyMaterialTask;
  replayReal: ReplayRealTask;
  /** 当前最推荐开始的卡片，用来渲染高亮边框。 */
  recommendedId: PlanTaskId | null;
  completedCount: number;
  totalCount: number;
  /** 当前考种完全未开始的真题套数。 */
  remainingSets: number;
  /** 标记为留作模考的套数（后续接入用户设置）。 */
  reservedMockSets: number;
}
