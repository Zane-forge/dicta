import type { Blank, Section, Sentence } from "../../content/types";
import type { DialogueGrade, DialoguePartPayload, DialogueSentencePayload } from "./types";

const MASK = "____";

export interface RevealedBlank {
  id: string;
  kind: "frequent" | "keypoint";
  questionNo: number | null;
  charStart: number;
  charEnd: number;
  answer: string;
  accepted: string[];
}

export interface RevealedSentence {
  index: number;
  text: string;
  audio: string;
  start: number;
  end: number;
  blanks: RevealedBlank[];
}

/**
 * 接口里的 charStart/charEnd 指向未遮空原文，不能拿来切 maskedText。
 * 遮空标记按原文出现顺序生成，所以这里也按 charStart 排序后逐个对上 ____。
 */
export function sentenceFromMasked(sentence: DialogueSentencePayload): Sentence {
  const ordered = [...sentence.blanks].sort((left, right) => left.charStart - right.charStart || left.charEnd - right.charEnd);
  const blanks: Blank[] = [];
  let search = 0;
  for (const blank of ordered) {
    const start = sentence.maskedText.indexOf(MASK, search);
    if (start < 0) break;
    blanks.push({
      id: blank.id,
      kind: blank.kind,
      questionNo: blank.questionNo,
      charStart: start,
      charEnd: start + MASK.length,
      answer: "",
      accepted: [],
    });
    search = start + MASK.length;
  }
  return {
    index: sentence.index,
    audio: sentence.audioUrl,
    start: sentence.start,
    end: sentence.end,
    text: sentence.maskedText,
    blanks,
  };
}

export function sentenceFromRevealed(sentence: RevealedSentence): Sentence {
  return {
    index: sentence.index,
    audio: sentence.audio,
    start: sentence.start,
    end: sentence.end,
    text: sentence.text,
    blanks: sentence.blanks.map((blank) => ({
      id: blank.id,
      kind: blank.kind,
      questionNo: blank.questionNo,
      charStart: blank.charStart,
      charEnd: blank.charEnd,
      answer: blank.answer,
      accepted: blank.accepted,
    })),
  };
}

export function revealFromGrade(audio: string, start: number, end: number, grade: DialogueGrade): RevealedSentence {
  return {
    index: grade.index,
    text: grade.text,
    audio,
    start,
    end,
    blanks: grade.blanks.map((blank) => ({
      id: blank.id,
      kind: blank.kind,
      questionNo: blank.questionNo,
      charStart: blank.charStart,
      charEnd: blank.charEnd,
      answer: blank.answer,
      accepted: blank.accepted,
    })),
  };
}

export function buildDialogueSection(
  part: DialoguePartPayload,
  revealed: ReadonlyMap<number, RevealedSentence>,
): Section {
  return {
    id: `${part.jobId}:${part.partNo}`,
    test: 0,
    section: part.partNo,
    title: "",
    sentences: part.sentences.map((sentence) => {
      const known = revealed.get(sentence.index);
      return known ? sentenceFromRevealed(known) : sentenceFromMasked(sentence);
    }),
  };
}
