import type { Section, Sentence } from "../../content/types";
import { wordKey } from "./model";

export interface PaperCrossTarget {
  test: number;
  part: number;
  questionNumbers: readonly number[];
  answer?: string;
  transcript: string;
  clipStart: number;
  clipEnd: number;
}

export interface IntensiveSentenceMatch {
  sentence: Sentence;
  charStart: number;
  charEnd: number;
}

const TIME_TOLERANCE_SEC = 4.0;
const MIN_OVERLAP_RATIO = 0.55;

function lexemes(text: string): string[] {
  return text.toLowerCase().match(/[a-z0-9]+/g) ?? [];
}

function timeRangesOverlap(sentence: Sentence, clipStart: number, clipEnd: number): boolean {
  if (!Number.isFinite(sentence.start) || !Number.isFinite(sentence.end) || sentence.end <= sentence.start) {
    return false;
  }
  if (!Number.isFinite(clipStart) || !Number.isFinite(clipEnd) || clipEnd <= clipStart) {
    return false;
  }
  return sentence.end >= clipStart - TIME_TOLERANCE_SEC && sentence.start <= clipEnd + TIME_TOLERANCE_SEC;
}

function overlapScore(transcript: string, sentenceText: string): number {
  const targetWords = lexemes(transcript);
  if (targetWords.length === 0) return 0;
  const sentenceSet = new Set(lexemes(sentenceText));
  let hits = 0;
  for (const w of targetWords) {
    if (sentenceSet.has(w)) hits += 1;
  }
  return hits / targetWords.length;
}

function findAnswerSpan(text: string, answer: string): { start: number; end: number } {
  if (!answer.trim()) return { start: -1, end: -1 };
  const idx = text.toLowerCase().indexOf(answer.trim().toLowerCase());
  if (idx < 0) return { start: -1, end: -1 };
  return { start: idx, end: idx + answer.trim().length };
}

/**
 * 严格按「Test/Part 对应 Section + 考点题号与答案 / 上下文重合 + 音频时间范围」关联精听原句。
 * 缺失、时间不符或多句歧义时返回 null，交由调用方回退到真题原文与区间录音。
 */
export function matchPaperToIntensiveSentence(
  section: Section | undefined,
  target: PaperCrossTarget,
): IntensiveSentenceMatch | null {
  if (!section) return null;
  if (section.test !== target.test || section.section !== target.part) return null;

  const qSet = new Set(target.questionNumbers);
  const answerKey = target.answer ? wordKey(target.answer) : "";

  // 1. 优先用题号 + 标准答案 + 时间范围 + 上下文精确命中精听挖空句
  if (answerKey) {
    const blankHits: IntensiveSentenceMatch[] = [];
    for (const sentence of section.sentences) {
      if (!timeRangesOverlap(sentence, target.clipStart, target.clipEnd)) continue;
      const blank = sentence.blanks.find(
        (b) => b.questionNo !== null && qSet.has(b.questionNo) && wordKey(b.answer) === answerKey,
      );
      if (!blank) continue;
      const contextScore = target.transcript ? overlapScore(target.transcript, sentence.text) : 1;
      if (target.transcript && contextScore < 0.25) continue;
      blankHits.push({ sentence, charStart: blank.charStart, charEnd: blank.charEnd });
    }
    if (blankHits.length === 1) return blankHits[0] ?? null;
    if (blankHits.length > 1) return null;
  }

  // 2. 句子维度：检查音频时间范围内与真题原文高度重合的唯一一句
  const transcriptWords = lexemes(target.transcript);
  if (transcriptWords.length < 4) return null;

  const scored: Array<{ sentence: Sentence; score: number }> = [];
  for (const sentence of section.sentences) {
    if (!timeRangesOverlap(sentence, target.clipStart, target.clipEnd)) continue;
    const score = overlapScore(target.transcript, sentence.text);
    if (score >= MIN_OVERLAP_RATIO) {
      scored.push({ sentence, score });
    }
  }
  if (scored.length !== 1) return null;
  const hit = scored[0]?.sentence;
  if (!hit) return null;
  const span = target.answer ? findAnswerSpan(hit.text, target.answer) : { start: -1, end: -1 };
  return { sentence: hit, charStart: span.start, charEnd: span.end };
}
