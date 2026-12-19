const ONES: Readonly<Record<string, number>> = {
  zero: 0,
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  eleven: 11,
  twelve: 12,
  thirteen: 13,
  fourteen: 14,
  fifteen: 15,
  sixteen: 16,
  seventeen: 17,
  eighteen: 18,
  nineteen: 19,
};

const TENS: Readonly<Record<string, number>> = {
  twenty: 20,
  thirty: 30,
  forty: 40,
  fifty: 50,
  sixty: 60,
  seventy: 70,
  eighty: 80,
  ninety: 90,
};

function lookup(table: Readonly<Record<string, number>>, token: string): number | null {
  if (!Object.hasOwn(table, token)) return null;
  return table[token] ?? null;
}

function parseEnglish(tokens: readonly string[]): number | null {
  let total = 0;
  let current = 0;
  let usedOnes = false;
  let usedTens = false;
  let usedHundred = false;
  let usedThousand = false;
  let seen = false;

  const resetBelowThousand = (): void => {
    usedOnes = false;
    usedTens = false;
    usedHundred = false;
  };

  for (let i = 0; i < tokens.length; i += 1) {
    const token = tokens[i] ?? "";
    if (token === "and") {
      const next = tokens[i + 1];
      if (next === undefined || (total === 0 && current === 0)) return null;
      if (next === "hundred" || next === "thousand" || next === "and") return null;
      continue;
    }

    if (token === "a") {
      const next = tokens[i + 1];
      if (next !== "hundred" && next !== "thousand") return null;
      if (usedOnes || usedTens || usedHundred || current !== 0) return null;
      current = 1;
      usedOnes = true;
      seen = true;
      continue;
    }

    const small = lookup(ONES, token);
    if (small !== null) {
      if (usedOnes || (usedTens && small >= 10)) return null;
      current += small;
      usedOnes = true;
      seen = true;
      continue;
    }

    const tens = lookup(TENS, token);
    if (tens !== null) {
      if (usedTens || usedOnes) return null;
      current += tens;
      usedTens = true;
      seen = true;
      continue;
    }

    if (token === "hundred") {
      if (usedHundred) return null;
      const multiplier = current === 0 && !usedOnes && !usedTens ? 1 : current;
      if (multiplier < 1 || multiplier > 9) return null;
      current = multiplier * 100;
      usedHundred = true;
      usedOnes = false;
      usedTens = false;
      seen = true;
      continue;
    }

    if (token === "thousand") {
      if (usedThousand) return null;
      const multiplier = current === 0 && !usedOnes && !usedTens && !usedHundred ? 1 : current;
      if (multiplier < 1 || multiplier >= 1000) return null;
      total += multiplier * 1000;
      current = 0;
      usedThousand = true;
      resetBelowThousand();
      seen = true;
      continue;
    }

    return null;
  }

  if (!seen) return null;
  const value = total + current;
  return Number.isSafeInteger(value) ? value : null;
}

/**
 * 纯整数。前导零不当成数量（电话号码不做数字换算）。
 * 英文只认基数词，序数和年份读法如 nineteen eighty 返回 null。
 */
export function parsePureNumber(raw: string): number | null {
  const value = raw.trim().toLowerCase();
  if (value.length === 0) return null;
  if (/^\d+$/.test(value)) {
    if (value.length > 1 && value.startsWith("0")) return null;
    const parsed = Number(value);
    return Number.isSafeInteger(parsed) ? parsed : null;
  }
  const tokens = value.split(/[\s-]+/);
  if (tokens.some((token) => token.length === 0)) return null;
  return parseEnglish(tokens);
}

export function samePureNumber(left: string, right: string): boolean {
  if (/^\d+$/.test(left) && /^\d+$/.test(right)) return false;
  const a = parsePureNumber(left);
  const b = parsePureNumber(right);
  return a !== null && b !== null && a === b;
}
