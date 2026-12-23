export interface ReviewStructureItem {
  label: string;
  detail: string;
  start: number;
  end: number;
}

export interface ReviewSentence {
  index: number;
  start: number;
  end: number;
  text: string;
  zh: string;
  phrase: string;
  meaning: string;
  grammar: string;
  listening: string;
}

export interface ReviewOption {
  key: string;
  text: string;
  zh: string;
  reason: string;
  tag: string;
  refs: number[];
}

export type ReviewMarkRole = "answer" | "trap" | "turn" | "support";

export interface ReviewMark {
  index: number;
  role: ReviewMarkRole;
  option: string;
  quote: string;
  reason: string;
}

export interface ReviewPair {
  index: number;
  phrase: string;
  equivalent: string;
  note: string;
}

export interface ReviewGuidedQA {
  question: string;
  answer: string;
  refs: number[];
}

export interface ReviewQuestion {
  number: number;
  prompt: string;
  promptZh: string;
  answer: string;
  listen: string;
  strategy: string;
  evidence: number[];
  clip: [number, number];
  spoken?: [number, number];
  options: ReviewOption[];
  marks: ReviewMark[];
  pairs: ReviewPair[];
  guidedQA: ReviewGuidedQA[];
}

export interface ReviewLesson {
  id: string;
  groupId: string;
  section: string;
  source: string;
  title: string;
  edition: string;
  sectionName: string;
  titleEn: string;
  titleZh: string;
  summary: string;
  structure: ReviewStructureItem[];
  difficulty: string;
  audio: string;
  passageAudio: { start: number; end: number };
  sentences: ReviewSentence[];
  questions: ReviewQuestion[];
  guidedQA: ReviewGuidedQA[];
}

export type ReviewIndexEntry = { id: string; questionNumbers: number[] };
export type ReviewIndex = { schemaVersion: 1; generatedAt: string; groups: Record<string, ReviewIndexEntry[]> };
export type ReviewContext = {
  lesson: ReviewLesson;
  question: ReviewQuestion;
  sentenceByIndex: ReadonlyMap<number, ReviewSentence>;
  lessonsInGroup: readonly ReviewIndexEntry[];
};

export type ReviewLoadErrorCode = "not_found" | "corrupt" | "network";

export class ReviewLoadError extends Error {
  readonly code: ReviewLoadErrorCode;
  readonly status?: number;

  constructor(code: ReviewLoadErrorCode, status?: number) {
    super(status === undefined ? code : `${code} (HTTP ${status})`);
    this.name = "ReviewLoadError";
    this.code = code;
    this.status = status;
  }
}

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function textFields(value: Record<string, unknown>, ...keys: string[]) {
  return keys.every(key => typeof value[key] === "string" && value[key].trim().length > 0);
}

function lessonId(value: unknown): value is string {
  return typeof value === "string" && /^[a-zA-Z0-9_-]+$/.test(value) && value !== "manifest";
}

function integer(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value);
}

function ascending(values: number[]) {
  return values.every((n, i) => i === 0 || n > values[i - 1]);
}

export function isReviewIndex(value: unknown): value is ReviewIndex {
  if (!record(value) || value.schemaVersion !== 1 || typeof value.generatedAt !== "string"
    || !/^\d{4}-\d{2}-\d{2}T/.test(value.generatedAt) || !Number.isFinite(Date.parse(value.generatedAt))
    || !record(value.groups)) return false;

  const ids = new Set<string>();
  return Object.entries(value.groups).every(([groupId, entries]) => {
    if (!groupId.trim() || !Array.isArray(entries) || !entries.length) return false;
    const mapped = new Set<number>();
    for (const entry of entries) {
      if (!record(entry) || !lessonId(entry.id) || ids.has(entry.id)) return false;
      ids.add(entry.id);
      const numbers = entry.questionNumbers;
      if (!Array.isArray(numbers) || !numbers.length || !numbers.every(integer) || !ascending(numbers)) return false;
      for (const n of numbers) {
        if (n < 1 || mapped.has(n)) return false;
        mapped.add(n);
      }
    }
    return true;
  });
}

function interval(start: unknown, end: unknown) {
  return typeof start === "number" && Number.isFinite(start) && typeof end === "number"
    && Number.isFinite(end) && start >= 0 && start <= end;
}

function clip(value: unknown) {
  return Array.isArray(value) && value.length === 2 && interval(value[0], value[1]);
}

function sentence(value: unknown): value is ReviewSentence {
  return record(value) && integer(value.index) && value.index >= 0 && interval(value.start, value.end)
    && textFields(value, "text", "zh", "phrase", "meaning", "grammar", "listening");
}

type SentenceMap = ReadonlyMap<number, ReviewSentence>;

function refs(value: unknown, sentences: SentenceMap): value is number[] {
  return Array.isArray(value) && value.every(index => integer(index) && sentences.has(index));
}

function guide(value: unknown, prompt: string, sentences: SentenceMap) {
  if (!Array.isArray(value) || value.length !== 1) return false;
  const [qa] = value;
  return record(qa) && qa.question === prompt && textFields(qa, "answer") && refs(qa.refs, sentences);
}

function mark(value: unknown, evidence: number[], sentences: SentenceMap) {
  if (!record(value) || !integer(value.index) || !textFields(value, "option", "reason")
    || typeof value.quote !== "string" || !value.quote.trim()
    || !["answer", "trap", "turn", "support"].some(role => role === value.role)) return false;
  const text = sentences.get(value.index)?.text;
  if (text === undefined || (value.role === "answer" && !evidence.includes(value.index))) return false;
  const first = text.indexOf(value.quote);
  return first >= 0 && first === text.lastIndexOf(value.quote);
}

