import { DIALOGUE_PRACTICE_STORAGE_KEY } from "../../config";
import type { ExamId } from "../exam";
import type { ErrorType } from "../judge";
import { emptySectionProgress, type KeyValueStorage, type SectionProgress } from "../storage";
import { getLearningStorage } from "../sync/scopedStorage";
import { listeningKindsForExam, type ListeningKind } from "./kinds";
import type { RevealedBlank, RevealedSentence } from "./sentence";

type DialoguePracticeMode = "normal" | "retry";

export interface DialoguePartRecord {
  screen: "practice" | "result";
  mode: DialoguePracticeMode;
  progress: SectionProgress;
  revealed: RevealedSentence[];
}

interface DialoguePracticeStore {
  version: 1;
  activeJobByExam: Partial<Record<ExamId, string>>;
  activeJobByKey?: Record<string, string>;
  lastKindByExam?: Partial<Record<ExamId, ListeningKind>>;
  parts: Record<string, DialoguePartRecord>;
}

const ERRORS = new Set<ErrorType>(["empty", "plural", "spelling", "wordCount", "misheard"]);
const KINDS = new Set<ListeningKind>(["news", "dialogue", "passage", "lecture"]);

function emptyStore(): DialoguePracticeStore {
  return { version: 1, activeJobByExam: {}, activeJobByKey: {}, lastKindByExam: {}, parts: {} };
}

