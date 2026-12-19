import { describe, expect, it } from "vitest";
import { answersEquivalent } from "./compare";
import { normalizeAnswer } from "./normalize";

function equivalent(input: string, answer: string): boolean {
  return answersEquivalent(normalizeAnswer(input), normalizeAnswer(answer));
}

describe("answersEquivalent", () => {
  it("分隔符不同但单词正确，或纯数字写法不同，算同一答案", () => {
    expect(equivalent("well maintained", "well-maintained")).toBe(true);
    expect(equivalent("21", "twenty-one")).toBe(true);
  });

  it("字母不同、或不是纯数字的换算，不算同一答案", () => {
    expect(equivalent("well-mantained", "well-maintained")).toBe(false);
    expect(equivalent("9.30", "9:30")).toBe(false);
    expect(equivalent("020", "20")).toBe(false);
  });
});