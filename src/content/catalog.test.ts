import { describe, expect, it } from "vitest";
import catalogJson from "../../public/content/catalog.json";
import { parseBooksCatalog, parseContentIndex, parseSection } from "./loader";

const rawFiles = import.meta.glob("../../public/content/*/*.json", {
  eager: true,
  query: "?raw",
  import: "default",
}) as Record<string, string>;

const audioFiles = import.meta.glob("../../public/content/*/audio/*/*.mp3");

const SECTION_IDS = [
  "t1s1",
  "t1s2",
  "t1s3",
  "t1s4",
  "t2s1",
  "t2s2",
  "t2s3",
  "t2s4",
  "t3s1",
  "t3s2",
  "t3s3",
  "t3s4",
  "t4s1",
  "t4s2",
  "t4s3",
  "t4s4",
] as const;

function readJson(bookId: string, name: string): unknown {
  const entry = Object.entries(rawFiles).find(([path]) => path.endsWith(`/${bookId}/${name}`));
  if (!entry) throw new Error(`${bookId}/${name}`);
  return JSON.parse(entry[1]) as unknown;
}

function hasAudio(bookId: string, relative: string): boolean {
  return Object.keys(audioFiles).some((path) => path.includes(`/${bookId}/`) && path.endsWith(relative));
}

const DIRTY_SENTENCE_PATTERNS: readonly (readonly [string, RegExp])[] = [
  ["url or audio link", /https?:\/\/|www\.|\.(?:mp3|wav|m4a)\b|ieltstrainingonline|ielts\.org/i],
  [
    "website boilerplate",
    /privacy policy|terms and conditions|disclaimer\s+copyright|copyright\s*©|registered trademark|not affiliated,\s*approved or endorsed|share this\s+facebook|search\s+search\s+cam|cam\s+(?:reading|listening)\s+test|listening\s+test\s+writing\s+test|answer\s+cam\s+\d+\s+listening\s+test|vocabulary\s+writing\s+task|practice\s+test\s+about\s+us|about\s+us\s+contact\s+us|\bcam\s+\d+\s+listening\s+test\b/i,
  ],
  [
    "leaked answer key",
    /(?:^|\s)1(?:&2)?\s+\S+.*\s2(?:&3)?\s+\S+.*\s3(?:&4)?\s+\S+|(?:^|\s)11(?:&12)?\s+\S+.*\s1[23](?:&14)?\s+\S+|(?:^|\s)21(?:&22)?\s+\S+.*\s2[23](?:&24)?\s+\S+|(?:^|\s)31(?:&32)?\s+\S+.*\s3[23](?:&34)?\s+\S+/,
  ],
  ["divider dashes", /-{4,}|_{4,}|={4,}/],
  ["question marker", /(?:^|[^A-Za-z0-9])Q\d{1,2}(?:\b|\/)/],
  ["speaker prefix", /(?:^|[^A-Za-z])[A-Z]{3,}(?:\s+[A-Z]{2,})*:\s/],
  ["copyright symbol", /[©®™]/],
];

function expectCleanSentenceText(text: string, location: string): void {
  expect(text.trim(), `${location} should not be empty`).not.toBe("");
  expect(text, `${location} should not have leading or trailing spaces`).toBe(text.trim());
  for (const [label, pattern] of DIRTY_SENTENCE_PATTERNS) {
    expect(pattern.test(text), `${location} contains ${label}: ${text}`).toBe(false);
  }
}

const books = parseBooksCatalog(catalogJson)?.books ?? [];
const ieltsBooks = books.filter((book) => /^cam\d+$/.test(book.id));
const cetBooks = books.filter((book) => /^cet[46]y\d{6}$/.test(book.id));

