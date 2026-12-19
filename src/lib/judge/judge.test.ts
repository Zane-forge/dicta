import { describe, expect, it } from "vitest";
import type { Blank } from "../../content/types";
import { judgeBlank, type ErrorType, type JudgeResult } from "./index";

function judge(input: string, answer: string, accepted: string[] = []): JudgeResult {
  const blank: Pick<Blank, "answer" | "accepted"> = { answer, accepted };
  return judgeBlank(input, blank);
}

function expectCorrect(input: string, answer: string, accepted: string[] = []): void {
  expect(judge(input, answer, accepted)).toEqual({ correct: true, errorType: null });
}

function expectError(input: string, answer: string, errorType: ErrorType, accepted: string[] = []): void {
  expect(judge(input, answer, accepted)).toEqual({ correct: false, errorType });
}

describe("6.1 规则 1：输入法符号与空格", () => {
  it("第10节：9：30 与 ９：３０ 都等于 9:30", () => {
    expectCorrect("9：30", "9:30");
    expectCorrect("９：３０", "9:30");
  });

  it("第10节：children’s 等于 children's", () => {
    expectCorrect("children’s", "children's");
    expectCorrect("children‘s", "children's");
  });

  it("全角字母和连续空格", () => {
    expectCorrect("Ｔｏｗｅｒ", "tower");
    expectCorrect("take\u3000  up", "take up");
    expectCorrect("  tower  ", "tower");
  });
});

describe("6.1 规则 2：不区分大小写", () => {
  it("第10节：Take Up 等于 take up", () => {
    expectCorrect("Take Up", "take up");
  });

  it("整词大写", () => {
    expectCorrect("SATURDAY", "Saturday");
    expectCorrect("Well-Maintained", "well-maintained");
  });
});

describe("6.1 规则 3：去掉末尾标点", () => {
  it("英文和中文句号、逗号", () => {
    expectCorrect("tower.", "tower");
    expectCorrect("tower,", "tower");
    expectCorrect("park。", "park");
    expectCorrect("park，", "park");
  });

  it("末尾标点去掉后再做数字等价", () => {
    expectCorrect("fifteen.", "15");
    expectCorrect("21,", "twenty-one");
  });

  it("未列出的末尾符号不删", () => {
    expectError("tower!", "tower", "spelling");
  });
});

describe("6.1 规则 4：短语空格和连字符可省略", () => {
  it("第10节：takeup、Take Up 等于 take up", () => {
    expectCorrect("takeup", "take up");
    expectCorrect("Take Up", "take up");
  });

  it("第10节：well maintained、wellmaintained 等于 well-maintained", () => {
    expectCorrect("well maintained", "well-maintained");
    expectCorrect("wellmaintained", "well-maintained");
  });

  it("car-park 不写连字符也对", () => {
    expectCorrect("car park", "car-park");
    expectCorrect("carpark", "car-park");
  });

  it("连字符两边的单词拼错则不对", () => {
    expectError("well-mantained", "well-maintained", "spelling");
    expectError("well mantained", "well-maintained", "spelling");
    expectError("wellmain-tained", "well-maintained", "misheard");
  });
});

describe("6.1 规则 5：纯数字两种写法", () => {
  it("第10节：15 等于 fifteen，21 等于 twenty-one", () => {
    expectCorrect("fifteen", "15");
    expectCorrect("15", "fifteen");
    expectCorrect("21", "twenty-one");
    expectCorrect("twenty one", "twenty-one");
  });

  it("百以内以外的基数词", () => {
    expectCorrect("one hundred and five", "105");
    expectCorrect("a hundred", "100");
  });
});

describe("6.1 规则 6：日期、时间、金额、电话、英美拼写不自动换算", () => {
  it("时间、序数、金额只认列出的写法", () => {
    expectError("9.30", "9:30", "misheard");
    expectError("15", "15th", "misheard");
    expectError("15", "fifteen pounds", "misheard");
    expectError("fifteen", "fifteen pounds", "wordCount");
  });

  it("英美拼写和前导零不自动换算", () => {
    expectError("color", "colour", "spelling");
    expectCorrect("color", "colour", ["color"]);
    expectError("twenty", "020", "misheard");
    expectError("20", "020", "misheard");
  });
});

describe("6.2 错因", () => {
  it("未作答", () => {
    expectError("", "tower", "empty");
    expectError("   ", "take up", "empty");
    expectError("。", "15", "empty");
  });

  it("单复数", () => {
    expectError("towers", "tower", "plural");
    expectError("tower", "towers", "plural");
    expectError("babies", "baby", "plural");
    expectError("city", "cities", "plural");
    expectError("boxes", "box", "plural");
    expectError("car parks", "car-park", "plural");
  });

  it("拼写", () => {
    expectError("tauer", "tower", "spelling");
    expectError("accomodation", "accommodation", "spelling");
    expectError("Satuday", "Saturday", "spelling");
    expectError("fiften", "15", "spelling", ["fifteen"]);
    // 表里把 tower → power 写在「听错了」，但方法是差 1–2 个字母即拼写。门槛优先。
    expectError("power", "tower", "spelling");
  });

  it("漏词 / 多词", () => {
    expectError("take", "take up", "wordCount");
    expectError("take it up", "take up", "wordCount");
    expectError("look", "look after", "wordCount");
    expectError("well", "well-maintained", "wordCount");
  });

  it("听错了", () => {
    expectError("castle", "tower", "misheard");
    expectError("museum", "library", "misheard");
    expectError("mat", "map", "misheard");
    expectError("child", "children", "misheard");
  });
});

describe("判对时没有错因", () => {
  it("标准答案本身", () => {
    expectCorrect("accommodation", "accommodation");
    expectCorrect("take up", "take up");
  });
});
