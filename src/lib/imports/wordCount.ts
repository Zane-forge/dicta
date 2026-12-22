export const IMPORT_MIN_WORDS = 80;
export const IMPORT_MAX_WORDS = 450;
export const IMPORT_MAX_IMAGES = 3;
export const IMPORT_WORDS_PER_MINUTE = 150;

const ENGLISH_WORD_RE = /[A-Za-z]+(?:[’'-][A-Za-z]+)*/g;

export function countEnglishWords(text: string): number {
  const matches = text.match(ENGLISH_WORD_RE);
  return matches ? matches.length : 0;
}

export function estimateImportAudioSeconds(wordCount: number): number {
  if (wordCount <= 0) return 0;
  return Math.max(1, Math.round((wordCount / IMPORT_WORDS_PER_MINUTE) * 60));
}

export type ImportTextValidation =
  | { ok: true; reason: "ok"; wordCount: number; diff: 0 }
  | { ok: false; reason: "empty"; wordCount: 0; diff: 0 }
  | { ok: false; reason: "too_short"; wordCount: number; diff: number }
  | { ok: false; reason: "too_long"; wordCount: number; diff: number };

export function validateImportText(text: string): ImportTextValidation {
  const wordCount = countEnglishWords(text);
  if (wordCount === 0) {
    return { ok: false, reason: "empty", wordCount: 0, diff: 0 };
  }
  if (wordCount < IMPORT_MIN_WORDS) {
    return { ok: false, reason: "too_short", wordCount, diff: IMPORT_MIN_WORDS - wordCount };
  }
  if (wordCount > IMPORT_MAX_WORDS) {
    return { ok: false, reason: "too_long", wordCount, diff: wordCount - IMPORT_MAX_WORDS };
  }
  return { ok: true, reason: "ok", wordCount, diff: 0 };
}
