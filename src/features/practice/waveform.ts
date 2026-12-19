/** 把一条声道收成固定根数的峰值，再按最大柱归一，安静的句子也能撑满高度。 */
export function waveformPeaks(samples: Float32Array, bars: number): number[] {
  if (bars <= 0 || samples.length === 0) return [];
  const peaks = new Array<number>(bars);
  let max = 0;
  for (let index = 0; index < bars; index += 1) {
    const start = Math.floor((index * samples.length) / bars);
    const end = Math.max(start + 1, Math.floor(((index + 1) * samples.length) / bars));
    let peak = 0;
    for (let cursor = start; cursor < end && cursor < samples.length; cursor += 1) {
      const value = Math.abs(samples[cursor] ?? 0);
      if (value > peak) peak = value;
    }
    peaks[index] = peak;
    if (peak > max) max = peak;
  }
  if (max <= 0) return peaks.map(() => 0);
  return peaks.map((peak) => peak / max);
}

/** 播放头左边的柱是 1，右边是 0，压在柱中间时返回这一柱已播的比例。 */
export function barFill(index: number, count: number, progress: number): number {
  if (count <= 0) return 0;
  const start = index / count;
  const end = (index + 1) / count;
  if (progress <= start) return 0;
  if (progress >= end) return 1;
  return (progress - start) / (end - start);
}
