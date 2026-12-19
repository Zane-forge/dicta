import { describe, expect, it } from "vitest";
import { barFill, waveformPeaks } from "./waveform";

describe("waveformPeaks", () => {
  it("按柱数取峰值，最大柱归一成 1", () => {
    const samples = new Float32Array([0, 0.2, -0.4, 0, 1, -0.5]);
    const peaks = waveformPeaks(samples, 2);
    expect(peaks).toHaveLength(2);
    expect(Math.max(...peaks)).toBeCloseTo(1);
    expect(peaks[0]).toBeLessThan(peaks[1] ?? 0);
  });

  it("没有采样时不造波形", () => {
    expect(waveformPeaks(new Float32Array(), 8)).toEqual([]);
  });
});

describe("barFill", () => {
  it("播放头左边整柱已播，右边未播，落在柱内按比例", () => {
    expect(barFill(0, 4, 0)).toBe(0);
    expect(barFill(0, 4, 1)).toBe(1);
    expect(barFill(0, 4, 0.125)).toBeCloseTo(0.5);
    expect(barFill(1, 4, 0.125)).toBe(0);
    expect(barFill(3, 4, 0.9)).toBeCloseTo(0.6);
  });
});
