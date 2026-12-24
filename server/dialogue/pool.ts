import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { ExamId } from "../../src/lib/exam.ts";
import type { LearningSnapshot } from "../../src/lib/sync/snapshot.ts";
import { wordKey } from "../../src/lib/notebook/model.ts";
import type { SourceSentenceInfo, WrongWordCandidate } from "./types.ts";

const sectionTextCache = new Map<string, Map<number, string>>();

function loadSectionSentences(contentDir: string, bookId: string, sectionId: string): Map<number, string> {
  const key = `${contentDir}:${bookId}:${sectionId}`;
  const cached = sectionTextCache.get(key);
  if (cached) return cached;
  const map = new Map<number, string>();
  const filePath = join(contentDir, bookId, `${sectionId}.json`);
  if (/^[a-z0-9_-]+$/i.test(bookId) && /^[a-z0-9_-]+$/i.test(sectionId) && existsSync(filePath)) {
    try {
      const parsed = JSON.parse(readFileSync(filePath, "utf8")) as { sentences?: { index?: number; text?: string }[] };
      if (Array.isArray(parsed.sentences)) {
        parsed.sentences.forEach((s, idx) => {
          if (typeof s?.text === "string") map.set(typeof s.index === "number" ? s.index : idx, s.text);
        });
      }
    } catch {
      /* ignore malformed content file */
    }
  }
  sectionTextCache.set(key, map);
  return map;
}

export function buildSourceIndexForSnapshot(
  contentDir: string,
  snapshot: LearningSnapshot,
): Map<string, SourceSentenceInfo> {
  const index = new Map<string, SourceSentenceInfo>();
  for (const entry of snapshot.notebook.entries) {
    if (entry.kind !== "wrong") continue;
    const sentences = loadSectionSentences(contentDir, entry.bookId, entry.sectionId);
    const originalSentence = sentences.get(entry.sentenceIndex);
    if (originalSentence) index.set(entry.id, { originalSentence });
  }
  return index;
}

export function examOfBookId(bookId: string, explicit?: ExamId): ExamId {
  if (explicit === "ielts" || explicit === "cet4" || explicit === "cet6") return explicit;
  if (/^cet4/i.test(bookId)) return "cet4";
  if (/^cet6/i.test(bookId)) return "cet6";
  return "ielts";
}
function merge(pool: Map<string,WrongWordCandidate>, answer: string, source: string, latestAt: string, originalSentence?: string) {
  answer = answer.trim().replace(/\s+/g, " ");
  if (answer.length < 2 || answer.length > 48 || answer.split(" ").length > 4 ||
      !/^[A-Za-z]+(?:[ '’-][A-Za-z]+)*$/.test(answer)) return;
  const key = wordKey(answer);
  const old = pool.get(key);
  const sources = [...new Set([...(old?.sources ?? []), source])];
  if (old && Date.parse(old.latestAt!) > Date.parse(latestAt)) {
    old.sources = sources;
  } else pool.set(key, {wordKey:key, answer, latestAt, sources, originalSentence});
}
// The selected exam only chooses the listening style. Any wrong word in the notebook can be drawn.
export function extractEligibleWrongWords(snapshot: LearningSnapshot, sourceIndex?: ReadonlyMap<string, SourceSentenceInfo>): WrongWordCandidate[] {
  const pool = new Map<string,WrongWordCandidate>();
  for (const [source, entries] of [["notebook",snapshot.notebook.entries],["paper",snapshot.notebookLinks.words]] as const)
    for (const entry of entries)
      if (entry.kind === "wrong")
        merge(pool,entry.answer,source,entry.createdAt,sourceIndex?.get(entry.id)?.originalSentence);
  return [...pool.values()];
}
/** Returns exams in which the user has recorded at least one wrong word (ordered deterministically). */
export function detectActiveExamsForSnapshot(snapshot: LearningSnapshot): ExamId[] {
  const active = new Set<ExamId>();
  for (const entry of snapshot.notebook.entries) {
    if (entry.kind === "wrong") active.add(examOfBookId(entry.bookId));
  }
  for (const entry of snapshot.notebookLinks.words) {
    if (entry.kind === "wrong") active.add(examOfBookId(entry.bookId));
  }
  return (["ielts", "cet4", "cet6"] as const).filter((exam) => active.has(exam));
}
/** Infers the user's most recently active exam from learning sync timestamps, falling back to active wrong-word exams. */
export function detectLatestExamForSnapshot(snapshot: LearningSnapshot): ExamId | null {
  let latestExam: ExamId | null = null;
  let latestTs = -1;
  const consider = (exam: ExamId, iso?: string) => {
    const ts = iso ? Date.parse(iso) : Number.NaN;
    if (!Number.isNaN(ts) && ts >= latestTs) {
      latestTs = ts;
      latestExam = exam;
    } else if (latestExam === null) {
      latestExam = exam;
    }
  };
  for (const entry of snapshot.notebook.entries) {
    if (entry.kind === "wrong") consider(examOfBookId(entry.bookId), entry.createdAt);
  }
  for (const entry of snapshot.notebookLinks.words) {
    if (entry.kind === "wrong") consider(examOfBookId(entry.bookId), entry.createdAt);
  }
  for (const [key, meta] of Object.entries(snapshot.meta.sections ?? {})) {
    const bookId = key.split(":")[0] ?? "";
    if (bookId) consider(examOfBookId(bookId), meta?.updatedAt);
  }
  return latestExam;
}
export function loadFixturePoolFromDisk(contentDir: string, exam: ExamId): WrongWordCandidate[] {
  const pool = new Map<string,WrongWordCandidate>();
  for (const dir of readdirSync(contentDir,{withFileTypes:true}).sort((a,b)=>a.name.localeCompare(b.name))) {
    if (!dir.isDirectory() || !dir.name.startsWith(exam === "ielts" ? "cam" : exam)) continue;
    const path = join(contentDir,dir.name);
    const pattern = exam === "cet4" ? /^t\d+s2\.json$/ : /^t\d+s1\.json$/;
    for (const file of readdirSync(path).sort().filter(f=>pattern.test(f))) {
      const section = JSON.parse(readFileSync(join(path,file),"utf8"));
      for (const sentence of section.sentences) for (const blank of sentence.blanks)
        merge(pool,blank.answer,dir.name+"/"+file,"",sentence.text);
    }
  }
  return [...pool.values()];
}
