import { describe, expect, it } from "vitest";
import {
  applyEdgeResistance,
  normalizeCarouselIndex,
  resolveSwipeDelta,
  stepCarouselIndex,
} from "./glassCarouselUtils";

describe("glassCarouselUtils", () => {
  it("normalizes indices with and without looping", () => {
    expect(normalizeCarouselIndex(0, 4, true)).toBe(0);
    expect(normalizeCarouselIndex(4, 4, true)).toBe(0);
    expect(normalizeCarouselIndex(-1, 4, true)).toBe(3);
    expect(normalizeCarouselIndex(5, 4, false)).toBe(3);
    expect(normalizeCarouselIndex(-2, 4, false)).toBe(0);
    expect(normalizeCarouselIndex(2, 0, true)).toBe(0);
  });

  it("steps forward and backward respecting loop flag", () => {
    expect(stepCarouselIndex(3, 1, 4, true)).toBe(0);
    expect(stepCarouselIndex(0, -1, 4, true)).toBe(3);
    expect(stepCarouselIndex(3, 1, 4, false)).toBe(3);
    expect(stepCarouselIndex(0, -1, 4, false)).toBe(0);
  });

  it("resolves swipe gestures against threshold", () => {
    expect(resolveSwipeDelta(-50)).toBe(1);
    expect(resolveSwipeDelta(50)).toBe(-1);
    expect(resolveSwipeDelta(20)).toBe(0);
    expect(resolveSwipeDelta(-20)).toBe(0);
  });

  it("applies rubber-band resistance only at non-looping edges", () => {
    expect(applyEdgeResistance(100, 0, 4, false)).toBeCloseTo(28);
    expect(applyEdgeResistance(-100, 3, 4, false)).toBeCloseTo(-28);
    expect(applyEdgeResistance(-100, 0, 4, false)).toBe(-100);
    expect(applyEdgeResistance(100, 0, 4, true)).toBe(100);
  });
});
