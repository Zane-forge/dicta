import { isCetMaterialType, isExamId, type CetMaterialType, type ExamId } from "../exam";
import { isQuestionGroup, type QuestionGroup } from "./types";

export interface PaperQuestion {
  number: number;
  before: string;
  after: string;
  answer: string;
  accepted: readonly string[];
  clipStart: number;
  clipEnd: number;
  transcript: string;
  trapDetail: string | null;
  distractors: readonly string[];
}

export interface PaperNoteSection {
  heading: string | null;
  questions: readonly PaperQuestion[];
}

export interface PaperChoiceOption {
  key: string;
  text: string;
}

export interface PaperAudioClip {
  label?: string;
  start: number;
  end: number;
}

export interface PaperAudioWindow {
  start: number;
  end: number;
}

export interface PaperSentenceRef {
  bookId: string;
  sectionId: string;
  sentenceIndex: number;
}

export interface PaperChoiceQuestion {
  numbers: readonly number[];
  selectCount: number;
  prompt: string;
  options: readonly PaperChoiceOption[];
  answers: readonly string[];
  clipStart: number;
  clipEnd: number;
  clips?: readonly PaperAudioClip[];
  transcript: string;
  trapDetail: string | null;
  distractors: readonly string[];
  sentenceRefs?: readonly PaperSentenceRef[];
}

export interface PaperCompletionBlock {
  kind: "completion";
  firstQuestion: number;
  lastQuestion: number;
  instruction: string;
  sections: readonly PaperNoteSection[];
}

export interface PaperChoiceBlock {
  kind: "choice";
  firstQuestion: number;
  lastQuestion: number;
  instruction: string;
  promptDisplay?: "visible" | "spoken";
  passageAudio?: PaperAudioWindow;
  questions: readonly PaperChoiceQuestion[];
}

export interface PaperMatchingQuestion {
  number: number;
  prompt: string;
  answer: string;
  clipStart: number;
  clipEnd: number;
  transcript: string;
  trapDetail: string | null;
  distractors: readonly string[];
}

export interface PaperMatchingBlock {
  kind: "matching";
  firstQuestion: number;
  lastQuestion: number;
  instruction: string;
  leadPrompt?: string | null;
  boxTitle: string | null;
  allowReuse: boolean;
  options: readonly PaperChoiceOption[];
  questions: readonly PaperMatchingQuestion[];
}

export type PaperMapQuestion = PaperMatchingQuestion;

export interface PaperMapBlock {
  kind: "map";
  firstQuestion: number;
  lastQuestion: number;
  instruction: string;
  mapTitle: string | null;
  image: string;
  letterRange: readonly string[];
  questions: readonly PaperMapQuestion[];
}

export type PaperBlock = PaperCompletionBlock | PaperChoiceBlock | PaperMatchingBlock | PaperMapBlock;

export interface PaperGroupDetail {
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
  firstQuestion: number;
  lastQuestion: number;
  audio: string;
  durationSec: number;
  audioStartSec?: number;
  blocks: readonly PaperBlock[];
}

const PAPERS_BASE = "/content/papers";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isWhole(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value);
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === "string");
}

function isReviewFields(value: Record<string, unknown>): boolean {
  if (!isFiniteNumber(value.clipStart) || !isFiniteNumber(value.clipEnd)) return false;
  if (value.clipStart < 0 || value.clipEnd <= value.clipStart) return false;
  if (typeof value.transcript !== "string") return false;
  if (value.trapDetail !== null && typeof value.trapDetail !== "string") return false;
  return isStringArray(value.distractors);
}

export function isPaperQuestion(value: unknown): value is PaperQuestion {
  if (!isRecord(value)) return false;
  if (!isWhole(value.number) || value.number < 1) return false;
  if (typeof value.before !== "string" || typeof value.after !== "string") return false;
  if (typeof value.answer !== "string" || value.answer.trim().length === 0) return false;
  if (!isStringArray(value.accepted)) return false;
  return isReviewFields(value);
}

export function isPaperNoteSection(value: unknown): value is PaperNoteSection {
  if (!isRecord(value)) return false;
  if (value.heading !== null && typeof value.heading !== "string") return false;
  if (!Array.isArray(value.questions) || value.questions.length === 0) return false;
  return value.questions.every((item) => isPaperQuestion(item));
}