function activeKey(exam: ExamId, kind: ListeningKind): string {
  return `${exam}:${kind}`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function dialoguePartKey(jobId: string, partNo: number): string {
  return `${jobId}:${partNo}`;
}

function sanitizeProgress(value: unknown): SectionProgress {
  const empty = emptySectionProgress();
  if (!isRecord(value)) return empty;
  const inputs: Record<string, string> = {};
  if (isRecord(value.inputs)) {
    for (const [key, item] of Object.entries(value.inputs)) {
      if (typeof item === "string") inputs[key] = item;
    }
  }
  const readAttempts = (raw: unknown): SectionProgress["firstResults"] => {
    if (!isRecord(raw)) return {};
    const attempts: SectionProgress["firstResults"] = {};
    for (const [key, item] of Object.entries(raw)) {
      if (!isRecord(item) || typeof item.input !== "string" || !isRecord(item.result) || typeof item.result.correct !== "boolean") {
        continue;
      }
      const errorType = item.result.errorType;
      if (errorType !== null && !ERRORS.has(errorType as ErrorType)) continue;
      attempts[key] = {
        input: item.input,
        result: { correct: item.result.correct, errorType: errorType === null ? null : (errorType as ErrorType) },
      };
    }
    return attempts;
  };
  return {
    currentIndex: typeof value.currentIndex === "number" && Number.isInteger(value.currentIndex) ? value.currentIndex : 0,
    inputs,
    firstResults: readAttempts(value.firstResults),
    retryResults: readAttempts(value.retryResults),
    revealed: Array.isArray(value.revealed) ? value.revealed.filter((item): item is number => typeof item === "number") : [],
    completedAt: typeof value.completedAt === "string" ? value.completedAt : null,
  };
}

function sanitizeBlank(value: unknown): RevealedBlank | null {
  if (!isRecord(value) || typeof value.id !== "string" || typeof value.answer !== "string") return null;
  if (typeof value.charStart !== "number" || typeof value.charEnd !== "number") return null;
  return {
    id: value.id,
    kind: value.kind === "keypoint" ? "keypoint" : "frequent",
    questionNo: typeof value.questionNo === "number" ? value.questionNo : null,
    charStart: value.charStart,
    charEnd: value.charEnd,
    answer: value.answer,
    accepted: Array.isArray(value.accepted) ? value.accepted.filter((item): item is string => typeof item === "string") : [],
  };
}

function sanitizeRevealed(value: unknown): RevealedSentence | null {
  if (!isRecord(value) || typeof value.index !== "number" || typeof value.text !== "string" || typeof value.audio !== "string") {
    return null;
  }
  if (!Array.isArray(value.blanks)) return null;
  const blanks: RevealedBlank[] = [];
  for (const item of value.blanks) {
    const blank = sanitizeBlank(item);
    if (!blank) return null;
    blanks.push(blank);
  }
  return {
    index: value.index,
    text: value.text,
    audio: value.audio,
    start: typeof value.start === "number" ? value.start : 0,
    end: typeof value.end === "number" ? value.end : 0,
    blanks,
  };
}

function sanitizePart(value: unknown): DialoguePartRecord | null {
  if (!isRecord(value)) return null;
  const revealed = Array.isArray(value.revealed)
    ? value.revealed.map(sanitizeRevealed).filter((item): item is RevealedSentence => item !== null)
    : [];
  return {
    screen: value.screen === "result" ? "result" : "practice",
    mode: value.mode === "retry" ? "retry" : "normal",
    progress: sanitizeProgress(value.progress),
    revealed,
  };
}

function readStore(storage: KeyValueStorage = getLearningStorage()): DialoguePracticeStore {
  try {
    const raw = storage.getItem(DIALOGUE_PRACTICE_STORAGE_KEY);
    if (!raw) return emptyStore();
    const parsed = JSON.parse(raw) as unknown;
    if (!isRecord(parsed) || parsed.version !== 1) return emptyStore();
    const activeJobByExam: DialoguePracticeStore["activeJobByExam"] = {};
    if (isRecord(parsed.activeJobByExam)) {
      for (const exam of ["cet4", "cet6", "ielts"] as const) {
        const jobId = parsed.activeJobByExam[exam];
        if (typeof jobId === "string" && jobId.length > 0) activeJobByExam[exam] = jobId;
      }
    }
    const activeJobByKey: Record<string, string> = {};
    if (isRecord(parsed.activeJobByKey)) {
      for (const [key, jobId] of Object.entries(parsed.activeJobByKey)) {
        if (typeof jobId === "string" && jobId.length > 0) activeJobByKey[key] = jobId;
      }
    }
    const lastKindByExam: Partial<Record<ExamId, ListeningKind>> = {};
    if (isRecord(parsed.lastKindByExam)) {
      for (const exam of ["cet4", "cet6", "ielts"] as const) {
        const kind = parsed.lastKindByExam[exam];
        if (typeof kind === "string" && KINDS.has(kind as ListeningKind) && listeningKindsForExam(exam).includes(kind as ListeningKind)) {
          lastKindByExam[exam] = kind as ListeningKind;
        }
      }
    }
    const parts: DialoguePracticeStore["parts"] = {};
    if (isRecord(parsed.parts)) {
      for (const [key, value] of Object.entries(parsed.parts)) {
        const part = sanitizePart(value);
        if (part) parts[key] = part;
      }
    }
    return { version: 1, activeJobByExam, activeJobByKey, lastKindByExam, parts };
  } catch {
    return emptyStore();
  }
}

function writeStore(store: DialoguePracticeStore, storage: KeyValueStorage = getLearningStorage()): void {
  storage.setItem(DIALOGUE_PRACTICE_STORAGE_KEY, JSON.stringify(store));
}

export function readActiveDialogueJob(
  exam: ExamId,
  storage?: KeyValueStorage,
  kind: ListeningKind = "dialogue",
): string | null {
  const store = readStore(storage);
  const byKey = store.activeJobByKey?.[activeKey(exam, kind)];
  if (byKey) return byKey;
  if (kind === "dialogue") return store.activeJobByExam[exam] ?? null;
  return null;
}

export function writeActiveDialogueJob(
  exam: ExamId,
  jobId: string | null,
  storage?: KeyValueStorage,
  kind: ListeningKind = "dialogue",
): void {
  const store = readStore(storage);
  const byKey = { ...(store.activeJobByKey ?? {}) };
  if (jobId) byKey[activeKey(exam, kind)] = jobId;
  else delete byKey[activeKey(exam, kind)];
  store.activeJobByKey = byKey;
  if (kind === "dialogue") {
    if (jobId) store.activeJobByExam[exam] = jobId;
    else delete store.activeJobByExam[exam];
  }
  writeStore(store, storage);
}

export function readLastListeningKind(exam: ExamId, storage?: KeyValueStorage): ListeningKind {
  const saved = readStore(storage).lastKindByExam?.[exam];
  if (saved && listeningKindsForExam(exam).includes(saved)) return saved;
  return "dialogue";
}

export function writeLastListeningKind(exam: ExamId, kind: ListeningKind, storage?: KeyValueStorage): void {
  if (!listeningKindsForExam(exam).includes(kind)) return;
  const store = readStore(storage);
  store.lastKindByExam = { ...(store.lastKindByExam ?? {}), [exam]: kind };
  writeStore(store, storage);
}

export function readDialoguePart(jobId: string, partNo: number, storage?: KeyValueStorage): DialoguePartRecord {
  return (
    readStore(storage).parts[dialoguePartKey(jobId, partNo)] ?? {
      screen: "practice",
      mode: "normal",
      progress: emptySectionProgress(),
      revealed: [],
    }
  );
}

export function writeDialoguePart(jobId: string, partNo: number, record: DialoguePartRecord, storage?: KeyValueStorage): void {
  const store = readStore(storage);
  store.parts[dialoguePartKey(jobId, partNo)] = record;
  writeStore(store, storage);
}

export function clearDialoguePart(jobId: string, partNo: number, storage?: KeyValueStorage): void {
  const store = readStore(storage);
  delete store.parts[dialoguePartKey(jobId, partNo)];
  writeStore(store, storage);
}
