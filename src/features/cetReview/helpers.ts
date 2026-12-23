import { ASSISTANT_CHARACTER_ASSETS } from "../../config";
import { copy } from "../../copy";
import type {
  ReviewGuidedQA,
  ReviewLesson,
  ReviewMark,
  ReviewQuestion,
  ReviewSentence,
} from "../../lib/papers/reviewContent";
import type {
  AssistantId,
  AssistantMeta,
  ChatReplyResult,
  PassageRange,
} from "./types";

export const GUIDED_PASSAGE_QUESTION = "帮我讲讲这段原文";
export const GUIDED_QUESTION_QUESTION = "这道题应该怎么听？";

export function getAssistantMeta(id: AssistantId): AssistantMeta {
  if (id === "bobo") {
    const name = copy.assistantNameBobo;
    return {
      id,
      name,
      avatar: ASSISTANT_CHARACTER_ASSETS.bobo,
      askLabel: `问${name}`,
      greeting: "我在呀～🌸 咱们一起听听这道题吧 🐱",
      placeholder: `想问${name}什么？`,
      backLabel: `回到和${name}聊聊`,
    };
  }
  const name = copy.assistantNameJuanjuan;
  return {
    id: "juanjuan",
    name,
    avatar: ASSISTANT_CHARACTER_ASSETS.juanjuan,
    askLabel: `问${name}`,
    greeting: "我在～✨ 卡在哪儿了？🤔 我陪你听 🐶",
    placeholder: `想问${name}什么？`,
    backLabel: `回到和${name}聊聊`,
  };
}

export function annotateSentence(
  text: string,
  marks: readonly ReviewMark[],
): Array<{ text: string; mark?: ReviewMark }> {
  const pieces: Array<{ text: string; mark?: ReviewMark }> = [];
  let cursor = 0;
  const spans = marks
    .map((mark) => ({ mark, at: text.indexOf(mark.quote) }))
    .filter(({ at, mark }) => at >= 0 && mark.quote.length > 0 && text.lastIndexOf(mark.quote) === at)
    .sort((a, b) => a.at - b.at);

  for (const { at, mark } of spans) {
    if (at < cursor) continue;
    if (at > cursor) pieces.push({ text: text.slice(cursor, at) });
    pieces.push({ text: mark.quote, mark });
    cursor = at + mark.quote.length;
  }
  if (cursor < text.length) pieces.push({ text: text.slice(cursor) });
  return pieces;
}

export function sentenceRange(
  sentenceByIndex: ReadonlyMap<number, ReviewSentence>,
  firstIndex: number,
  lastIndex: number = firstIndex,
): PassageRange | null {
  const first = sentenceByIndex.get(firstIndex);
  const last = sentenceByIndex.get(lastIndex);
  if (!first || !last || last.end <= first.start) return null;
  return { begin: first.start, end: last.end };
}

/**
 * 从当前题的真实标注或非答案引用中选取有意义的对照片段。
 * 优先取干扰(trap)或转折(turn)句，若其与答案句相邻则合并为一个紧凑对照区间；
 * 若当前题没有除 evidence 之外的对照依据，返回 null（UI 隐藏“对照听”）。
 */
export function computeCompareClip(
  question: ReviewQuestion,
  sentenceByIndex: ReadonlyMap<number, ReviewSentence>,
): PassageRange | null {
  const evidenceSet = new Set(question.evidence);

  const trapOrTurnIndices = Array.from(
    new Set(
      question.marks
        .filter((m) => m.role === "trap" || m.role === "turn")
        .map((m) => m.index)
        .filter((idx) => sentenceByIndex.has(idx)),
    ),
  ).sort((a, b) => a - b);

  const nonEvidenceTrapOrTurn = trapOrTurnIndices.filter((idx) => !evidenceSet.has(idx));

  if (nonEvidenceTrapOrTurn.length > 0) {
    const startIdx = nonEvidenceTrapOrTurn[0];
    const endIdx = nonEvidenceTrapOrTurn[nonEvidenceTrapOrTurn.length - 1];
    const first = sentenceByIndex.get(startIdx);
    const last = sentenceByIndex.get(endIdx);
    if (first && last && last.end > first.start) {
      // 若与某句 evidence 紧邻（间距 1 句且总时长 <= 25s），合并起来形成“干扰 vs 答案”对照听
      const nearestEvidence = question.evidence
        .filter((e) => sentenceByIndex.has(e))
        .find((e) => e === endIdx + 1 || e === startIdx - 1);
      if (nearestEvidence !== undefined) {
        const mergedStart = Math.min(startIdx, nearestEvidence);
        const mergedEnd = Math.max(endIdx, nearestEvidence);
        const merged = sentenceRange(sentenceByIndex, mergedStart, mergedEnd);
        if (merged && merged.end - merged.begin <= 28) return merged;
      }
      if (last.end - first.start <= 28) {
        return { begin: first.start, end: last.end };
      }
      return { begin: first.start, end: first.end };
    }
  }

  // 次选：错项的 refs 中不在 evidence 里的句子
  const distractorRef = question.options
    .filter((opt) => opt.key !== question.answer)
    .flatMap((opt) => opt.refs)
    .find((idx) => !evidenceSet.has(idx) && sentenceByIndex.has(idx));

  if (distractorRef !== undefined) {
    return sentenceRange(sentenceByIndex, distractorRef);
  }

  return null;
}

