import { describe, expect, it } from "vitest";
import { classifyError } from "./classify";
import { normalizeAnswer } from "./normalize";

function classify(input: string, answer: string): ReturnType<typeof classifyError> {
  return classifyError(normalizeAnswer(input), [normalizeAnswer(answer)]);
}

describe("错因优先级", () => {
  it("未作答先于其他", () => {
    expect(classify("   ", "tower")).toBe("empty");
    expect(classify("。", "tower")).toBe("empty");
  });

  it("单复数先于拼写", () => {
    expect(classify("towers", "tower")).toBe("plural");
    expect(classify("babies", "baby")).toBe("plural");
  });

  it("整词漏写先于 1–2 个字母的拼写", () => {
    expect(classify("take", "take up")).toBe("wordCount");
    expect(classify("well", "well-maintained")).toBe("wordCount");
  });

  it("短答案的 1 个字母差不算拼写", () => {
    expect(classify("mat", "map")).toBe("misheard");
    expect(classify("castle", "tower")).toBe("misheard");
  });
});