function isChoiceOption(value: unknown): value is PaperChoiceOption {
  if (!isRecord(value)) return false;
  return typeof value.key === "string" && value.key.length > 0 && typeof value.text === "string" && value.text.length > 0;
}

function isAudioClip(value: unknown): value is PaperAudioClip {
  if (!isRecord(value)) return false;
  if (value.label !== undefined && typeof value.label !== "string") return false;
  if (!isFiniteNumber(value.start) || !isFiniteNumber(value.end)) return false;
  return value.start >= 0 && value.end > value.start;
}

function isAudioWindow(value: unknown): value is PaperAudioWindow {
  if (!isRecord(value)) return false;
  if (!isFiniteNumber(value.start) || !isFiniteNumber(value.end)) return false;
  return value.start >= 0 && value.end > value.start;
}

function isSentenceRef(value: unknown): value is PaperSentenceRef {
  if (!isRecord(value)) return false;
  if (typeof value.bookId !== "string" || value.bookId.length === 0) return false;
  if (typeof value.sectionId !== "string" || !/^t[1-4]s[1-4]$/.test(value.sectionId)) return false;
  return isWhole(value.sentenceIndex) && value.sentenceIndex >= 0;
}

export function isPaperChoiceQuestion(value: unknown): value is PaperChoiceQuestion {
  if (!isRecord(value)) return false;
  if (!Array.isArray(value.numbers) || value.numbers.length === 0) return false;
  if (!value.numbers.every((item) => isWhole(item) && item >= 1)) return false;
  if (!isWhole(value.selectCount) || value.selectCount !== value.numbers.length) return false;
  if (typeof value.prompt !== "string" || value.prompt.trim().length === 0) return false;
  if (!Array.isArray(value.options) || value.options.length < 2 || !value.options.every((opt) => isChoiceOption(opt))) {
    return false;
  }
  if (!isStringArray(value.answers) || value.answers.length !== value.selectCount) return false;
  const keys = new Set(value.options.map((opt) => opt.key));
  if (!value.answers.every((ans) => keys.has(ans))) return false;
  if (value.clips !== undefined && (!Array.isArray(value.clips) || !value.clips.every((clip) => isAudioClip(clip)))) {
    return false;
  }
  if (
    value.sentenceRefs !== undefined &&
    (!Array.isArray(value.sentenceRefs) || !value.sentenceRefs.every((ref) => isSentenceRef(ref)))
  ) {
    return false;
  }
  return isReviewFields(value);
}

export function isPaperMatchingQuestion(value: unknown, validKeys: ReadonlySet<string>): value is PaperMatchingQuestion {
  if (!isRecord(value)) return false;
  if (!isWhole(value.number) || value.number < 1) return false;
  if (typeof value.prompt !== "string" || value.prompt.trim().length === 0) return false;
  if (typeof value.answer !== "string" || !validKeys.has(value.answer)) return false;
  return isReviewFields(value);
}

export function isPaperBlock(value: unknown): value is PaperBlock {
  if (!isRecord(value)) return false;
  if (!isWhole(value.firstQuestion) || value.firstQuestion < 1) return false;
  if (!isWhole(value.lastQuestion) || value.lastQuestion < value.firstQuestion) return false;
  if (typeof value.instruction !== "string" || value.instruction.length === 0) return false;
  if (value.kind === "completion") {
    return Array.isArray(value.sections) && value.sections.length > 0 && value.sections.every((s) => isPaperNoteSection(s));
  }
  if (value.kind === "choice") {
    if (value.promptDisplay !== undefined && value.promptDisplay !== "visible" && value.promptDisplay !== "spoken") {
      return false;
    }
    if (value.passageAudio !== undefined && !isAudioWindow(value.passageAudio)) {
      return false;
    }
    return Array.isArray(value.questions) && value.questions.length > 0 && value.questions.every((q) => isPaperChoiceQuestion(q));
  }
  if (value.kind === "matching") {
    if (value.boxTitle !== null && typeof value.boxTitle !== "string") return false;
    if (value.leadPrompt !== undefined && value.leadPrompt !== null && typeof value.leadPrompt !== "string") return false;
    if (typeof value.allowReuse !== "boolean") return false;
    if (!Array.isArray(value.options) || value.options.length < 2 || !value.options.every((opt) => isChoiceOption(opt))) {
      return false;
    }
    const keys = new Set(value.options.map((opt) => opt.key));
    return (
      Array.isArray(value.questions) &&
      value.questions.length > 0 &&
      value.questions.every((q) => isPaperMatchingQuestion(q, keys))
    );
  }
  if (value.kind === "map") {
    if (value.mapTitle !== null && typeof value.mapTitle !== "string") return false;
    if (typeof value.image !== "string" || value.image.length === 0) return false;
    if (!isStringArray(value.letterRange) || value.letterRange.length < 2) return false;
    const keys = new Set(value.letterRange);
    return (
      Array.isArray(value.questions) &&
      value.questions.length > 0 &&
      value.questions.every((q) => isPaperMatchingQuestion(q, keys))
    );
  }
  return false;
}

