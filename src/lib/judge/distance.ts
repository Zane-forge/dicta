export function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  if (a.length === 0) return b.length;
  if (b.length === 0) return a.length;

  let previous: number[] = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (let i = 1; i <= a.length; i += 1) {
    const next: number[] = [i];
    const leftChar = a[i - 1];
    for (let j = 1; j <= b.length; j += 1) {
      const cost = leftChar === b[j - 1] ? 0 : 1;
      const insert = (next[j - 1] ?? 0) + 1;
      const remove = (previous[j] ?? 0) + 1;
      const replace = (previous[j - 1] ?? 0) + cost;
      next[j] = Math.min(insert, remove, replace);
    }
    previous = next;
  }
  return previous[b.length] ?? 0;
}
