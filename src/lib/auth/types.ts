import type {
  NextMilestoneInfo,
  PointAwardItem,
  PointPolicy,
  PointReason,
} from "../points/rules";
import type { LearningSnapshot } from "../sync/snapshot";

export interface UserProfile {
  id: string;
  maskedPhone: string;
  nickname: string;
  avatarId: string;
  termsVersion: string;
  privacyVersion: string;
  pointsBalance: number;
  agreedAt: string;
  createdAt: string;
}

export interface AuthSessionMeta {
  id: string;
  createdAt: string;
  expiresAt: string;
}

export interface AuthMeResponse {
  authenticated: boolean;
  user: UserProfile | null;
  session?: AuthSessionMeta;
}

export interface SendSmsResponse {
  ok: true;
  challengeId: string;
  cooldownSeconds: number;
  expiresInSeconds: number;
}

export interface VerifySmsResponse {
  user: UserProfile;
  isNewUser: boolean;
  registrationPointsGranted?: number;
}

export interface DailyCheckInResponse {
  day: string;
  checked: boolean;
  recentDays?: readonly string[];
  created: boolean;
  totalDays: number;
  currentStreak: number;
  longestStreak: number;
  pointsBalance: number;
  awardedPoints: number;
  awards: readonly PointAwardItem[];
  nextMilestone: NextMilestoneInfo | null;
  refreshAfterMs: number;
}

export interface PointLedgerItem {
  id: number;
  reason: PointReason;
  milestoneId: string | null;
  label: string;
  delta: number;
  balanceAfter: number;
  dayKey: string | null;
  streakDay: number | null;
  isBackfill: boolean;
  createdAt: string;
}

export interface PointsOverviewResponse {
  balance: number;
  totalEarned: number;
  totalDays: number;
  currentStreak: number;
  longestStreak: number;
  nextMilestone: NextMilestoneInfo | null;
  policy: PointPolicy;
  entries: readonly PointLedgerItem[];
  nextCursor: number | null;
}

export interface SnapshotResponse {
  userId?: string;
  revision: number;
  snapshot: LearningSnapshot;
  updatedAt: string | null;
}

export type FeedbackCategory = "feature" | "content" | "experience";

export interface SubmitFeedbackPayload {
  category: FeedbackCategory;
  content: string;
  imageDataUrl?: string;
  pagePath?: string;
  exam?: string;
  visualMode?: string;
  appearance?: string;
}

export interface SubmitFeedbackResponse {
  id: string;
  status: "pending";
  hasImage: boolean;
  rewardEligible: boolean;
  rewardPoints: number;
  createdAt: string;
}

export interface ApiErrorPayload {
  code: string;
  message: string;
  retryAfterSeconds?: number;
  remainingAttempts?: number;
}

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly retryAfterSeconds?: number;
  readonly remainingAttempts?: number;
  readonly conflictData?: { revision: number; snapshot: LearningSnapshot };

  constructor(
    status: number,
    payload: ApiErrorPayload,
    conflictData?: { revision: number; snapshot: LearningSnapshot },
  ) {
    super(payload.message);
    this.name = "ApiError";
    this.status = status;
    this.code = payload.code;
    this.retryAfterSeconds = payload.retryAfterSeconds;
    this.remainingAttempts = payload.remainingAttempts;
    this.conflictData = conflictData;
  }
}
