import { isExamId } from "../lib/exam";
import type {
  Blank,
  BookCatalogEntry,
  BooksCatalog,
  ContentIndex,
  Section,
  SectionMeta,
  Sentence,
} from "./types";

const SECTION_ID = /^t[1-4]s[1-4]$/;
const BOOK_PATH = /^[a-z0-9]+$/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isNonNegativeInt(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0;
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function parseMeta(value: unknown): SectionMeta | null {
  if (!isRecord(value) || typeof value.id !== "string" || !SECTION_ID.test(value.id)) return null;
  const test = Number(value.id[1]);
  const section = Number(value.id[3]);
  if (value.test !== test || value.section !== section || typeof value.title !== "string") return null;
  if (!isNonNegativeInt(value.sentenceCount) || !isNonNegativeInt(value.blankCount) || !isNonNegativeInt(value.keyPointCount)) {
    return null;
  }
  return {
    id: value.id,
    test,
    section,
    title: value.title,
    sentenceCount: value.sentenceCount,
    blankCount: value.blankCount,
    keyPointCount: value.keyPointCount,
  };
}

function parseBookEntry(value: unknown): BookCatalogEntry | null {
  if (!isRecord(value)) return null;
  if (typeof value.id !== "string" || value.id.length === 0) return null;
  if (typeof value.title !== "string" || value.title.length === 0) return null;
  if (typeof value.path !== "string" || !BOOK_PATH.test(value.path)) return null;
  const entry: BookCatalogEntry = { id: value.id, title: value.title, path: value.path };
  if (value.exam !== undefined) {
    if (!isExamId(value.exam)) return null;
    entry.exam = value.exam;
  }
  if (value.year !== undefined) {
    if (!isNonNegativeInt(value.year) || value.year < 1990) return null;
    entry.year = value.year;
  }
  if (value.month !== undefined) {
    if (!isNonNegativeInt(value.month) || value.month < 1 || value.month > 12) return null;
    entry.month = value.month;
  }
  if (value.variant !== undefined) {
    if (!isNonNegativeInt(value.variant) || value.variant < 1) return null;
    entry.variant = value.variant;
  }
  return entry;
}

export function parseBooksCatalog(value: unknown): BooksCatalog | null {
  if (!isRecord(value) || !Array.isArray(value.books)) return null;
  const books: BookCatalogEntry[] = [];
  const seen = new Set<string>();
  for (const item of value.books) {
    const entry = parseBookEntry(item);
    if (!entry || seen.has(entry.id)) return null;
    seen.add(entry.id);
    books.push(entry);
  }
  return { books };
}

export function parseContentIndex(value: unknown, expectedBook?: string): ContentIndex | null {
  if (!isRecord(value) || typeof value.book !== "string" || value.book.length === 0 || !Array.isArray(value.sections)) {
    return null;
  }
  if (expectedBook && value.book !== expectedBook) return null;
  const sections: SectionMeta[] = [];
  for (const item of value.sections) {
    const meta = parseMeta(item);
    if (!meta) return null;
    sections.push(meta);
  }
  return { book: value.book, sections };
}

function parseBlank(value: unknown): Blank | null {
  if (!isRecord(value) || typeof value.id !== "string" || value.id.length === 0) return null;
  if (value.kind !== "keypoint" && value.kind !== "frequent") return null;
  if (!(value.questionNo === null || isNonNegativeInt(value.questionNo))) return null;
  if (!isNonNegativeInt(value.charStart) || !isNonNegativeInt(value.charEnd)) return null;
  if (typeof value.answer !== "string" || !Array.isArray(value.accepted)) return null;
  const accepted: string[] = [];
  for (const item of value.accepted) {
    if (typeof item !== "string") return null;
    accepted.push(item);
  }
  return {
    id: value.id,
    kind: value.kind,
    questionNo: value.questionNo,
    charStart: value.charStart,
    charEnd: value.charEnd,
    answer: value.answer,
    accepted,
  };
}

function parseSentence(value: unknown): Sentence | null {
  if (!isRecord(value) || !isNonNegativeInt(value.index)) return null;
  if (typeof value.audio !== "string" || typeof value.text !== "string") return null;
  if (!isFiniteNumber(value.start) || !isFiniteNumber(value.end) || !Array.isArray(value.blanks)) return null;
  const blanks: Blank[] = [];
  for (const item of value.blanks) {
    const blank = parseBlank(item);
    if (!blank) return null;
    blanks.push(blank);
  }
  return {
    index: value.index,
    audio: value.audio,
    start: value.start,
    end: value.end,
    text: value.text,
    blanks,
  };
}

export function parseSection(value: unknown): Section | null {
  if (!isRecord(value) || typeof value.id !== "string" || !SECTION_ID.test(value.id)) return null;
  const test = Number(value.id[1]);
  const section = Number(value.id[3]);
  if (value.test !== test || value.section !== section || typeof value.title !== "string" || !Array.isArray(value.sentences)) {
    return null;
  }
  const sentences: Sentence[] = [];
  for (const item of value.sentences) {
    const sentence = parseSentence(item);
    if (!sentence) return null;
    sentences.push(sentence);
  }
  return { id: value.id, test, section, title: value.title, sentences };
}

async function readJson(url: string): Promise<unknown> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Failed to load ${url}`);
  const data: unknown = await response.json();
  return data;
}

export async function loadBooksCatalog(): Promise<BooksCatalog> {
  const catalog = parseBooksCatalog(await readJson("/content/catalog.json"));
  if (!catalog || catalog.books.length === 0) throw new Error("books catalog invalid");
  return catalog;
}

export async function loadBookIndex(entry: BookCatalogEntry): Promise<ContentIndex> {
  const index = parseContentIndex(await readJson(`/content/${entry.path}/index.json`), entry.id);
  if (!index) throw new Error(`content index invalid: ${entry.id}`);
  return index;
}

export function sentenceAudioUrl(bookId: string, audio: string): string {
  return `/content/${bookId}/${audio}`;
}

export async function loadSection(bookId: string, sectionId: string): Promise<Section> {
  if (!BOOK_PATH.test(bookId)) throw new Error("unknown book");
  if (!SECTION_ID.test(sectionId)) throw new Error("unknown section");
  const section = parseSection(await readJson(`/content/${bookId}/${sectionId}.json`));
  if (!section || section.id !== sectionId) throw new Error("section invalid");
  return section;
}
