import { describe, expect, it } from "vitest";
import { levenshtein } from "./distance";

describe("levenshtein", () => {
  it("替换、插入、删除各算 1", () => {
    expect(levenshtein("tower", "power")).toBe(1);
    expect(levenshtein("tower", "tauer")).toBe(2);
    expect(levenshtein("accommodation", "accomodation")).toBe(1);
    expect(levenshtein("saturday", "satuday")).toBe(1);
  });

  it("空串和相同串", () => {
    expect(levenshtein("", "take")).toBe(4);
    expect(levenshtein("take", "take")).toBe(0);
    expect(levenshtein("kitten", "sitting")).toBe(3);
  });
});
