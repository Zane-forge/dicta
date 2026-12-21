import { toHalfWidth } from "../judge/normalize";
import { samePureNumber } from "../judge/numbers";
import type { ShadowingEvaluation, ShadowingGrade, ShadowingWordResult } from "./types";

export const SHADOWING_GRADE_RANK: Readonly<Record<ShadowingGrade, number>> = {
  A: 4,
  B: 3,
  C: 2,
  D: 1,
};

/**
 * 常见英语缩略语展开表：仅用于比对，避免原句 "don't" 与识别结果 "do not" 互相误判。
 */
const CONTRACTIONS: Readonly<Record<string, readonly string[]>> = {
  "i'm": ["i", "am"],
  "you're": ["you", "are"],
  "we're": ["we", "are"],
  "they're": ["they", "are"],
  "he's": ["he", "is"],
  "she's": ["she", "is"],
  "it's": ["it", "is"],
  "that's": ["that", "is"],
  "there's": ["there", "is"],
  "here's": ["here", "is"],
  "what's": ["what", "is"],
  "who's": ["who", "is"],
  "let's": ["let", "us"],
  "i've": ["i", "have"],
  "you've": ["you", "have"],
  "we've": ["we", "have"],
  "they've": ["they", "have"],
  "i'll": ["i", "will"],
  "you'll": ["you", "will"],
  "he'll": ["he", "will"],
  "she'll": ["she", "will"],
  "it'll": ["it", "will"],
  "we'll": ["we", "will"],
  "they'll": ["they", "will"],
  "i'd": ["i", "would"],
  "you'd": ["you", "would"],
  "he'd": ["he", "would"],
  "she'd": ["she", "would"],
  "we'd": ["we", "would"],
  "they'd": ["they", "would"],
  "isn't": ["is", "not"],
  "aren't": ["are", "not"],
  "wasn't": ["was", "not"],
  "weren't": ["were", "not"],
  "don't": ["do", "not"],
  "doesn't": ["does", "not"],
  "didn't": ["did", "not"],
  "can't": ["cannot"],
  "couldn't": ["could", "not"],
  "won't": ["will", "not"],
  "wouldn't": ["would", "not"],
  "shouldn't": ["should", "not"],
  "haven't": ["have", "not"],
  "hasn't": ["has", "not"],
  "hadn't": ["had", "not"],
  "mustn't": ["must", "not"],
};

interface DisplayToken {
  text: string;
  normalized: string;
  /** 展开后的比对子词（多数词为 1 个，缩略语如 don't 为 2 个）。 */
  parts: readonly string[];
}

interface FlatToken {
  normalized: string;
  displayIndex: number;
}

