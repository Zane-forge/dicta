import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { HttpError } from "./errors.ts";

export type DailyExamId = "cet4" | "cet6" | "ielts";
export type DailyTopicId = "campus" | "tech" | "culture" | "nature";

const VALID_EXAMS = new Set<DailyExamId>(["cet4", "cet6", "ielts"]);
const VALID_TOPICS: readonly DailyTopicId[] = ["campus", "tech", "culture", "nature"];
const VALID_TOPIC_SET = new Set<DailyTopicId>(VALID_TOPICS);
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

export interface DailyTopicSummary {
  day: string;
  exam: DailyExamId;
  topic: DailyTopicId;
  title: string;
  summary: string;
  difficulty: string;
  durationSec: number;
  status: string;
}

export interface DailyTodayResponse {
  day: string | null;
  exam: DailyExamId;
  approved: boolean;
  items: DailyTopicSummary[];
}

export interface DailySentence {
  index: number;
  text: string;
  start: number;
  end: number;
}

export interface DailyQuestion {
  stem: string;
  options: string[];
  answer: number;
  evidenceIndex: number;
  phrase: string;
  explanation: string;
}

export interface DailyMaterialDetailResponse extends DailyTopicSummary {
  audioUrl: string;
  sentences: DailySentence[];
  questions: DailyQuestion[];
}

export interface DailyAudioSlice {
  status: 200 | 206;
  bytes: Buffer;
  totalSize: number;
  start: number;
  end: number;
}

function assertExam(raw: string | null): DailyExamId {
  const val = (raw ?? "").trim().toLowerCase() as DailyExamId;
  if (!VALID_EXAMS.has(val)) {
    throw new HttpError(400, "INVALID_EXAM", "无效考种");
  }
  return val;
}

function assertDay(raw: string): string {
  if (!DAY_RE.test(raw)) {
    throw new HttpError(400, "INVALID_DAY", "无效日期");
  }
  return raw;
}

function assertTopic(raw: string): DailyTopicId {
  const val = raw.trim().toLowerCase() as DailyTopicId;
  if (!VALID_TOPIC_SET.has(val)) {
    throw new HttpError(400, "INVALID_TOPIC", "无效话题");
  }
  return val;
}

function readJsonSafe(filePath: string): unknown {
  try {
    return JSON.parse(readFileSync(filePath, "utf8"));
  } catch {
    return null;
  }
}

function toSummary(raw: unknown, fallbackDay: string, fallbackExam: DailyExamId, fallbackTopic: DailyTopicId): DailyTopicSummary | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  const title = typeof obj.title === "string" ? obj.title.trim() : "";
  if (!title) return null;
  const summary = typeof obj.summary === "string" ? obj.summary.trim() : "";
  const difficulty = typeof obj.difficulty === "string" ? obj.difficulty : "";
  const durationSec = typeof obj.durationSec === "number" && Number.isFinite(obj.durationSec) ? obj.durationSec : 150;
  const status = typeof obj.status === "string" ? obj.status : "draft";
  return {
    day: typeof obj.day === "string" && DAY_RE.test(obj.day) ? obj.day : fallbackDay,
    exam: VALID_EXAMS.has(obj.exam as DailyExamId) ? (obj.exam as DailyExamId) : fallbackExam,
    topic: VALID_TOPIC_SET.has(obj.topic as DailyTopicId) ? (obj.topic as DailyTopicId) : fallbackTopic,
    title,
    summary,
    difficulty,
    durationSec,
    status,
  };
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

function loadDayItemsForExam(dailyDir: string, day: string, exam: DailyExamId, approvedOnly: boolean): DailyTopicSummary[] {
  const dayDir = join(dailyDir, day);
  if (approvedOnly) {
    const manifestPath = join(dayDir, "approved.json");
    if (!existsSync(manifestPath)) return [];
    const manifest = readJsonSafe(manifestPath) as { items?: unknown } | null;
    if (!manifest || !Array.isArray(manifest.items)) return [];
    const byTopic = new Map<DailyTopicId, DailyTopicSummary>();
    for (const raw of manifest.items) {
      if (!raw || typeof raw !== "object" || Array.isArray(raw)) continue;
      const rec = raw as Record<string, unknown>;
      if (rec.exam !== exam || !VALID_TOPIC_SET.has(rec.topic as DailyTopicId)) continue;
      const parsed = toSummary(rec, day, exam, rec.topic as DailyTopicId);
      if (parsed) byTopic.set(parsed.topic, parsed);
    }
    return VALID_TOPICS.map((t) => byTopic.get(t)).filter((x): x is DailyTopicSummary => Boolean(x));
  }

  const items: DailyTopicSummary[] = [];
  for (const topic of VALID_TOPICS) {
    const slotDir = join(dayDir, `${exam}-${topic}`);
    const metaPath = join(slotDir, "material.json");
    if (!existsSync(metaPath) || !existsSync(join(slotDir, "audio.mp3"))) continue;
    const parsed = toSummary(readJsonSafe(metaPath), day, exam, topic);
    if (parsed) items.push(parsed);
  }
  return items;
}

