const ALNUM = /[a-z0-9]/;
const TRAILING_PUNCTUATION = /[.,。，]+$/u;

/** 全角数字、字母、空格转半角。其他全角符号按 PRD 单独处理。 */
export function toHalfWidth(raw: string): string {
  let out = "";
  for (const ch of raw) {
    const code = ch.codePointAt(0) ?? 0;
    if (code === 0x3000) {
      out += " ";
      continue;
    }
    const isFullWidthDigit = code >= 0xff10 && code <= 0xff19;
    const isFullWidthUpper = code >= 0xff21 && code <= 0xff3a;
    const isFullWidthLower = code >= 0xff41 && code <= 0xff5a;
    if (isFullWidthDigit || isFullWidthUpper || isFullWidthLower) {
      out += String.fromCodePoint(code - 0xfee0);
      continue;
    }
    out += ch;
  }
  return out;
}

export function normalizeAnswer(raw: string): string {
  const half = toHalfWidth(raw).replace(/：/g, ":").replace(/[’‘＇]/g, "'");
  const collapsed = half.replace(/\s+/g, " ").trim().toLowerCase();
  return collapsed.replace(TRAILING_PUNCTUATION, "").trim();
}

function isJoiner(value: string, index: number): boolean {
  const ch = value[index];
  if (ch !== "-") return false;
  return ALNUM.test(value[index - 1] ?? "") && ALNUM.test(value[index + 1] ?? "");
}

/** 空格一律断开；连字符只在字母或数字之间断开，避免把负号当成短语分隔。 */
export function phraseWords(value: string): string[] {
  const words: string[] = [];
  let current = "";
  for (let i = 0; i < value.length; i += 1) {
    const ch = value[i] ?? "";
    if (ch === " " || isJoiner(value, i)) {
      if (current.length > 0) words.push(current);
      current = "";
      continue;
    }
    current += ch;
  }
  if (current.length > 0) words.push(current);
  return words;
}

/** 去掉词与词之间的空格、连字符，用来量字母差。词内部的错误断开不会因此被当成对。 */
export function foldSeparators(value: string): string {
  let out = "";
  for (let i = 0; i < value.length; i += 1) {
    const ch = value[i] ?? "";
    if (ch === " " || isJoiner(value, i)) continue;
    out += ch;
  }
  return out;
}

/**
 * 空格和连字符可以不写，但连字符两边的单词必须逐词拼对。
 * 所以 well-maintained 接受 well maintained / wellmaintained，不接受 well-mantained。
 */
export function matchesPhrase(input: string, answer: string): boolean {
  const words = phraseWords(answer);
  if (words.length === 0) return input.length === 0;
  let index = 0;
  for (let w = 0; w < words.length; w += 1) {
    const word = words[w] ?? "";
    if (input.slice(index, index + word.length) !== word) return false;
    index += word.length;
    if (w < words.length - 1) {
      while (index < input.length && (input[index] === " " || input[index] === "-")) index += 1;
    }
  }
  return index === input.length;
}
