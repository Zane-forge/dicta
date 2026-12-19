import { describe, expect, it } from "vitest";
import { foldSeparators, matchesPhrase, normalizeAnswer, phraseWords, toHalfWidth } from "./normalize";

describe("normalizeAnswer", () => {
  it("全角数字、字母、空格转半角", () => {
    expect(toHalfWidth("Ｔｏｗｅｒ　９")).toBe("Tower 9");
  });

  it("中文冒号和撇号转半角，并去掉首尾与重复空格", () => {
    expect(normalizeAnswer("  ９：３０  ")).toBe("9:30");
    expect(normalizeAnswer("children’s")).toBe("children's");
    expect(normalizeAnswer("take\u3000\u3000up")).toBe("take up");
  });

  it("只去掉末尾列出的标点", () => {
    expect(normalizeAnswer("tower.")).toBe("tower");
    expect(normalizeAnswer("tower，")).toBe("tower");
    expect(normalizeAnswer("fifteen。")).toBe("fifteen");
    expect(normalizeAnswer("tower!")).toBe("tower!");
    expect(normalizeAnswer("9:30")).toBe("9:30");
  });
});

describe("短语分隔", () => {
  it("连字符两边的单词可以分开写或连写", () => {
    expect(phraseWords("well-maintained")).toEqual(["well", "maintained"]);
    expect(matchesPhrase("well maintained", "well-maintained")).toBe(true);
    expect(matchesPhrase("wellmaintained", "well-maintained")).toBe(true);
    expect(matchesPhrase("car park", "car-park")).toBe(true);
    expect(matchesPhrase("carpark", "car-park")).toBe(true);
    expect(matchesPhrase("takeup", "take up")).toBe(true);
    expect(matchesPhrase("take-up", "take up")).toBe(true);
  });

  it("单词本身拼错，或连字符把单词从中间切开，不算对", () => {
    expect(matchesPhrase("well-mantained", "well-maintained")).toBe(false);
    expect(matchesPhrase("wellmain-tained", "well-maintained")).toBe(false);
    expect(matchesPhrase("towe r", "tower")).toBe(false);
  });

  it("负号不是短语连字符", () => {
    expect(phraseWords("-15")).toEqual(["-15"]);
    expect(matchesPhrase("15", "-15")).toBe(false);
    expect(foldSeparators("-15")).toBe("-15");
  });
});
