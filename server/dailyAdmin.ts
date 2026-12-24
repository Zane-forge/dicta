import { existsSync, readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { HttpError } from "./errors.ts";
import {
  getDailyMaterialDetail,
  type DailyExamId,
  type DailyMaterialDetailResponse,
  type DailyTopicId,
} from "./daily.ts";

const EXAMS: readonly DailyExamId[] = ["cet4", "cet6", "ielts"];
const TOPICS: readonly DailyTopicId[] = ["campus", "tech", "culture", "nature"];
const EXPECTED_TOTAL_SLOTS = EXAMS.length * TOPICS.length;
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

export type DailyApprovalSource = "human" | "deepseek";

export interface DailyApprovalMeta {
  approvedAt: string;
  approvedBy: DailyApprovalSource;
  operator?: string;
}

export interface DailyAiReviewItemResult {
  exam: DailyExamId;
  topic: DailyTopicId;
  title: string;
  verdict: "pass" | "warn" | "fail";
  issues: string[];
  note: string;
}

export interface DailyAiReviewReport {
  day: string;
  reviewedAt: string;
  model: string;
  overallVerdict: "pass" | "fail";
  autoApproved: boolean;
  repairAttempted?: boolean;
  repairedSlots?: string[];
  summary: string;
  items: DailyAiReviewItemResult[];
}

export interface DailyFeishuNotifyState {
  day: string;
  notifiedAt: string;
  messageId?: string;
  aiReviewNotifiedAt?: string;
}

export interface AdminDailyEditionSummary {
  day: string;
  completedSlots: number;
  expectedSlots: number;
  approved: boolean;
  approval: DailyApprovalMeta | null;
  aiReview: {
    reviewedAt: string;
    overallVerdict: "pass" | "fail";
    autoApproved: boolean;
    failCount: number;
    warnCount: number;
    summary: string;
  } | null;
  notifiedAt: string | null;
}

export interface AdminDailyEditionDetail {
  day: string;
  completedSlots: number;
  expectedSlots: number;
  approved: boolean;
  approval: DailyApprovalMeta | null;
  aiReview: DailyAiReviewReport | null;
  notifiedAt: string | null;
  items: DailyMaterialDetailResponse[];
}

function assertDay(raw: string): string {
  if (!DAY_RE.test(raw)) {
    throw new HttpError(400, "INVALID_DAY", "无效日期格式，需为 YYYY-MM-DD");
  }
  return raw;
}

function readJsonSafe(filePath: string): unknown {
  if (!existsSync(filePath)) return null;
  try {
    return JSON.parse(readFileSync(filePath, "utf8"));
  } catch {
    return null;
  }
}

function writeJsonAtomic(filePath: string, value: unknown): void {
  const tmpPath = `${filePath}.tmp`;
  writeFileSync(tmpPath, JSON.stringify(value, null, 2), "utf8");
  renameSync(tmpPath, filePath);
}

function listDayDirs(dailyDir: string): string[] {
  if (!existsSync(dailyDir)) return [];
  try {
    return readdirSync(dailyDir, { withFileTypes: true })
      .filter((d) => d.isDirectory() && DAY_RE.test(d.name))
      .map((d) => d.name)
      .sort((a, b) => b.localeCompare(a));
  } catch {
    return [];
  }
}

export function readDailyApprovalMeta(dayDir: string): DailyApprovalMeta | null {
  const manifest = readJsonSafe(join(dayDir, "approved.json")) as Record<string, unknown> | null;
  if (!manifest || !Array.isArray(manifest.items) || manifest.items.length === 0) return null;
  const approvedBy = manifest.approvedBy === "deepseek" ? "deepseek" : "human";
  const approvedAt = typeof manifest.approvedAt === "string" ? manifest.approvedAt : "";
  const operator = typeof manifest.operator === "string" ? manifest.operator : undefined;
  return { approvedAt, approvedBy, ...(operator ? { operator } : {}) };
}

export function readDailyAiReview(dayDir: string): DailyAiReviewReport | null {
  const raw = readJsonSafe(join(dayDir, "ai-review.json")) as Record<string, unknown> | null;
  if (!raw || typeof raw !== "object" || !Array.isArray(raw.items)) return null;
  const items: DailyAiReviewItemResult[] = raw.items
    .map((entry) => {
      if (!entry || typeof entry !== "object") return null;
      const rec = entry as Record<string, unknown>;
      const exam = rec.exam as DailyExamId;
      const topic = rec.topic as DailyTopicId;
      if (!EXAMS.includes(exam) || !TOPICS.includes(topic)) return null;
      const verdict = rec.verdict === "fail" ? "fail" : rec.verdict === "warn" ? "warn" : "pass";
      return {
        exam,
        topic,
        title: typeof rec.title === "string" ? rec.title : "",
        verdict,
        issues: Array.isArray(rec.issues) ? rec.issues.map((s) => String(s)) : [],
        note: typeof rec.note === "string" ? rec.note : "",
      };
    })
    .filter((item): item is DailyAiReviewItemResult => item !== null);
  return {
    day: typeof raw.day === "string" ? raw.day : "",
    reviewedAt: typeof raw.reviewedAt === "string" ? raw.reviewedAt : "",
    model: typeof raw.model === "string" ? raw.model : "deepseek-flash",
    overallVerdict: raw.overallVerdict === "fail" ? "fail" : "pass",
    autoApproved: Boolean(raw.autoApproved),
    repairAttempted: Boolean(raw.repairAttempted),
    repairedSlots: Array.isArray(raw.repairedSlots) ? raw.repairedSlots.map((s) => String(s)) : [],
    summary: typeof raw.summary === "string" ? raw.summary : "",
    items,
  };
}

export function readDailyFeishuNotifyState(dayDir: string): DailyFeishuNotifyState | null {
  const raw = readJsonSafe(join(dayDir, "feishu-notified.json")) as Record<string, unknown> | null;
  if (!raw || typeof raw !== "object" || typeof raw.notifiedAt !== "string") return null;
  return {
    day: typeof raw.day === "string" ? raw.day : "",
    notifiedAt: raw.notifiedAt,
    messageId: typeof raw.messageId === "string" ? raw.messageId : undefined,
    aiReviewNotifiedAt: typeof raw.aiReviewNotifiedAt === "string" ? raw.aiReviewNotifiedAt : undefined,
  };
}

export function writeDailyFeishuNotifyState(dayDir: string, state: DailyFeishuNotifyState): void {
  writeJsonAtomic(join(dayDir, "feishu-notified.json"), state);
}

function countCompletedSlots(dayDir: string): number {
  let completed = 0;
  for (const exam of EXAMS) {
    for (const topic of TOPICS) {
      const slotDir = join(dayDir, `${exam}-${topic}`);
      if (
        existsSync(join(slotDir, "material.json")) &&
        existsSync(join(slotDir, "section.json")) &&
        existsSync(join(slotDir, "questions.json")) &&
        existsSync(join(slotDir, "audio.mp3"))
      ) {
        completed += 1;
      }
    }
  }
  return completed;
}

export function listAdminDailyEditions(dailyDir: string, limit = 14): { editions: AdminDailyEditionSummary[] } {
  const safeLimit = Number.isFinite(limit) ? Math.max(1, Math.min(60, Math.floor(limit))) : 14;
  const days = listDayDirs(dailyDir).slice(0, safeLimit);
  const editions: AdminDailyEditionSummary[] = days.map((day) => {
    const dayDir = join(dailyDir, day);
    const completedSlots = countCompletedSlots(dayDir);
    const approval = readDailyApprovalMeta(dayDir);
    const aiReview = readDailyAiReview(dayDir);
    const notifyState = readDailyFeishuNotifyState(dayDir);
    return {
      day,
      completedSlots,
      expectedSlots: EXPECTED_TOTAL_SLOTS,
      approved: approval !== null,
      approval,
      aiReview: aiReview
        ? {
            reviewedAt: aiReview.reviewedAt,
            overallVerdict: aiReview.overallVerdict,
            autoApproved: aiReview.autoApproved,
            failCount: aiReview.items.filter((i) => i.verdict === "fail").length,
            warnCount: aiReview.items.filter((i) => i.verdict === "warn").length,
            summary: aiReview.summary,
          }
        : null,
      notifiedAt: notifyState?.notifiedAt ?? null,
    };
  });
  return { editions };
}

export function getAdminDailyEditionDetail(dailyDir: string, rawDay: string): AdminDailyEditionDetail {
  const day = assertDay(rawDay);
  const dayDir = join(dailyDir, day);
  if (!existsSync(dayDir)) {
    throw new HttpError(404, "DAILY_EDITION_NOT_FOUND", `${day} 暂无每日精选数据`);
  }
  const items: DailyMaterialDetailResponse[] = [];
  for (const exam of EXAMS) {
    for (const topic of TOPICS) {
      try {
        items.push(getDailyMaterialDetail(dailyDir, day, exam, topic));
      } catch {
        // 跳过尚未生成完整的槽位
      }
    }
  }
  const approval = readDailyApprovalMeta(dayDir);
  const aiReview = readDailyAiReview(dayDir);
  const notifyState = readDailyFeishuNotifyState(dayDir);
  return {
    day,
    completedSlots: items.length,
    expectedSlots: EXPECTED_TOTAL_SLOTS,
    approved: approval !== null,
    approval,
    aiReview,
    notifiedAt: notifyState?.notifiedAt ?? null,
    items,
  };
}

export function approveDailyEdition(
  dailyDir: string,
  rawDay: string,
  options: { approvedBy: DailyApprovalSource; operator?: string; now?: number } = { approvedBy: "human" },
): {
  day: string;
  approved: true;
  alreadyApproved: boolean;
  approvedCount: number;
  approval: DailyApprovalMeta;
} {
  const day = assertDay(rawDay);
  const dayDir = join(dailyDir, day);
  if (!existsSync(dayDir)) {
    throw new HttpError(404, "DAILY_EDITION_NOT_FOUND", `${day} 暂无每日精选数据`);
  }

  const existing = readDailyApprovalMeta(dayDir);
  if (existing) {
    return {
      day,
      approved: true,
      alreadyApproved: true,
      approvedCount: countCompletedSlots(dayDir),
      approval: existing,
    };
  }

  const manifestItems: Record<string, unknown>[] = [];
  const missingSlots: string[] = [];

  for (const exam of EXAMS) {
    for (const topic of TOPICS) {
      const key = `${exam}-${topic}`;
      const slotDir = join(dayDir, key);
      const metaPath = join(slotDir, "material.json");
      if (
        !existsSync(metaPath) ||
        !existsSync(join(slotDir, "section.json")) ||
        !existsSync(join(slotDir, "questions.json")) ||
        !existsSync(join(slotDir, "audio.mp3"))
      ) {
        missingSlots.push(key);
        continue;
      }
      // 校验详情完整可读
      getDailyMaterialDetail(dailyDir, day, exam, topic);
      const rawMeta = readJsonSafe(metaPath) as Record<string, unknown> | null;
      if (!rawMeta) {
        missingSlots.push(key);
        continue;
      }
      const updatedMeta = { ...rawMeta, status: "approved" };
      writeJsonAtomic(metaPath, updatedMeta);
      manifestItems.push(updatedMeta);
    }
  }

  if (missingSlots.length > 0 || manifestItems.length < EXPECTED_TOTAL_SLOTS) {
    throw new HttpError(
      409,
      "DAILY_EDITION_INCOMPLETE",
      `${day} 尚未生成完整的 12 篇素材（缺失 ${missingSlots.length} 篇：${missingSlots.slice(0, 4).join(", ")}）`,
    );
  }

  const approval: DailyApprovalMeta = {
    approvedAt: new Date(options.now ?? Date.now()).toISOString(),
    approvedBy: options.approvedBy,
    ...(options.operator ? { operator: options.operator } : {}),
  };

  writeJsonAtomic(join(dayDir, "approved.json"), {
    day,
    ...approval,
    items: manifestItems,
  });

  return {
    day,
    approved: true,
    alreadyApproved: false,
    approvedCount: manifestItems.length,
    approval,
  };
}