function question(value: unknown, sentences: SentenceMap): value is ReviewQuestion {
  if (!record(value) || "draft" in value || !integer(value.number) || value.number < 1
    || !textFields(value, "prompt", "promptZh", "answer", "listen", "strategy")
    || !clip(value.clip) || ("spoken" in value && !clip(value.spoken))) return false;
  const evidence = value.evidence;
  return refs(evidence, sentences) && evidence.length > 0
    && guide(value.guidedQA, "这道题应该怎么听？", sentences)
    && Array.isArray(value.options) && value.options.length > 0 && value.options.every(option =>
      record(option) && textFields(option, "key", "text", "zh", "reason", "tag") && refs(option.refs, sentences))
    && Array.isArray(value.marks) && value.marks.every(item => mark(item, evidence, sentences))
    && Array.isArray(value.pairs) && value.pairs.every(pair =>
      record(pair) && integer(pair.index) && sentences.has(pair.index) && textFields(pair, "phrase", "equivalent", "note"));
}

export function isReviewLesson(value: unknown): value is ReviewLesson {
  if (!record(value) || "status" in value || !lessonId(value.id)
    || !textFields(value, "groupId", "section", "source", "title", "edition", "sectionName",
      "titleEn", "titleZh", "summary", "difficulty", "audio")
    || !record(value.passageAudio) || !interval(value.passageAudio.start, value.passageAudio.end)
    || !Array.isArray(value.sentences) || !value.sentences.length || !value.sentences.every(sentence)) return false;
  const sentences = new Map(value.sentences.map(item => [item.index, item]));
  if (!ascending(value.sentences.map(item => item.index))) return false;
  return Array.isArray(value.structure) && value.structure.length > 0 && value.structure.every(part =>
    record(part) && textFields(part, "label", "detail") && integer(part.start) && integer(part.end)
    && part.start <= part.end && sentences.has(part.start) && sentences.has(part.end))
    && guide(value.guidedQA, "帮我讲讲这段原文", sentences)
    && Array.isArray(value.questions) && value.questions.length > 0
    && value.questions.every(item => question(item, sentences))
    && new Set(value.questions.map(item => item.number)).size === value.questions.length;
}

export function buildSentenceMap(lesson: ReviewLesson): ReadonlyMap<number, ReviewSentence> {
  return new Map(lesson.sentences.map(item => [item.index, item]));
}

const base = "/content/papers/reviews/v1";
const indexes = new Map<string, Promise<ReviewIndex>>();
const lessons = new Map<string, Promise<ReviewLesson>>();
let forceReloadNext = false;

// A caller can stop waiting without cancelling the fetch shared by other callers.
function forCaller<T>(pending: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return pending;
  return new Promise((resolve, reject) => {
    const abort = () => reject(new DOMException("Aborted", "AbortError"));
    if (signal.aborted) abort();
    else signal.addEventListener("abort", abort, { once: true });
    pending.then(value => {
      signal.removeEventListener("abort", abort);
      resolve(value);
    }, error => {
      signal.removeEventListener("abort", abort);
      reject(error);
    });
  });
}

async function readJson<T>(url: string, valid: (data: unknown) => data is T, bypassHttpCache: boolean): Promise<T> {
  let response: Response;
  try {
    response = bypassHttpCache ? await fetch(url, { cache: "reload" }) : await fetch(url);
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

function load<T>(cache: Map<string, Promise<T>>, key: string, valid: (data: unknown) => data is T, signal?: AbortSignal) {
  if (signal?.aborted) return Promise.reject<T>(new DOMException("Aborted", "AbortError"));
  let pending = cache.get(key);
  if (!pending) {
    const bypass = forceReloadNext;
    pending = readJson(`${base}/${key}.json`, valid, bypass).catch(error => {
      // A cache clear may already have started a new request for this key.
      if (cache.get(key) === pending) cache.delete(key);
      throw error;
    });
    cache.set(key, pending);
  }
  return forCaller(pending, signal);
}

export function loadReviewIndex(signal?: AbortSignal): Promise<ReviewIndex> {
  return load(indexes, "manifest", isReviewIndex, signal);
}

export function loadReviewLesson(id: string, signal?: AbortSignal): Promise<ReviewLesson> {
  if (!lessonId(id)) return Promise.reject(new ReviewLoadError("corrupt"));
  return load(lessons, id, (data): data is ReviewLesson => isReviewLesson(data) && data.id === id, signal);
}

export async function resolveGroupReviewEntries(groupId: string, signal?: AbortSignal): Promise<readonly ReviewIndexEntry[] | null> {
  const { groups } = await loadReviewIndex(signal);
  return Object.hasOwn(groups, groupId) ? groups[groupId] : null;
}

export async function resolveReview(groupId: string, questionNumber: number, signal?: AbortSignal): Promise<ReviewContext | null> {
  const entries = await resolveGroupReviewEntries(groupId, signal);
  const entry = entries?.find(item => item.questionNumbers.includes(questionNumber));
  if (!entries || !entry) return null;
  const pending = loadReviewLesson(entry.id, signal);
  const cached = lessons.get(entry.id);
  const lesson = await pending;
  const question = lesson.questions.find(item => item.number === questionNumber);
  if (!question || lesson.groupId !== groupId || lesson.questions.length !== entry.questionNumbers.length
    || !lesson.questions.every(item => entry.questionNumbers.includes(item.number))) {
    if (lessons.get(entry.id) === cached) lessons.delete(entry.id);
    throw new ReviewLoadError("corrupt");
  }
  return { lesson, question, sentenceByIndex: buildSentenceMap(lesson), lessonsInGroup: entries };
}

export function clearReviewContentCache(bypassHttpCache = false): void {
  indexes.clear();
  lessons.clear();
  forceReloadNext = bypassHttpCache;
}