/**
 * 确定对话回答下方“原文引用”和“定位”按钮的主引用句索引。
 * 题级回答优先展示直接依据（evidence），篇级回答取 refs 第一句。
 */
export function computePrimaryRef(
  refs: readonly number[],
  question: ReviewQuestion,
  sentenceByIndex: ReadonlyMap<number, ReviewSentence>,
  isPassageLevel: boolean,
): number | null {
  const validRefs = refs.filter((idx) => sentenceByIndex.has(idx));
  if (validRefs.length === 0) return null;
  if (!isPassageLevel) {
    const directEvidence = validRefs.find((idx) => question.evidence.includes(idx));
    if (directEvidence !== undefined) return directEvidence;
  }
  return validRefs[0] ?? null;
}

/**
 * 本篇离线查找（非实时大模型）：在当前题的选项、标注、预制问答和原文句中做确定性匹配。
 */
export function lookupOfflineAnswer(
  query: string,
  lesson: ReviewLesson,
  question: ReviewQuestion,
  sentenceByIndex: ReadonlyMap<number, ReviewSentence>,
): ChatReplyResult {
  const trimmed = query.trim();
  const normalized = trimmed.toLowerCase().replace(/[?？。！!]+$/, "");

  const passageQA: ReviewGuidedQA | undefined = lesson.guidedQA[0];
  const questionQA: ReviewGuidedQA | undefined = question.guidedQA[0];

  if (passageQA && (trimmed === passageQA.question || /^(原文|大意|全文|主旨|概括|讲了什么|总结)/.test(trimmed))) {
    return { answer: passageQA.answer, refs: passageQA.refs, kind: "offline_search" };
  }

  const optionMatch = trimmed.match(/(?:选项?|为什么(?:不)?选|^|\s)([a-d])(?:$|[？?。\s项])/i);
  if (optionMatch?.[1]) {
    const key = optionMatch[1].toUpperCase();
    const choice = question.options.find((opt) => opt.key === key);
    if (choice) {
      const prefix = choice.key === question.answer ? `选项 ${choice.key}（${choice.tag}，正解）` : `选项 ${choice.key}（${choice.tag}）`;
      return {
        answer: `${prefix}：${choice.reason}`,
        refs: choice.refs.filter((idx) => sentenceByIndex.has(idx)),
        kind: "offline_search",
      };
    }
  }

  if (questionQA && (trimmed === questionQA.question || /怎么听|怎么选|这道题|这题|解题|思路|答案/.test(trimmed))) {
    return { answer: questionQA.answer, refs: questionQA.refs, kind: "offline_search" };
  }

  const words = (normalized.match(/[a-z]{3,}/g) ?? []).filter(
    (w) => !["the", "and", "for", "not", "was", "are", "his", "her", "has", "had", "that", "this", "with", "from"].includes(w),
  );
  const hasWholeWord = (text: string, word: string) => new RegExp(`\\b${word}\\b`, "i").test(text);

  const matchedMark = question.marks.find(
    (m) =>
      normalized.length >= 2 &&
      (m.quote.toLowerCase().includes(normalized) ||
        normalized.includes(m.quote.toLowerCase()) ||
        words.some((w) => hasWholeWord(m.quote, w))),
  );
  if (matchedMark && sentenceByIndex.has(matchedMark.index)) {
    return {
      answer: `原句关键表达「${matchedMark.quote}」：${matchedMark.reason}`,
      refs: [matchedMark.index],
      kind: "offline_search",
    };
  }

  const matchedSentence = lesson.sentences.find(
    (line) =>
      normalized.length >= 2 &&
      (line.text.toLowerCase().includes(normalized) ||
        line.zh.includes(trimmed) ||
        line.phrase.toLowerCase().includes(normalized) ||
        words.some((w) => hasWholeWord(line.text, w))),
  );
  if (matchedSentence) {
    const parts = [
      matchedSentence.zh,
      `核心表达：${matchedSentence.phrase}（${matchedSentence.meaning}）`,
      `听辨提示：${matchedSentence.listening}`,
    ];
    return {
      answer: parts.join("\n"),
      refs: [matchedSentence.index],
      kind: "offline_search",
    };
  }

  return {
    answer: `本篇离线查找暂未匹配到“${trimmed}”。你可以点上方两个快捷问题，或直接输入原文里的英文词组，也可以问“为什么选 ${question.answer}？”。`,
    refs: [],
    kind: "offline_search",
  };
}

/**
 * 获取句子在当前篇中的自然序号（1-based，仅供展示“本篇第 N 句”使用；内部查找与高亮一律用 sentence.index）。
 */
export function displaySentenceNumber(lesson: ReviewLesson, sentenceIndex: number): number {
  const pos = lesson.sentences.findIndex((s) => s.index === sentenceIndex);
  return pos >= 0 ? pos + 1 : sentenceIndex + 1;
}
