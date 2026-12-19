import { SPELLING_MAX_DISTANCE, SPELLING_MIN_LETTERS } from "../../config";
import { levenshtein } from "./distance";
import { foldSeparators, phraseWords } from "./normalize";
import type { ErrorType } from "./types";

function differsByPlural(a: string, b: string): boolean {
  return isPluralForm(a, b) || isPluralForm(b, a);
}

function isPluralForm(singular: string, plural: string): boolean {
  if (singular.length === 0 || plural.length === 0) return false;
  if (plural === `${singular}s` || plural === `${singular}es`) return true;
  return singular.endsWith("y") && plural === `${singular.slice(0, -1)}ies`;
}

function isPluralVariant(input: string, answer: string): boolean {
  if (differsByPlural(input, answer)) return true;
  return differsByPlural(foldSeparators(input), foldSeparators(answer));
}

function isSubsequence(shorter: readonly string[], longer: readonly string[]): boolean {
  let index = 0;
  for (const word of longer) {
    if (index < shorter.length && word === shorter[index]) index += 1;
  }
  return index === shorter.length;
}

function isWordCountMismatch(input: string, answer: string): boolean {
  const left = phraseWords(input);
  const right = phraseWords(answer);
  if (left.length === right.length || left.length === 0 || right.length === 0) return false;
  const shorter = left.length < right.length ? left : right;
  const longer = left.length < right.length ? right : left;
  return isSubsequence(shorter, longer);
}

function letterCount(value: string): number {
  return foldSeparators(value).replace(/[^a-z]/g, "").length;
}

function isSpellingVariant(input: string, answer: string): boolean {
  // take up → take 的编辑距离是 2，但例子规定这是漏词，不能先被拼写抢走。
  if (isWordCountMismatch(input, answer)) return false;
  if (letterCount(answer) < SPELLING_MIN_LETTERS) return false;
  const distance = levenshtein(foldSeparators(input), foldSeparators(answer));
  return distance >= 1 && distance <= SPELLING_MAX_DISTANCE;
}

export function classifyError(input: string, candidates: readonly string[]): ErrorType {
  if (input.length === 0) return "empty";
  if (candidates.some((candidate) => isPluralVariant(input, candidate))) return "plural";
  if (candidates.some((candidate) => isSpellingVariant(input, candidate))) return "spelling";
  if (candidates.some((candidate) => isWordCountMismatch(input, candidate))) return "wordCount";
  return "misheard";
}
