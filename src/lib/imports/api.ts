import { requestJson } from "../auth/api";
import type { DailyQuestion, DailySentence } from "../daily/api";
import type { ExamId } from "../exam";
import type { PaperChoiceQuestion, PaperGroupDetail } from "../papers/content";

export type ImportJobStatus =
  | "queued"
  | "generating_audio"
  | "generating_questions"
  | "completed"
  | "failed";

export interface ImportJob {
  id: string;
  exam: ExamId;
  sourceType: "text" | "image";
  wordCount: number;
  status: ImportJobStatus;
  materialId: string | null;
  errorCode: string | null;
  errorMessage: string | null;
  createdAt: number;
  updatedAt: number;
}

export interface ImportQuotaResponse {
  day: string;
  freeLimit: number;
  usedToday: number;
  remaining: number;
  activeJob: ImportJob | null;
}

export interface ImportOcrResponse {
  text: string;
  wordCount: number;
  pageTexts: string[];
  model: string;
}

export interface ImportedMaterialSummary {
  id: string;
  exam: ExamId;
  sourceType: "text" | "image";
  title: string;
  summary: string;
  wordCount: number;
  durationSec: number;
  questionCount: number;
  createdAt: number;
}

export interface ImportedMaterialDetail {
  id: string;
  exam: ExamId;
  sourceType: "text" | "image";
  title: string;
  summary: string;
  difficulty: string;
  wordCount: number;
  durationSec: number;
  questionCount: number;
  audioUrl: string;
  sentences: DailySentence[];
  questions: DailyQuestion[];
  createdAt: number;
}

const OPTION_KEYS = ["A", "B", "C", "D"] as const;

export function importedGroupId(materialId: string): string {
  return `imported-${materialId}`;
}

export function importExamLabel(exam: ExamId): string {
  if (exam === "cet4") return "四级";
  if (exam === "cet6") return "六级";
  return "雅思";
}

export function fetchImportQuota(expectedUserId?: string, signal?: AbortSignal): Promise<ImportQuotaResponse> {
  return requestJson<ImportQuotaResponse>("/api/imports/quota", {
    method: "GET",
    expectedUserId,
    signal,
  });
}

export function recognizeImportImages(
  images: readonly { data: string; mimeType: string }[],
  expectedUserId?: string,
  signal?: AbortSignal,
): Promise<ImportOcrResponse> {
  return requestJson<ImportOcrResponse>("/api/imports/ocr", {
    method: "POST",
    body: { images },
    expectedUserId,
    signal,
  });
}

export function createImportJob(
  payload: {
    exam: ExamId;
    sourceType: "text" | "image";
    text: string;
    requestId: string;
  },
  expectedUserId?: string,
  signal?: AbortSignal,
): Promise<{ job: ImportJob; quota: ImportQuotaResponse }> {
  return requestJson<{ job: ImportJob; quota: ImportQuotaResponse }>("/api/imports/jobs", {
    method: "POST",
    body: payload,
    expectedUserId,
    signal,
  });
}

export function fetchImportJob(
  jobId: string,
  expectedUserId?: string,
  signal?: AbortSignal,
): Promise<{ job: ImportJob }> {
  return requestJson<{ job: ImportJob }>(`/api/imports/jobs/${encodeURIComponent(jobId)}`, {
    method: "GET",
    expectedUserId,
    signal,
  });
}

export function fetchImportedMaterials(
  expectedUserId?: string,
  signal?: AbortSignal,
): Promise<{ items: ImportedMaterialSummary[] }> {
  return requestJson<{ items: ImportedMaterialSummary[] }>("/api/imports", {
    method: "GET",
    expectedUserId,
    signal,
  });
}

export function fetchImportedMaterialDetail(
  materialId: string,
  expectedUserId?: string,
  signal?: AbortSignal,
): Promise<ImportedMaterialDetail> {
  return requestJson<ImportedMaterialDetail>(`/api/imports/${encodeURIComponent(materialId)}`, {
    method: "GET",
    expectedUserId,
    signal,
  });
}

export function importedDetailToPaperGroup(detail: ImportedMaterialDetail): PaperGroupDetail {
  const questions: PaperChoiceQuestion[] = detail.questions.map((q, idx) => {
    const number = idx + 1;
    const evidence = detail.sentences[q.evidenceIndex] ?? detail.sentences[0];
    const answerKey = OPTION_KEYS[q.answer] ?? "A";
    const options = q.options.map((text, optIdx) => ({
      key: OPTION_KEYS[optIdx] ?? String.fromCharCode(65 + optIdx),
      text,
    }));
    const distractors = q.options.filter((_, optIdx) => optIdx !== q.answer);
    return {
      numbers: [number],
      selectCount: 1,
      prompt: q.stem,
      options,
      answers: [answerKey],
      clipStart: evidence?.start ?? 0,
      clipEnd: evidence?.end ?? detail.durationSec,
      transcript: evidence?.text ?? "",
      trapDetail: q.explanation || null,
      distractors,
    };
  });

  return {
    id: importedGroupId(detail.id),
    bookId: `imported-${detail.exam}`,
    bookNumber: 1,
    exam: detail.exam,
    test: 1,
    part: 1,
    firstQuestion: 1,
    lastQuestion: Math.max(1, questions.length),
    audio: detail.audioUrl,
    durationSec: detail.durationSec,
    audioStartSec: 0,
    blocks: [
      {
        kind: "choice",
        firstQuestion: 1,
        lastQuestion: Math.max(1, questions.length),
        instruction: detail.title,
        promptDisplay: detail.exam === "ielts" ? "visible" : "spoken",
        passageAudio: { start: 0, end: detail.durationSec },
        questions,
      },
    ],
  };
}
