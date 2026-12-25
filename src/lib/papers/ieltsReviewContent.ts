import {
  ReviewLoadError,
  type ReviewGuidedQA,
  type ReviewLesson,
  type ReviewMark,
  type ReviewOption,
  type ReviewPair,
  type ReviewQuestion,
  type ReviewSentence,
  type ReviewStructureItem,
} from "./reviewContent.ts";

export interface IeltsMapContext {
  image: string;
  hasCompass: boolean;
  orientationNote: string;
  landmarks: string[];
  labels: Record<string, string>;
}

export interface IeltsCompletionDistractor {
  text: string;
  reason: string;
  refs: number[];
}

export interface IeltsMatchingOption {
  key: string;
  text: string;
}

export interface IeltsMatchingOptionReason {
  key: string;
  zh: string;
  tag: string;
  reason: string;
  refs: number[];
}

export interface IeltsMapDistractor {
  key: string;
  reason: string;
  refs: number[];
}

interface IeltsQuestionBase {
  numbers: number[];
  clip: [number, number];
  instruction: string;
  evidence: number[];
  promptZh: string;
  listen: string;
  strategy: string;
  marks: ReviewMark[];
  pairs: ReviewPair[];
  guidedQA: ReviewGuidedQA[];
}

export interface IeltsCompletionQuestion extends IeltsQuestionBase {
  kind: "completion";
  heading: string | null;
  before: string;
  after: string;
  answer: string;
  accepted: string[];
  answerZh: string;
  grammarNote: string;
  distractors: IeltsCompletionDistractor[];
}

export interface IeltsChoiceQuestion extends IeltsQuestionBase {
  kind: "choice";
  selectCount: number;
  prompt: string;
  answers: string[];
  options: ReviewOption[];
}

export interface IeltsMatchingQuestion extends IeltsQuestionBase {
  kind: "matching";
  boxTitle: string | null;
  leadPrompt: string | null;
  allowReuse: boolean;
  prompt: string;
  answer: string;
  optionPool: IeltsMatchingOption[];
  answerText: string;
  answerZh: string;
  optionReasons: IeltsMatchingOptionReason[];
}

export interface IeltsMapQuestion extends IeltsQuestionBase {
  kind: "map";
  mapTitle: string | null;
  image: string;
  letterRange: string | string[];
  prompt: string;
  answer: string;
  answerZh: string;
  route: string;
  distractors: IeltsMapDistractor[];
}

export type IeltsReviewQuestion =
  | IeltsCompletionQuestion
  | IeltsChoiceQuestion
  | IeltsMatchingQuestion
  | IeltsMapQuestion;

export type IeltsBlockKind = IeltsReviewQuestion["kind"];

export interface IeltsReviewLesson {
  id: string;
  bookId: string;
  bookNumber: number;
  test: number;
  part: number;
  firstQuestion: number;
  lastQuestion: number;
  audio: string;
  durationSec: number;
  passageAudio: { start: number; end: number };
  blockKinds: IeltsBlockKind[];
  mapContext?: IeltsMapContext;
  edition: string;
  sectionName: string;
  titleEn: string;
  titleZh: string;
  summary: string;
  structure: ReviewStructureItem[];
  difficulty: string;
  sentences: ReviewSentence[];
  questions: IeltsReviewQuestion[];
  guidedQA: ReviewGuidedQA[];
}

export interface IeltsReviewManifestEntry {
  id: string;
  blockKinds: IeltsBlockKind[];
  questionNumbers: number[];
}

export interface IeltsReviewManifest {
  schemaVersion: 1;
  generatedAt: string;
  groups: Record<string, IeltsReviewManifestEntry>;
}

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function textFields(value: Record<string, unknown>, ...keys: string[]) {
  return keys.every((key) => typeof value[key] === "string" && (value[key] as string).trim().length > 0);
}

function integer(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0;
}

