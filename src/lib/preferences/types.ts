import type { ExamId } from "../exam";

export const PLANNING_MODES = ["guided", "self"] as const;
export type PlanningMode = (typeof PLANNING_MODES)[number];

export const INTEREST_TOPICS = ["campus", "tech", "culture", "nature"] as const;
export type InterestTopic = (typeof INTEREST_TOPICS)[number];

export const ASSISTANT_FREQUENCIES = ["normal", "less", "off"] as const;
export type AssistantFrequency = (typeof ASSISTANT_FREQUENCIES)[number];

export const ASSISTANT_CHARACTERS = ["juanjuan", "bobo"] as const;
export type AssistantCharacter = (typeof ASSISTANT_CHARACTERS)[number];

export type QuickReserveRange = "1y" | "2y";
export type LearningSettingsTab = "preferences" | "reserve";

export interface LearningPreferences {
  ieltsExamDate: string | null;
  planningMode: PlanningMode;
  interestTopics: InterestTopic[];
  assistantFrequency: AssistantFrequency;
  assistantCharacter: AssistantCharacter;
  reservedPaperIds: string[];
  updatedAt: string;
}

export type LearningPreferencesPatch = Partial<Omit<LearningPreferences, "updatedAt">>;

export interface ReservedPaperSyncMeta {
  reserved: boolean;
  updatedAt: string;
}

export interface PaperSetDescriptor {
  id: string;
  bookId: string;
  test: number;
  exam: ExamId;
  year?: number;
  month?: number;
}

export interface PaperSetBookRow {
  bookId: string;
  title: string;
  exam: ExamId;
  bookNumber?: number;
  year?: number;
  month?: number;
  sets: PaperSetDescriptor[];
}
