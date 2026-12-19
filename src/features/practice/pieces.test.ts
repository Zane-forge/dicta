import { describe, expect, it } from "vitest";
import type { Blank, Sentence } from "../../content/types";
import { splitSentence } from "./pieces";

function blank(partial: Pick<Blank, "id" | "charStart" | "charEnd" | "answer">): Blank {
  return {
    id: partial.id,
    kind: "frequent",
    questionNo: null,
    charStart: partial.charStart,
    charEnd: partial.charEnd,
    answer: partial.answer,
    accepted: [],
  };
}

function sentence(text: string, blanks: Blank[]): Sentence {
  return { index: 0, audio: "audio/t1s1/000.mp3", start: 0, end: 1, text, blanks };
}

describe("splitSentence", () => {
  const text = "The cat sat down.";
  const sat = blank({ id: "sat", charStart: 8, charEnd: 11, answer: "sat" });
  const down = blank({ id: "down", charStart: 12, charEnd: 16, answer: "down" });

  it("按位置把原文切成文字和空", () => {
    expect(splitSentence(sentence(text, [down, sat]), new Set())).toEqual([
      { type: "text", text: "The cat " },
      { type: "blank", blank: sat },
      { type: "text", text: " " },
      { type: "blank", blank: down },
      { type: "text", text: "." },
    ]);
  });

  it("隐藏的空恢复成原文", () => {
    const pieces = splitSentence(sentence(text, [sat, down]), new Set(["sat"]));
    expect(pieces.map((piece) => (piece.type === "text" ? piece.text : piece.blank.id))).toEqual(["The cat ", "sat", " ", "down", "."]);
  });

  it("越界的空不切开句子", () => {
    const broken = blank({ id: "bad", charStart: 4, charEnd: 99, answer: "nope" });
    expect(splitSentence(sentence(text, [broken]), new Set())).toEqual([{ type: "text", text }]);
  });
});