export function getTodayDailyList(dailyDir: string, rawExam: string | null, today: string): DailyTodayResponse {
  const exam = assertExam(rawExam);
  const days = listDayDirs(dailyDir);

  // Priority 1: latest approved day <= today (Beijing time).
  for (const day of days) {
    if (day > today) continue;
    const approvedItems = loadDayItemsForExam(dailyDir, day, exam, true);
    if (approvedItems.length > 0) {
      return { day, exam, approved: true, items: approvedItems };
    }
  }

  // Priority 2 (beta fallback): latest generated day that has complete slots for this exam.
  for (const day of days) {
    const draftItems = loadDayItemsForExam(dailyDir, day, exam, false);
    if (draftItems.length > 0) {
      return { day, exam, approved: false, items: draftItems };
    }
  }

  return { day: null, exam, approved: false, items: [] };
}

export function getDailyMaterialDetail(
  dailyDir: string,
  rawDay: string,
  rawExam: string,
  rawTopic: string,
): DailyMaterialDetailResponse {
  const day = assertDay(rawDay);
  const exam = assertExam(rawExam);
  const topic = assertTopic(rawTopic);
  const slotDir = join(dailyDir, day, `${exam}-${topic}`);
  const metaPath = join(slotDir, "material.json");
  const sectionPath = join(slotDir, "section.json");
  const questionsPath = join(slotDir, "questions.json");
  const audioPath = join(slotDir, "audio.mp3");

  if (!existsSync(metaPath) || !existsSync(sectionPath) || !existsSync(questionsPath) || !existsSync(audioPath)) {
    throw new HttpError(404, "DAILY_NOT_FOUND", "该篇每日精选不存在或尚未生成");
  }

  const meta = toSummary(readJsonSafe(metaPath), day, exam, topic);
  const section = readJsonSafe(sectionPath) as { sentences?: unknown } | null;
  const rawQuestions = readJsonSafe(questionsPath);

  if (!meta || !section || !Array.isArray(section.sentences) || !Array.isArray(rawQuestions)) {
    throw new HttpError(500, "DAILY_CORRUPT", "每日精选数据格式异常");
  }

  const sentences: DailySentence[] = section.sentences
    .map((s, idx) => {
      if (!s || typeof s !== "object") return null;
      const rec = s as Record<string, unknown>;
      return {
        index: typeof rec.index === "number" ? rec.index : idx,
        text: typeof rec.text === "string" ? rec.text : "",
        start: typeof rec.start === "number" ? rec.start : 0,
        end: typeof rec.end === "number" ? rec.end : 0,
      };
    })
    .filter((s): s is DailySentence => s !== null && s.text.length > 0);

  const questions: DailyQuestion[] = rawQuestions
    .map((q) => {
      if (!q || typeof q !== "object") return null;
      const rec = q as Record<string, unknown>;
      if (
        typeof rec.stem !== "string" ||
        !Array.isArray(rec.options) ||
        rec.options.length < 3 ||
        rec.options.length > 4 ||
        typeof rec.answer !== "number" ||
        rec.answer < 0 ||
        rec.answer >= rec.options.length ||
        typeof rec.evidenceIndex !== "number"
      ) {
        return null;
      }
      return {
        stem: rec.stem,
        options: rec.options.map((o) => String(o)),
        answer: rec.answer,
        evidenceIndex: rec.evidenceIndex,
        phrase: typeof rec.phrase === "string" ? rec.phrase : "",
        explanation: typeof rec.explanation === "string" ? rec.explanation : "",
      };
    })
    .filter((q): q is DailyQuestion => q !== null);

  if (sentences.length === 0 || questions.length === 0) {
    throw new HttpError(500, "DAILY_CORRUPT", "每日精选题目或原文缺失");
  }

  return {
    ...meta,
    audioUrl: `/api/daily/${day}/${exam}/${topic}/audio`,
    sentences,
    questions,
  };
}

export function readDailyAudio(
  dailyDir: string,
  rawDay: string,
  rawExam: string,
  rawTopic: string,
  rangeHeader?: string,
): DailyAudioSlice {
  const day = assertDay(rawDay);
  const exam = assertExam(rawExam);
  const topic = assertTopic(rawTopic);
  const audioPath = join(dailyDir, day, `${exam}-${topic}`, "audio.mp3");
  if (!existsSync(audioPath)) {
    throw new HttpError(404, "AUDIO_NOT_FOUND", "音频不存在");
  }
  const totalSize = statSync(audioPath).size;
  const full = readFileSync(audioPath);

  if (rangeHeader) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(rangeHeader.trim());
    if (match) {
      const start = match[1] ? Number(match[1]) : 0;
      const end = match[2] ? Math.min(totalSize - 1, Number(match[2])) : totalSize - 1;
      if (Number.isInteger(start) && Number.isInteger(end) && start >= 0 && start <= end && end < totalSize) {
        return {
          status: 206,
          bytes: full.subarray(start, end + 1),
          totalSize,
          start,
          end,
        };
      }
    }
  }

  return {
    status: 200,
    bytes: full,
    totalSize,
    start: 0,
    end: Math.max(0, totalSize - 1),
  };
}