describe("catalog books", () => {
  it("从新到旧保留剑 16–20，并接入四六级全量 8 个考次题库", () => {
    expect(ieltsBooks.map((book) => book.id)).toEqual(["cam20", "cam19", "cam18", "cam17", "cam16"]);
    expect(cetBooks.map((book) => book.id)).toEqual([
      "cet4y202606",
      "cet4y202512",
      "cet4y202506",
      "cet4y202412",
      "cet6y202606",
      "cet6y202512",
      "cet6y202506",
      "cet6y202412",
    ]);
  });

  it.each(ieltsBooks.map((book) => [book.id, book.title] as const))("%s 的目录和 16 个 Section 都合法", (bookId) => {
    const index = parseContentIndex(readJson(bookId, "index.json"), bookId);
    expect(index?.book).toBe(bookId);
    expect(index?.sections.map((item) => item.id)).toEqual([...SECTION_IDS]);

    const ids = new Set<string>();
    for (const meta of index?.sections ?? []) {
      const section = parseSection(readJson(bookId, `${meta.id}.json`));
      expect(section?.id).toBe(meta.id);
      expect(section?.sentences).toHaveLength(meta.sentenceCount);
      const blanks = section?.sentences.flatMap((sentence) => sentence.blanks) ?? [];
      expect(blanks.length).toBe(meta.blankCount);
      expect(blanks.length).toBeGreaterThan(0);
      expect(blanks.filter((blank) => blank.kind === "keypoint")).toHaveLength(meta.keyPointCount);
      section?.sentences.forEach((sentence, position) => {
        expect(sentence.index).toBe(position);
        expectCleanSentenceText(sentence.text, `${bookId}/${meta.id}#${position}`);
        expect(sentence.blanks.length).toBeLessThanOrEqual(3);
        expect(sentence.audio.startsWith(`audio/${meta.id}/`)).toBe(true);
        expect(hasAudio(bookId, sentence.audio)).toBe(true);
        for (const blank of sentence.blanks) {
          expect(ids.has(blank.id)).toBe(false);
          ids.add(blank.id);
          const slice = sentence.text.slice(blank.charStart, blank.charEnd);
          expect([blank.answer, ...blank.accepted]).toContain(slice);
          if (blank.kind === "keypoint") expect(typeof blank.questionNo).toBe("number");
          else expect(blank.questionNo).toBeNull();
        }
      });
    }
  });

  it.each(cetBooks.map((book) => [book.id, book.title] as const))("%s 的四六级目录、音频与高频词挖空都合法", (bookId) => {
    const index = parseContentIndex(readJson(bookId, "index.json"), bookId);
    expect(index?.book).toBe(bookId);
    expect(index?.sections.map((item) => item.id)).toEqual(["t1s1", "t1s2", "t1s3", "t2s1", "t2s2", "t2s3"]);

    const ids = new Set<string>();
    for (const meta of index?.sections ?? []) {
      const section = parseSection(readJson(bookId, `${meta.id}.json`));
      expect(section?.id).toBe(meta.id);
      expect(section?.sentences).toHaveLength(meta.sentenceCount);
      const blanks = section?.sentences.flatMap((sentence) => sentence.blanks) ?? [];
      expect(blanks.length).toBe(meta.blankCount);
      expect(blanks.length).toBeGreaterThan(0);
      expect(blanks.filter((blank) => blank.kind === "keypoint")).toHaveLength(meta.keyPointCount);
      section?.sentences.forEach((sentence, position) => {
        expect(sentence.index).toBe(position);
        expectCleanSentenceText(sentence.text, `${bookId}/${meta.id}#${position}`);
        expect(sentence.blanks.length).toBeLessThanOrEqual(3);
        expect(sentence.audio.startsWith(`audio/${meta.id}/`)).toBe(true);
        expect(hasAudio(bookId, sentence.audio)).toBe(true);
        let prevEnd = -1;
        const sortedBlanks = [...sentence.blanks].sort((a, b) => a.charStart - b.charStart);
        for (const blank of sortedBlanks) {
          expect(ids.has(blank.id)).toBe(false);
          ids.add(blank.id);
          expect(blank.charStart).toBeGreaterThanOrEqual(prevEnd);
          prevEnd = blank.charEnd;
          const slice = sentence.text.slice(blank.charStart, blank.charEnd);
          expect([blank.answer, ...blank.accepted]).toContain(slice);
          expect(/^[A-D]$/.test(blank.answer)).toBe(false);
          expect(blank.kind).toBe("frequent");
          expect(blank.questionNo).toBeNull();
        }
      });
    }
  });
});
