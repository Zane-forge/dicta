import { EXAM_STORAGE_KEY } from "../config";
import type { VisualModeStorage } from "./visualMode";

export const EXAM_IDS = ["ielts", "cet4", "cet6"] as const;
export type ExamId = (typeof EXAM_IDS)[number];

export const CET_MATERIAL_TYPES = ["news", "conversation", "passage", "lecture"] as const;
export type CetMaterialType = (typeof CET_MATERIAL_TYPES)[number];

export function isExamId(value: unknown): value is ExamId {
  return typeof value === "string" && (EXAM_IDS as readonly string[]).includes(value);
}

export function isCetMaterialType(value: unknown): value is CetMaterialType {
  return typeof value === "string" && (CET_MATERIAL_TYPES as readonly string[]).includes(value);
}

export function isCetExam(exam: ExamId): boolean {
  return exam === "cet4" || exam === "cet6";
}

export function examOfBookId(bookId: string, explicit?: ExamId): ExamId {
  if (explicit && isExamId(explicit)) return explicit;
  if (/^cet4/i.test(bookId)) return "cet4";
  if (/^cet6/i.test(bookId)) return "cet6";
  return "ielts";
}

export interface BookMetaLike {
  bookId?: string;
  bookNumber?: number;
  exam?: ExamId;
  year?: number;
  month?: number;
  variant?: number;
}

export function parseCetBookMeta(meta: BookMetaLike): { exam: "cet4" | "cet6"; year: number; month: number } | null {
  const exam = meta.bookId ? examOfBookId(meta.bookId, meta.exam) : (meta.exam ?? "ielts");
  if (exam !== "cet4" && exam !== "cet6") return null;

  if (
    typeof meta.year === "number" &&
    Number.isInteger(meta.year) &&
    typeof meta.month === "number" &&
    Number.isInteger(meta.month)
  ) {
    return { exam, year: meta.year, month: meta.month };
  }

  if (meta.bookId) {
    const match = /^cet([46])y(\d{4})(\d{2})$/i.exec(meta.bookId);
    if (match) {
      return {
        exam: match[1] === "6" ? "cet6" : "cet4",
        year: Number(match[2]),
        month: Number(match[3]),
      };
    }
  }

  if (typeof meta.bookNumber === "number" && meta.bookNumber >= 199001 && meta.bookNumber <= 299912) {
    const year = Math.floor(meta.bookNumber / 100);
    const month = meta.bookNumber % 100;
    if (month >= 1 && month <= 12) {
      return { exam, year, month };
    }
  }
  return null;
}

export function examShortLabel(exam: ExamId): string {
  if (exam === "cet4") return "四级";
  if (exam === "cet6") return "六级";
  return "雅思";
}

export function cetSectionLetter(partOrSection: number): string {
  if (partOrSection === 1) return "A";
  if (partOrSection === 2) return "B";
  if (partOrSection === 3) return "C";
  return String(partOrSection);
}

export function cetMaterialLabel(materialType: CetMaterialType): string {
  if (materialType === "news") return "短篇新闻";
  if (materialType === "conversation") return "长对话";
  if (materialType === "passage") return "听力篇章";
  return "讲座与报道";
}

export function cetMaterialForPart(exam: "cet4" | "cet6", part: number): CetMaterialType | null {
  if (exam === "cet4") {
    if (part === 1) return "news";
    if (part === 2) return "conversation";
    if (part === 3) return "passage";
    return null;
  }
  if (part === 1) return "conversation";
  if (part === 2) return "passage";
  if (part === 3) return "lecture";
  return null;
}

export function cetPartTitle(exam: "cet4" | "cet6", part: number, materialType?: CetMaterialType): string {
  const letter = cetSectionLetter(part);
  const resolved = materialType ?? cetMaterialForPart(exam, part);
  return resolved ? `Section ${letter} · ${cetMaterialLabel(resolved)}` : `Section ${letter}`;
}

export function formatBookTitle(meta: BookMetaLike): string {
  const cet = parseCetBookMeta(meta);
  if (cet) {
    return `${cet.year} 年 ${cet.month} 月${examShortLabel(cet.exam)}`;
  }
  return `剑桥雅思 ${meta.bookNumber ?? ""}`.trim();
}

export function formatShortBookTitle(meta: BookMetaLike): string {
  const cet = parseCetBookMeta(meta);
  if (cet) {
    return `${cet.year} 年 ${cet.month} 月${examShortLabel(cet.exam)}`;
  }
  return `剑雅 ${meta.bookNumber ?? ""}`.trim();
}

export function formatTestLabel(meta: BookMetaLike, test: number): string {
  const exam = meta.bookId ? examOfBookId(meta.bookId, meta.exam) : (meta.exam ?? "ielts");
  if (isCetExam(exam)) return `第 ${test} 套`;
  return `Test ${test}`;
}