function finite(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function validId(value: unknown): value is string {
  return typeof value === "string" && /^[a-zA-Z0-9_-]+$/.test(value) && value !== "manifest";
}

function validRefs(value: unknown, sentences: ReadonlyMap<number, ReviewSentence>, allowEmpty = false): value is number[] {
  if (!Array.isArray(value)) return false;
  if (!allowEmpty && value.length === 0) return false;
  return value.every((idx, i) => integer(idx) && sentences.has(idx) && (i === 0 || idx > (value[i - 1] as number)));
}

function validGuidedQA(value: unknown, fixedQuestion: string, sentences: ReadonlyMap<number, ReviewSentence>): value is ReviewGuidedQA[] {
  if (!Array.isArray(value) || value.length !== 1) return false;
  const qa = value[0];
  return (
    record(qa) &&
    qa.question === fixedQuestion &&
    textFields(qa, "answer") &&
    validRefs(qa.refs, sentences, false)
  );
}

function validSentence(value: unknown): value is ReviewSentence {
  return (
    record(value) &&
    integer(value.index) &&
    finite(value.start) &&
    finite(value.end) &&
    value.end >= value.start &&
    textFields(value, "text", "zh", "phrase", "meaning", "grammar", "listening")
  );
}

function validQuestion(value: unknown, sentences: ReadonlyMap<number, ReviewSentence>): value is IeltsReviewQuestion {
  if (!record(value)) return false;
  if ("draft" in value || "spoken" in value) return false;
  const kind = value.kind;
  if (kind !== "completion" && kind !== "choice" && kind !== "matching" && kind !== "map") return false;
  if (!Array.isArray(value.numbers) || value.numbers.length === 0 || !value.numbers.every((n) => integer(n) && n >= 1)) {
    return false;
  }
  if (!Array.isArray(value.clip) || value.clip.length !== 2 || !finite(value.clip[0]) || !finite(value.clip[1])) {
    return false;
  }
  if (typeof value.instruction !== "string") return false;
  if (!validRefs(value.evidence, sentences, false)) return false;
  if (!textFields(value, "promptZh", "listen", "strategy")) return false;
  if (!validGuidedQA(value.guidedQA, "这道题应该怎么听？", sentences)) return false;
  if (!Array.isArray(value.marks) || !Array.isArray(value.pairs)) return false;

  if (kind === "completion") {
    return (
      (value.heading === null || typeof value.heading === "string") &&
      typeof value.before === "string" &&
      typeof value.after === "string" &&
      textFields(value, "answer", "answerZh", "grammarNote") &&
      Array.isArray(value.accepted) &&
      Array.isArray(value.distractors)
    );
  }
  if (kind === "choice") {
    return (
      integer(value.selectCount) &&
      value.selectCount >= 1 &&
      textFields(value, "prompt") &&
      Array.isArray(value.answers) &&
      value.answers.length > 0 &&
      Array.isArray(value.options) &&
      value.options.length >= 2 &&
      value.options.every(
        (opt) => record(opt) && textFields(opt, "key", "text", "zh", "tag", "reason") && validRefs(opt.refs, sentences, true),
      )
    );
  }
  if (kind === "matching") {
    return (
      (value.boxTitle === null || typeof value.boxTitle === "string") &&
      (value.leadPrompt === null || typeof value.leadPrompt === "string") &&
      typeof value.allowReuse === "boolean" &&
      textFields(value, "prompt", "answer", "answerText", "answerZh") &&
      Array.isArray(value.optionPool) &&
      value.optionPool.length >= 2 &&
      Array.isArray(value.optionReasons)
    );
  }
  return (
    (value.mapTitle === null || typeof value.mapTitle === "string") &&
    textFields(value, "image", "prompt", "answer", "answerZh", "route") &&
    (typeof value.letterRange === "string" || Array.isArray(value.letterRange)) &&
    Array.isArray(value.distractors)
  );
}

export function isIeltsReviewLesson(value: unknown): value is IeltsReviewLesson {
  if (!record(value) || "status" in value) return false;
  if (
    !validId(value.id) ||
    !textFields(value, "bookId", "audio", "edition", "sectionName", "titleEn", "titleZh", "summary", "difficulty") ||
    !integer(value.bookNumber) ||
    !integer(value.test) ||
    !integer(value.part) ||
    !integer(value.firstQuestion) ||
    !integer(value.lastQuestion) ||
    !finite(value.durationSec) ||
    !record(value.passageAudio) ||
    !finite(value.passageAudio.start) ||
    !finite(value.passageAudio.end) ||
    !Array.isArray(value.blockKinds) ||
    value.blockKinds.length === 0 ||
    !Array.isArray(value.sentences) ||
    value.sentences.length === 0 ||
    !value.sentences.every(validSentence)
  ) {
    return false;
  }
  const sentences = new Map(value.sentences.map((s) => [s.index, s]));
  const indices = value.sentences.map((s) => s.index);
  if (!indices.every((idx, i) => i === 0 || idx > indices[i - 1])) return false;

  if (
    !Array.isArray(value.structure) ||
    value.structure.length === 0 ||
    !value.structure.every(
      (part) =>
        record(part) &&
        textFields(part, "label", "detail") &&
        integer(part.start) &&
        integer(part.end) &&
        part.start <= part.end &&
        sentences.has(part.start) &&
        sentences.has(part.end),
    )
  ) {
    return false;
  }

  if (!validGuidedQA(value.guidedQA, "帮我讲讲这段原文", sentences)) return false;
  if (!Array.isArray(value.questions) || value.questions.length === 0) return false;
  return value.questions.every((q) => validQuestion(q, sentences));
}

export function isIeltsReviewManifest(value: unknown): value is IeltsReviewManifest {
  if (!record(value) || value.schemaVersion !== 1 || typeof value.generatedAt !== "string" || !record(value.groups)) {
    return false;
  }
  return Object.entries(value.groups).every(([key, entry]) => {
    if (!validId(key) || !record(entry)) return false;
    return (
      entry.id === key &&
      Array.isArray(entry.blockKinds) &&
      entry.blockKinds.length > 0 &&
      Array.isArray(entry.questionNumbers) &&
      entry.questionNumbers.length > 0 &&
      entry.questionNumbers.every((n) => integer(n) && n >= 1)
    );
  });
}

export function buildIeltsSentenceMap(lesson: IeltsReviewLesson): Map<number, ReviewSentence> {
  return new Map(lesson.sentences.map((s) => [s.index, s]));
}

export function findIeltsQuestionByNumber(
  lesson: IeltsReviewLesson,
  questionNumber: number,
): IeltsReviewQuestion | undefined {
  return lesson.questions.find((q) => q.numbers.includes(questionNumber));
}

/**
 * Adapter to reuse CetTranscriptPanel, CetAssistantPanel, and usePassageAudioPlayer
 * without duplicating those components for IELTS.
 */
export function toCompatReviewPair(
  lesson: IeltsReviewLesson,
  question: IeltsReviewQuestion,
): { compatLesson: ReviewLesson; compatQuestion: ReviewQuestion } {
  const toCompatQuestion = (q: IeltsReviewQuestion): ReviewQuestion => {
    const primaryNumber = q.numbers[0];
    if (q.kind === "choice") {
      return {
        number: primaryNumber,
        prompt: q.prompt,
        promptZh: q.promptZh,
        answer: q.answers.join(" / "),
        listen: q.listen,
        strategy: q.strategy,
        evidence: q.evidence,
        clip: q.clip,
        options: q.options,
        marks: q.marks,
        pairs: q.pairs,
        guidedQA: q.guidedQA,
      };
    }
    if (q.kind === "completion") {
      const promptText = `${q.before}____${q.after}`.trim();
      return {
        number: primaryNumber,
        prompt: promptText,
        promptZh: q.promptZh,
        answer: q.answer,
        listen: q.listen,
        strategy: q.strategy,
        evidence: q.evidence,
        clip: q.clip,
        options: [],
        marks: q.marks,
        pairs: q.pairs,
        guidedQA: q.guidedQA,
      };
    }
    if (q.kind === "matching") {
      return {
        number: primaryNumber,
        prompt: q.prompt,
        promptZh: q.promptZh,
        answer: `${q.answer} · ${q.answerText}`,
        listen: q.listen,
        strategy: q.strategy,
        evidence: q.evidence,
        clip: q.clip,
        options: q.optionReasons.map((r) => ({
          key: r.key,
          text: q.optionPool.find((o) => o.key === r.key)?.text ?? r.key,
          zh: r.zh,
          tag: r.tag,
          reason: r.reason,
          refs: r.refs,
        })),
        marks: q.marks,
        pairs: q.pairs,
        guidedQA: q.guidedQA,
      };
    }
    return {
      number: primaryNumber,
      prompt: q.prompt,
      promptZh: q.promptZh,
      answer: q.answer,
      listen: q.listen,
      strategy: q.strategy,
      evidence: q.evidence,
      clip: q.clip,
      options: [],
      marks: q.marks,
      pairs: q.pairs,
      guidedQA: q.guidedQA,
    };
  };

  const compatQuestions = lesson.questions.map(toCompatQuestion);
  const compatLesson: ReviewLesson = {
    id: lesson.id,
    groupId: lesson.id,
    section: `t${lesson.test}s${lesson.part}`,
    source: lesson.bookId,
    title: `${lesson.edition} · ${lesson.sectionName}`,
    edition: lesson.edition,
    sectionName: lesson.sectionName,
    titleEn: lesson.titleEn,
    titleZh: lesson.titleZh,
    summary: lesson.summary,
    structure: lesson.structure,
    difficulty: lesson.difficulty,
    audio: lesson.audio,
    passageAudio: lesson.passageAudio,
    sentences: lesson.sentences,
    questions: compatQuestions,
    guidedQA: lesson.guidedQA,
  };
  const compatQuestion = compatQuestions[lesson.questions.indexOf(question)] ?? toCompatQuestion(question);
  return { compatLesson, compatQuestion };
}

const base = "/content/papers/reviews/ielts-v1";
const manifestCache = new Map<string, Promise<IeltsReviewManifest>>();
const lessonCache = new Map<string, Promise<IeltsReviewLesson>>();

function forCaller<T>(pending: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return pending;
  return new Promise((resolve, reject) => {
    const abort = () => reject(new DOMException("Aborted", "AbortError"));
    if (signal.aborted) abort();
    else signal.addEventListener("abort", abort, { once: true });
    pending.then(
      (value) => {
        signal.removeEventListener("abort", abort);
        resolve(value);
      },
      (error) => {
        signal.removeEventListener("abort", abort);
        reject(error);
      },
    );
  });
}

async function readJson<T>(url: string, valid: (data: unknown) => data is T): Promise<T> {
  let response: Response;
  try {
    response = await fetch(url);
  } catch {
    throw new ReviewLoadError("network");
  }
  if (!response.ok) throw new ReviewLoadError(response.status === 404 ? "not_found" : "network", response.status);
  let data: unknown;
  try {
    data = await response.json();
  } catch (error) {
    throw new ReviewLoadError(error instanceof TypeError ? "network" : "corrupt", response.status);
  }
  if (!valid(data)) throw new ReviewLoadError("corrupt", response.status);
  return data;
}

function cachedLoad<T>(
  cache: Map<string, Promise<T>>,
  key: string,
  valid: (data: unknown) => data is T,
  signal?: AbortSignal,
): Promise<T> {
  if (signal?.aborted) return Promise.reject<T>(new DOMException("Aborted", "AbortError"));
  let pending = cache.get(key);
  if (!pending) {
    pending = readJson(`${base}/${key}.json`, valid).catch((error) => {
      if (cache.get(key) === pending) cache.delete(key);
      throw error;
    });
    cache.set(key, pending);
  }
  return forCaller(pending, signal);
}

export async function loadIeltsReviewManifest(signal?: AbortSignal): Promise<IeltsReviewManifest | null> {
  try {
    return await cachedLoad(manifestCache, "manifest", isIeltsReviewManifest, signal);
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") throw error;
    return null;
  }
}

export async function resolveIeltsGroupReview(
  groupId: string,
  signal?: AbortSignal,
): Promise<IeltsReviewManifestEntry | null> {
  const manifest = await loadIeltsReviewManifest(signal);
  if (!manifest) return null;
  return Object.hasOwn(manifest.groups, groupId) ? manifest.groups[groupId] : null;
}

export function loadIeltsReviewLesson(id: string, signal?: AbortSignal): Promise<IeltsReviewLesson> {
  if (!validId(id)) return Promise.reject(new ReviewLoadError("corrupt"));
  return cachedLoad(
    lessonCache,
    id,
    (data): data is IeltsReviewLesson => isIeltsReviewLesson(data) && data.id === id,
    signal,
  );
}

export function clearIeltsReviewContentCache(): void {
  manifestCache.clear();
  lessonCache.clear();
}
