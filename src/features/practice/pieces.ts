import type { Blank, Sentence } from "../../content/types";

export type SentencePiece = { type: "text"; text: string } | { type: "blank"; blank: Blank };

/** 按 charStart/charEnd 把原文切成文字和空。hidden 里的空恢复成原文，用来在错空重练里保留答对的词。 */
export function splitSentence(sentence: Sentence, hiddenBlankIds: ReadonlySet<string>): SentencePiece[] {
  const blanks = [...sentence.blanks].sort((left, right) => left.charStart - right.charStart);
  const pieces: SentencePiece[] = [];
  let cursor = 0;
  for (const blank of blanks) {
    if (blank.charStart < cursor || blank.charEnd < blank.charStart || blank.charEnd > sentence.text.length) continue;
    if (blank.charStart > cursor) {
      pieces.push({ type: "text", text: sentence.text.slice(cursor, blank.charStart) });
    }
    if (hiddenBlankIds.has(blank.id)) {
      pieces.push({ type: "text", text: sentence.text.slice(blank.charStart, blank.charEnd) });
    } else {
      pieces.push({ type: "blank", blank });
    }
    cursor = blank.charEnd;
  }
  if (cursor < sentence.text.length) pieces.push({ type: "text", text: sentence.text.slice(cursor) });
  return pieces;
}