export function formatPartLabel(meta: BookMetaLike, part: number, materialType?: CetMaterialType): string {
  const exam = meta.bookId ? examOfBookId(meta.bookId, meta.exam) : (meta.exam ?? "ielts");
  if (exam === "cet4" || exam === "cet6") {
    return cetPartTitle(exam, part, materialType);
  }
  return `Part ${part}`;
}

export function formatTestPartLabel(meta: BookMetaLike, test: number, part: number): string {
  const exam = meta.bookId ? examOfBookId(meta.bookId, meta.exam) : (meta.exam ?? "ielts");
  if (exam === "cet4" || exam === "cet6") {
    return `第 ${test} 套 · Section ${cetSectionLetter(part)}`;
  }
  return `Test ${test} · Part ${part}`;
}

export function formatSectionHeadingForBook(meta: BookMetaLike, test: number, section: number): string {
  const exam = meta.bookId ? examOfBookId(meta.bookId, meta.exam) : (meta.exam ?? "ielts");
  if (exam === "cet4" || exam === "cet6") {
    return `第 ${test} 套 · Section ${cetSectionLetter(section)}`;
  }
  return `Test ${test} · Section ${section}`;
}

export function formatPaperOriginLabel(
  meta: BookMetaLike,
  test: number,
  part: number,
  questionText: string | number,
): string {
  const exam = meta.bookId ? examOfBookId(meta.bookId, meta.exam) : (meta.exam ?? "ielts");
  if (exam === "cet4" || exam === "cet6") {
    return `${formatShortBookTitle(meta)} · 第 ${test} 套 · Section ${cetSectionLetter(part)} · 第 ${questionText} 题`;
  }
  return `${formatShortBookTitle(meta)} · Test ${test} · Part ${part} · 第 ${questionText} 题`;
}

export function formatCompactPaperOriginLabel(
  meta: BookMetaLike,
  test: number,
  part: number,
  questionText: string | number,
): string {
  const cet = parseCetBookMeta(meta);
  if (cet) {
    const mm = String(cet.month).padStart(2, "0");
    return `${cet.year}.${mm} ${examShortLabel(cet.exam)} · 套${test} · Sec ${cetSectionLetter(part)} · 第 ${questionText} 题`;
  }
  return formatPaperOriginLabel(meta, test, part, questionText);
}

export function formatIntensiveOriginLabel(
  meta: BookMetaLike,
  test: number,
  section: number,
  sentenceNumber: number,
): string {
  const exam = meta.bookId ? examOfBookId(meta.bookId, meta.exam) : (meta.exam ?? "ielts");
  if (exam === "cet4" || exam === "cet6") {
    return `${formatShortBookTitle(meta)} · 第 ${test} 套 · Section ${cetSectionLetter(section)} · 第 ${sentenceNumber} 句`;
  }
  return `${formatShortBookTitle(meta)} · Test ${test} · 第 ${sentenceNumber} 句`;
}

export function bookSearchKeywords(meta: BookMetaLike, test?: number, partOrSection?: number): string[] {
  const cet = parseCetBookMeta(meta);
  const out: string[] = [];
  if (meta.bookId) out.push(meta.bookId);
  if (cet) {
    out.push(
      cet.exam,
      examShortLabel(cet.exam),
      `${cet.year}`,
      `${cet.year}年${cet.month}月`,
      `${cet.year} 年 ${cet.month} 月${examShortLabel(cet.exam)}`,
    );
    if (test !== undefined) out.push(`第 ${test} 套`, `第${test}套`);
    if (partOrSection !== undefined) {
      out.push(`section ${cetSectionLetter(partOrSection)}`, `part ${partOrSection}`);
      const mat = cetMaterialForPart(cet.exam, partOrSection);
      if (mat) out.push(cetMaterialLabel(mat));
    }
  } else {
    out.push("ielts", "雅思", `剑雅 ${meta.bookNumber ?? ""}`, `剑桥雅思 ${meta.bookNumber ?? ""}`);
    if (test !== undefined) out.push(`test ${test}`);
    if (partOrSection !== undefined) out.push(`section ${partOrSection}`, `part ${partOrSection}`);
  }
  return out;
}

function browserStorage(): VisualModeStorage | null {
  try {
    if (typeof localStorage === "undefined") return null;
    return localStorage;
  } catch {
    return null;
  }
}

export function readExam(storage: VisualModeStorage | null = browserStorage()): ExamId {
  if (!storage) return "ielts";
  try {
    const raw = storage.getItem(EXAM_STORAGE_KEY);
    return isExamId(raw) ? raw : "ielts";
  } catch {
    return "ielts";
  }
}

export function writeExam(exam: ExamId, storage: VisualModeStorage | null = browserStorage()): void {
  if (!storage) return;
  try {
    storage.setItem(EXAM_STORAGE_KEY, exam);
  } catch {
    /* ignore storage errors */
  }
}
