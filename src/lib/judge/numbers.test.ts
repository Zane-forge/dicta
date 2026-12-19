import { describe, expect, it } from "vitest";
import { parsePureNumber, samePureNumber } from "./numbers";

describe("parsePureNumber", () => {
  it("阿拉伯数字与英文基数词", () => {
    expect(parsePureNumber("15")).toBe(15);
    expect(parsePureNumber("fifteen")).toBe(15);
    expect(parsePureNumber("21")).toBe(21);
    expect(parsePureNumber("twenty-one")).toBe(21);
    expect(parsePureNumber("twenty one")).toBe(21);
    expect(parsePureNumber("0")).toBe(0);
    expect(parsePureNumber("zero")).toBe(0);
  });

  it("百和千，包括 and", () => {
    expect(parsePureNumber("100")).toBe(100);
    expect(parsePureNumber("one hundred")).toBe(100);
    expect(parsePureNumber("a hundred")).toBe(100);
    expect(parsePureNumber("one hundred and five")).toBe(105);
    expect(parsePureNumber("one hundred and twenty-one")).toBe(121);
    expect(parsePureNumber("two thousand and twenty-one")).toBe(2021);
  });

  it("不是纯整数时不换算", () => {
    expect(parsePureNumber("020")).toBeNull();
    expect(parsePureNumber("00")).toBeNull();
    expect(parsePureNumber("15th")).toBeNull();
    expect(parsePureNumber("first")).toBeNull();
    expect(parsePureNumber("nineteen eighty")).toBeNull();
    expect(parsePureNumber("twenty twenty")).toBeNull();
    expect(parsePureNumber("one two")).toBeNull();
    expect(parsePureNumber("zero hundred")).toBeNull();
    expect(parsePureNumber("thousand thousand")).toBeNull();
    expect(parsePureNumber("-15")).toBeNull();
  });
});

describe("samePureNumber", () => {
  it("词和数字可以互认，两串数字本身不靠数值相等", () => {
    expect(samePureNumber("15", "fifteen")).toBe(true);
    expect(samePureNumber("twenty-one", "21")).toBe(true);
    expect(samePureNumber("020", "20")).toBe(false);
    expect(samePureNumber("15", "15")).toBe(false);
  });
});
