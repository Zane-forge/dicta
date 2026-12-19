import { isCetMaterialType, isExamId, type CetMaterialType, type ExamId } from "../exam";

/** 真题选题契约。目录、学习状态和点击动作彼此独立，页面只依赖这一组类型。 */

export const QUESTION_KINDS = ["completion", "choice", "matching", "map"] as const;

export type QuestionKind = (typeof QUESTION_KINDS)[number];

export type PaperAvailability = "available" | "comingSoon";

/** 选题视图允许出现的字段。不含篇名、话题、题干、答案或原文。 */
export interface QuestionGroup {
  id: string;
  bookId: string;
  bookNumber: number;
  exam?: ExamId;
  year?: number;
  month?: number;
  variant?: number;
  materialType?: CetMaterialType;
  test: number;
  part: number;
  kinds: readonly QuestionKind[];
  firstQuestion: number;
  lastQuestion: number;
  availability: PaperAvailability;
}

export interface DraftSummary {
  groupId: string;
  filled: number;
  total: number;
  updatedAt: string;
}

export interface AttemptSummary {
  id: string;
  groupId: string;
  correct: number;
  total: number;
  submittedAt: string;
}

export interface PaperActivity {
  drafts: readonly DraftSummary[];
  attempts: readonly AttemptSummary[];
}

export interface PaperDataSource {
  listGroups(): Promise<readonly QuestionGroup[]>;
  loadActivity(): Promise<PaperActivity>;
}

export type PaperAction =
  | { kind: "start"; groupId: string }
  | { kind: "continue"; groupId: string }
  | { kind: "review"; groupId: string; attemptId: string };

export type PaperBrowseMode = "type" | "book";

export interface PaperTypeFilter {
  kind: QuestionKind;
  part: number | "all";
}

export interface PaperBookFilter {
  bookId: string | null;
  test: number | null;
  page: number;
}

export interface PaperBrowsePreference {
  mode: PaperBrowseMode;
  type: PaperTypeFilter;
  book: PaperBookFilter;
}

export function isQuestionKind(value: unknown): value is QuestionKind {
  return typeof value === "string" && (QUESTION_KINDS as readonly string[]).includes(value);
}

const ISO_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isWhole(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value);
}

export function isQuestionGroup(value: unknown): value is QuestionGroup {
  if (!isRecord(value)) return false;
  if (typeof value.id !== "string" || value.id.length === 0) return false;
  if (typeof value.bookId !== "string" || value.bookId.length === 0) return false;
  if (!isWhole(value.bookNumber) || value.bookNumber < 1) return false;
  if (value.exam !== undefined && !isExamId(value.exam)) return false;
  if (value.year !== undefined && (!isWhole(value.year) || value.year < 1990)) return false;
  if (value.month !== undefined && (!isWhole(value.month) || value.month < 1 || value.month > 12)) return false;
  if (value.variant !== undefined && (!isWhole(value.variant) || value.variant < 1)) return false;
  if (value.materialType !== undefined && !isCetMaterialType(value.materialType)) return false;
  if (!isWhole(value.test) || value.test < 1) return false;
  if (!isWhole(value.part) || value.part < 1) return false;
  if (!isWhole(value.firstQuestion) || value.firstQuestion < 1) return false;
  if (!isWhole(value.lastQuestion) || value.lastQuestion < value.firstQuestion) return false;
  if (value.availability !== "available" && value.availability !== "comingSoon") return false;
  if (!Array.isArray(value.kinds) || value.kinds.length === 0) return false;
  return value.kinds.every((kind) => isQuestionKind(kind));
}

export function isIsoTime(value: unknown): value is string {
  return typeof value === "string" && ISO_TIME.test(value);
}

export function isDraftSummary(value: unknown): value is DraftSummary {
  if (!isRecord(value)) return false;
  if (typeof value.groupId !== "string" || value.groupId.length === 0) return false;
  if (!isWhole(value.filled) || value.filled < 0) return false;
  if (!isWhole(value.total) || value.total < 0) return false;
  return isIsoTime(value.updatedAt);
}

export function isAttemptSummary(value: unknown): value is AttemptSummary {
  if (!isRecord(value)) return false;
  if (typeof value.id !== "string" || value.id.length === 0) return false;
  if (typeof value.groupId !== "string" || value.groupId.length === 0) return false;
  if (!isWhole(value.correct) || value.correct < 0) return false;
  if (!isWhole(value.total) || value.total < 0) return false;
  return isIsoTime(value.submittedAt);
}

export function isPaperActivity(value: unknown): value is PaperActivity {
  if (!isRecord(value)) return false;
  if (!Array.isArray(value.drafts) || !Array.isArray(value.attempts)) return false;
  return value.drafts.every((item) => isDraftSummary(item)) && value.attempts.every((item) => isAttemptSummary(item));
}
