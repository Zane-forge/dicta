import { describe, expect, it } from "vitest";
import {
  buildMinuteOptions,
  clampDay,
  daysInMonth,
  formatReelDisplay,
  parseReelValue,
  serializeReelValue,
} from "./glassDateReelUtils";

describe("glassDateReelUtils", () => {
  it("computes leap-year days and clamps invalid day numbers", () => {
    expect(daysInMonth(2028, 2)).toBe(29);
    expect(daysInMonth(2027, 2)).toBe(28);
    expect(clampDay(2027, 2, 31)).toBe(28);
    expect(clampDay(2027, 4, 31)).toBe(30);
  });

  it("parses, serializes, and formats date, time, and datetime values", () => {
    const fallback = new Date(2026, 11, 21, 9, 15);
    const dateParts = parseReelValue("2027-03-15", "date", fallback);
    expect(serializeReelValue(dateParts, "date")).toBe("2027-03-15");
    expect(formatReelDisplay("2027-03-15", "date", "zh-CN")).toBe("2027 年 3 月 15 日");

    const dtParts = parseReelValue("2027-05-08T14:30", "datetime", fallback);
    expect(serializeReelValue(dtParts, "datetime")).toBe("2027-05-08T14:30");
    expect(formatReelDisplay("2027-05-08T14:30", "datetime", "zh-CN")).toBe("2027 年 5 月 8 日 14:30");

    const timeParts = parseReelValue("08:05", "time", fallback);
    expect(serializeReelValue(timeParts, "time")).toBe("08:05");
    expect(formatReelDisplay(null, "date", "zh-CN")).toBeNull();
  });

  it("builds minute options with configurable step", () => {
    expect(buildMinuteOptions(15)).toEqual([0, 15, 30, 45]);
    expect(buildMinuteOptions(5)).toHaveLength(12);
  });
});