const WORD_RE = /[A-Za-z0-9]+(?:['’][A-Za-z0-9]+)*/g;

function normalizeApostrophe(raw: string): string {
  return toHalfWidth(raw).replace(/[’‘＇`]/g, "'");
}

function expandNormalized(normalized: string): readonly string[] {
  if (normalized === "cannot") return ["can", "not"];
  const hit = Object.hasOwn(CONTRACTIONS, normalized) ? CONTRACTIONS[normalized] : undefined;
  if (!hit) return [normalized];
  if (hit.length === 1 && hit[0] === "cannot") return ["can", "not"];
  return hit;
}

export function tokenizeShadowingText(raw: string): DisplayToken[] {
  const cleaned = normalizeApostrophe(raw);
  const tokens: DisplayToken[] = [];
  const matches = cleaned.matchAll(WORD_RE);
  for (const match of matches) {
    const text = match[0];
    if (!text) continue;
    const normalized = text.toLowerCase();
    tokens.push({
      text,
      normalized,
      parts: expandNormalized(normalized),
    });
  }
  return tokens;
}

function flattenTokens(tokens: readonly DisplayToken[]): FlatToken[] {
  const out: FlatToken[] = [];
  for (let i = 0; i < tokens.length; i += 1) {
    const token = tokens[i];
    if (!token) continue;
    for (const part of token.parts) {
      out.push({ normalized: part, displayIndex: i });
    }
  }
  return out;
}

function tokensEqual(expected: string, spoken: string): boolean {
  if (expected === spoken) return true;
  return samePureNumber(expected, spoken);
}

/**
 * A/B/C/D 四档规则：
 * - 读对比例 > 80%：A（绿）
 * - 55% <= 比例 <= 80%：B（黄）
 * - 30% <= 比例 < 55%：C（黑 / 夜间浅灰）
 * - 比例 < 30%：D（红）
 */
export function gradeFromRatio(ratio: number): ShadowingGrade {
  if (!Number.isFinite(ratio) || ratio < 0.3) return "D";
  if (ratio > 0.8) return "A";
  if (ratio >= 0.55) return "B";
  return "C";
}

type Op = "match" | "sub" | "del" | "ins";

interface FlatAlignment {
  status: "ok" | "wrong" | "missing";
  spoken?: string;
}

function alignFlat(
  expected: readonly FlatToken[],
  spoken: readonly FlatToken[],
): { aligned: FlatAlignment[]; extraWords: string[] } {
  const m = expected.length;
  const n = spoken.length;
  const cols = n + 1;

  const dp = new Int32Array((m + 1) * cols);
  const back = new Uint8Array((m + 1) * cols); // 0=match, 1=sub, 2=del, 3=ins

  for (let i = 1; i <= m; i += 1) {
    dp[i * cols] = i;
    back[i * cols] = 2;
  }
  for (let j = 1; j <= n; j += 1) {
    dp[j] = j;
    back[j] = 3;
  }

  for (let i = 1; i <= m; i += 1) {
    const exp = expected[i - 1]!.normalized;
    for (let j = 1; j <= n; j += 1) {
      const spk = spoken[j - 1]!.normalized;
      const isMatch = tokensEqual(exp, spk);
      const diagCost = dp[(i - 1) * cols + (j - 1)]! + (isMatch ? 0 : 1);
      const delCost = dp[(i - 1) * cols + j]! + 1;
      const insCost = dp[i * cols + (j - 1)]! + 1;

      let best = diagCost;
      let opCode = isMatch ? 0 : 1;
      if (delCost < best) {
        best = delCost;
        opCode = 2;
      }
      if (insCost < best) {
        best = insCost;
        opCode = 3;
      }
      dp[i * cols + j] = best;
      back[i * cols + j] = opCode;
    }
  }

  const ops: { op: Op; i: number; j: number }[] = [];
  let i = m;
  let j = n;
  while (i > 0 || j > 0) {
    const code = back[i * cols + j] ?? 0;
    if (i > 0 && j > 0 && (code === 0 || code === 1)) {
      ops.push({ op: code === 0 ? "match" : "sub", i: i - 1, j: j - 1 });
      i -= 1;
      j -= 1;
    } else if (i > 0 && (code === 2 || j === 0)) {
      ops.push({ op: "del", i: i - 1, j: -1 });
      i -= 1;
    } else {
      ops.push({ op: "ins", i: -1, j: j - 1 });
      j -= 1;
    }
  }
  ops.reverse();

  const aligned: FlatAlignment[] = new Array(m);
  const extraWords: string[] = [];
  for (const step of ops) {
    if (step.op === "match") {
      aligned[step.i] = { status: "ok" };
    } else if (step.op === "sub") {
      aligned[step.i] = { status: "wrong", spoken: spoken[step.j]?.normalized };
    } else if (step.op === "del") {
      aligned[step.i] = { status: "missing" };
    } else {
      const extra = spoken[step.j]?.normalized;
      if (extra) extraWords.push(extra);
    }
  }

  return { aligned, extraWords };
}

export function evaluateShadowing(expectedText: string, recognizedText: string): ShadowingEvaluation {
  const expectedDisplay = tokenizeShadowingText(expectedText);
  const spokenDisplay = tokenizeShadowingText(recognizedText);

  if (expectedDisplay.length === 0) {
    return {
      grade: "D",
      score: 0,
      matchedCount: 0,
      totalCount: 0,
      expectedText,
      recognizedText,
      words: [],
      extraWords: spokenDisplay.map((t) => t.normalized),
    };
  }

  const expectedFlat = flattenTokens(expectedDisplay);
  const spokenFlat = flattenTokens(spokenDisplay);
  const { aligned, extraWords } = alignFlat(expectedFlat, spokenFlat);

  // 将展开后的子词对齐结果聚合回原句的每个展示词
  const perDisplay: FlatAlignment[][] = expectedDisplay.map(() => []);
  for (let idx = 0; idx < expectedFlat.length; idx += 1) {
    const dIdx = expectedFlat[idx]!.displayIndex;
    const item = aligned[idx] ?? { status: "missing" };
    perDisplay[dIdx]!.push(item);
  }

  const words: ShadowingWordResult[] = [];
  let matchedCount = 0;

  for (let dIdx = 0; dIdx < expectedDisplay.length; dIdx += 1) {
    const token = expectedDisplay[dIdx]!;
    const parts = perDisplay[dIdx]!;
    const allOk = parts.length > 0 && parts.every((p) => p.status === "ok");
    if (allOk) {
      matchedCount += 1;
      words.push({
        text: token.text,
        normalized: token.normalized,
        status: "ok",
      });
      continue;
    }
    const wrongParts = parts.filter((p) => p.status === "wrong" && p.spoken);
    if (wrongParts.length > 0) {
      words.push({
        text: token.text,
        normalized: token.normalized,
        status: "wrong",
        spoken: wrongParts.map((p) => p.spoken).join(" "),
      });
    } else {
      words.push({
        text: token.text,
        normalized: token.normalized,
        status: "missing",
      });
    }
  }

  const totalCount = expectedDisplay.length;
  const ratio = matchedCount / totalCount;
  const score = Math.round(ratio * 100);
  const grade = gradeFromRatio(ratio);

  return {
    grade,
    score,
    matchedCount,
    totalCount,
    expectedText,
    recognizedText,
    words,
    extraWords,
  };
}
