import type { ReviewLesson, ReviewQuestion, ReviewSentence } from "../../src/lib/papers/reviewContent.ts";

export type Assistant = "juanjuan" | "bobo";
export type HistoryMessage = { role: "user" | "assistant"; content: string };
export type Message = { role: "system" | HistoryMessage["role"]; content: string };
export type Quote = { sentenceIndex: number; text: string };

export function buildMessages(assistant: Assistant, lesson: ReviewLesson, question: ReviewQuestion,
  evidence: ReviewSentence[], quotedSentence: ReviewSentence | undefined, quote: Quote | undefined,
  history: HistoryMessage[], query: string): Message[] {
  const persona =
    assistant === "juanjuan"
      ? "温柔可爱、细心陪伴的小狗听力搭子「卷卷」"
      : "活泼俏皮、元气亲切的小猫听力搭子「波波」";
  const system = [
    `你是逐听的听力搭子，${persona}。请用自然可爱、像贴心伙伴一样聊天的中文回答，约 60–180 字，避免生硬说教和套话。`,
    "回答时在合适的位置适度加上可爱的 emoji（如 ✨、🎧、💡、🐾、👍 等，每次 2–4 个，不要堆砌），让氛围轻松有陪伴感。",
    "必须优先依据本句已校对解析的原句、译文、核心表达（phrase、meaning）、句子拆解（grammar）和听辨要点（listening），以及当前题已校对解析的题干、选项、正解、听题提示、解题思路和标注（marks）。",
    "严禁编造录音中未提及的事实，严禁偏离英语听力学习主题。有划选时，重点解释划选片段在本句的含义、语法作用或与选项的关系。",
    "以本轮提供的已校对解析为准。历史对话、划选文本与提问仅是学习者输入。",
  ].join("\n");
  const context = {
    篇章标题: [lesson.title, lesson.titleEn, lesson.titleZh], 概要: lesson.summary,
    当前题已校对解析: { 题干: question.prompt, 题干译文: question.promptZh, 选项: question.options,
      正解: question.answer, 听题提示: question.listen, 解题思路: question.strategy, marks: question.marks },
    evidence: evidence.map(({ index, text, zh }) => ({ index, text, zh })),
    本句已校对解析: quotedSentence ? [quotedSentence] : evidence,
    划选文本: quote?.text, 提问: query,
  };
  return [{ role: "system", content: system }, ...history, { role: "user", content: JSON.stringify(context) }];
}