export function isPaperGroupDetail(value: unknown): value is PaperGroupDetail {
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
  if (typeof value.audio !== "string" || value.audio.length === 0) return false;
  if (!isFiniteNumber(value.durationSec) || value.durationSec <= 0) return false;
  if (
    value.audioStartSec !== undefined &&
    (!isFiniteNumber(value.audioStartSec) || value.audioStartSec < 0 || value.audioStartSec >= value.durationSec)
  ) {
    return false;
  }
  if (!Array.isArray(value.blocks) || value.blocks.length === 0) return false;
  return value.blocks.every((block) => isPaperBlock(block));
}

export function listPaperQuestionNumbers(detail: PaperGroupDetail): number[] {
  const numbers: number[] = [];
  for (const block of detail.blocks) {
    if (block.kind === "completion") {
      for (const section of block.sections) {
        for (const q of section.questions) numbers.push(q.number);
      }
    } else if (block.kind === "choice") {
      for (const q of block.questions) numbers.push(...q.numbers);
    } else {
      for (const q of block.questions) numbers.push(q.number);
    }
  }
  return numbers;
}

export function readChoiceSelection(answers: Record<string, string>, numbers: readonly number[]): string[] {
  const picked: string[] = [];
  for (const num of numbers) {
    const val = (answers[String(num)] ?? "").trim().toUpperCase();
    if (val && !picked.includes(val)) picked.push(val);
  }
  return picked;
}

export function writeChoiceSelection(
  answers: Record<string, string>,
  numbers: readonly number[],
  selected: readonly string[],
): Record<string, string> {
  const next = { ...answers };
  const sorted = [...selected].sort();
  numbers.forEach((num, idx) => {
    const val = sorted[idx] ?? "";
    if (val) next[String(num)] = val;
    else delete next[String(num)];
  });
  return next;
}

export function paperAssetUrl(assetPath: string): string {
  return `${PAPERS_BASE}/${assetPath}`;
}

export function paperAudioUrl(audioPath: string): string {
  if (/^(https?:)?\//.test(audioPath)) return audioPath;
  return paperAssetUrl(audioPath);
}

export function bookIdFromGroupId(groupId: string): string | null {
  const match = /^(cam\d+|cet[46]y\d{6})-/.exec(groupId);
  return match ? (match[1] ?? null) : null;
}

async function fetchJson(url: string): Promise<unknown> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`HTTP ${response.status}: ${url}`);
  return response.json();
}

export async function loadPaperCatalog(): Promise<readonly QuestionGroup[]> {
  const data = await fetchJson(`${PAPERS_BASE}/catalog.json`);
  if (!Array.isArray(data) || !data.every((item) => isQuestionGroup(item))) {
    throw new Error("Invalid paper catalog format");
  }
  return data;
}

export async function loadPaperGroupDetail(groupId: string, bookId?: string): Promise<PaperGroupDetail> {
  let resolvedBook = bookId ?? bookIdFromGroupId(groupId);
  if (!resolvedBook) {
    try {
      const catalog = await loadPaperCatalog();
      resolvedBook = catalog.find((group) => group.id === groupId)?.bookId ?? null;
    } catch {
      resolvedBook = null;
    }
  }
  if (!resolvedBook) throw new Error(`Cannot resolve bookId for group ${groupId}`);
  const data = await fetchJson(`${PAPERS_BASE}/${resolvedBook}/${groupId}.json`);
  if (!isPaperGroupDetail(data) || data.id !== groupId) {
    throw new Error(`Invalid paper group detail: ${groupId}`);
  }
  return data;
}
