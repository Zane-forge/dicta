import { SHADOWING_GRADE_RANK } from "./evaluate";
import type {
  ShadowingGrade,
  ShadowingSectionProgress,
  ShadowingSentenceRecord,
  ShadowingStore,
} from "./types";

const BLOCKED_KEYS = new Set(["__proto__", "constructor", "prototype"]);
const VALID_GRADES = new Set<ShadowingGrade>(["A", "B", "C", "D"]);
const ISO_LIKE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isGrade(value: unknown): value is ShadowingGrade {
  return typeof value === "string" && VALID_GRADES.has(value as ShadowingGrade);
}

function isScore(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= 100;
}

function isIsoString(value: unknown): value is string {
  return typeof value === "string" && ISO_LIKE.test(value) && !Number.isNaN(Date.parse(value));
}

export function emptyShadowingStore(): ShadowingStore {
  return { version: 1, sections: {} };
}

export function parseShadowingStore(value: unknown): ShadowingStore | null {
  if (!isRecord(value) || value.version !== 1 || !isRecord(value.sections)) return null;

  const sections: Record<string, ShadowingSectionProgress> = {};
  for (const [sectionKey, rawSection] of Object.entries(value.sections)) {
    if (BLOCKED_KEYS.has(sectionKey) || !sectionKey || !isRecord(rawSection)) continue;
    if (!isRecord(rawSection.sentences) || !isIsoString(rawSection.updatedAt)) continue;

    const sentences: Record<string, ShadowingSentenceRecord> = {};
    for (const [sentenceKey, rawSentence] of Object.entries(rawSection.sentences)) {
      if (BLOCKED_KEYS.has(sentenceKey) || !/^\d+$/.test(sentenceKey) || !isRecord(rawSentence)) continue;
      const sentenceIndex = Number(sentenceKey);
      if (
        !Number.isSafeInteger(sentenceIndex) ||
        sentenceIndex < 0 ||
        rawSentence.sentenceIndex !== sentenceIndex ||
        !isGrade(rawSentence.bestGrade) ||
        !isScore(rawSentence.bestScore) ||
        !isGrade(rawSentence.lastGrade) ||
        !isScore(rawSentence.lastScore) ||
        typeof rawSentence.attempts !== "number" ||
        !Number.isInteger(rawSentence.attempts) ||
        rawSentence.attempts < 1 ||
        !isIsoString(rawSentence.updatedAt)
      ) {
        continue;
      }
      sentences[sentenceKey] = {
        sentenceIndex,
        bestGrade: rawSentence.bestGrade,
        bestScore: rawSentence.bestScore,
        lastGrade: rawSentence.lastGrade,
        lastScore: rawSentence.lastScore,
        attempts: rawSentence.attempts,
        updatedAt: rawSentence.updatedAt,
      };
    }

    if (Object.keys(sentences).length > 0) {
      sections[sectionKey] = {
        sentences,
        updatedAt: rawSection.updatedAt,
      };
    }
  }

  return { version: 1, sections };
}

export function pickBetterGrade(a: ShadowingGrade, b: ShadowingGrade): ShadowingGrade {
  return SHADOWING_GRADE_RANK[a] >= SHADOWING_GRADE_RANK[b] ? a : b;
}

export function recordShadowingAttempt(
  store: ShadowingStore,
  sectionKey: string,
  sentenceIndex: number,
  grade: ShadowingGrade,
  score: number,
  nowIso: string,
): ShadowingStore {
  const existingSection = store.sections[sectionKey];
  const key = String(sentenceIndex);
  const prev = existingSection?.sentences[key];

  const nextSentence: ShadowingSentenceRecord = prev
    ? {
        sentenceIndex,
        bestGrade: pickBetterGrade(prev.bestGrade, grade),
        bestScore: Math.max(prev.bestScore, score),
        lastGrade: grade,
        lastScore: score,
        attempts: prev.attempts + 1,
        updatedAt: nowIso,
      }
    : {
        sentenceIndex,
        bestGrade: grade,
        bestScore: score,
        lastGrade: grade,
        lastScore: score,
        attempts: 1,
        updatedAt: nowIso,
      };

  return {
    version: 1,
    sections: {
      ...store.sections,
      [sectionKey]: {
        sentences: {
          ...(existingSection?.sentences ?? {}),
          [key]: nextSentence,
        },
        updatedAt: nowIso,
      },
    },
  };
}

export function mergeShadowingStores(local: ShadowingStore, remote: ShadowingStore): ShadowingStore {
  const keys = new Set([...Object.keys(local.sections), ...Object.keys(remote.sections)]);
  const mergedSections: Record<string, ShadowingSectionProgress> = {};

  for (const sectionKey of keys) {
    const left = local.sections[sectionKey];
    const right = remote.sections[sectionKey];
    if (!left && right) {
      mergedSections[sectionKey] = right;
      continue;
    }
    if (left && !right) {
      mergedSections[sectionKey] = left;
      continue;
    }
    if (!left || !right) continue;

    const sentenceKeys = new Set([...Object.keys(left.sentences), ...Object.keys(right.sentences)]);
    const mergedSentences: Record<string, ShadowingSentenceRecord> = {};
    let latestUpdatedAt = left.updatedAt >= right.updatedAt ? left.updatedAt : right.updatedAt;

    for (const sKey of sentenceKeys) {
      const a = left.sentences[sKey];
      const b = right.sentences[sKey];
      if (!a && b) {
        mergedSentences[sKey] = b;
        continue;
      }
      if (a && !b) {
        mergedSentences[sKey] = a;
        continue;
      }
      if (!a || !b) continue;

      const newer = a.updatedAt >= b.updatedAt ? a : b;
      if (newer.updatedAt > latestUpdatedAt) latestUpdatedAt = newer.updatedAt;
      mergedSentences[sKey] = {
        sentenceIndex: a.sentenceIndex,
        bestGrade: pickBetterGrade(a.bestGrade, b.bestGrade),
        bestScore: Math.max(a.bestScore, b.bestScore),
        lastGrade: newer.lastGrade,
        lastScore: newer.lastScore,
        attempts: Math.max(a.attempts, b.attempts),
        updatedAt: newer.updatedAt,
      };
    }

    mergedSections[sectionKey] = {
      sentences: mergedSentences,
      updatedAt: latestUpdatedAt,
    };
  }

  return { version: 1, sections: mergedSections };
}
