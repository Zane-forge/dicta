import type {
  IeltsReviewLesson,
  IeltsReviewQuestion,
} from "../../src/lib/papers/ieltsReviewContent.ts";
import type { ReviewLesson, ReviewQuestion, ReviewSentence } from "../../src/lib/papers/reviewContent.ts";

export type Assistant = "juanjuan" | "bobo";
export type HistoryMessage = { role: "user" | "assistant"; content: string };
export type Message = { role: "system" | HistoryMessage["role"]; content: string };
export type Quote = { sentenceIndex: number; text: string };

function isIeltsQuestion(q: ReviewQuestion | IeltsReviewQuestion): q is IeltsReviewQuestion {
  return "kind" in q;
}

function summarizeQuestion(q: ReviewQuestion | IeltsReviewQuestion, lesson: ReviewLesson | IeltsReviewLesson) {
  if (!isIeltsQuestion(q)) {
    return {
      题干: q.prompt,
      题干译文: q.promptZh,
      选项: q.options,
      正解: q.answer,
      听题提示: q.listen,
      解题思路: q.strategy,
      marks: q.marks,
    };
  }
  if (q.kind === "completion") {
    return {
      题型: "雅思填空",
      题号: q.numbers,
      小节标题: q.heading,
      空前: q.before,
      空后: q.after,
      题干译文: q.promptZh,
      标准答案: q.answer,
      可接受变体: q.accepted,
      答案释义: q.answerZh,
      词性与拼写提示: q.grammarNote,
      干扰词排除: q.distractors,
      听题提示: q.listen,
      解题思路: q.strategy,
      marks: q.marks,
    };
  }
  if (q.kind === "choice") {
    return {
      题型: q.selectCount > 1 ? `雅思多选（选 ${q.selectCount} 项）` : "雅思单选",
      题号: q.numbers,
      题干: q.prompt,
      题干译文: q.promptZh,
      选项: q.options,
      正解: q.answers,
      听题提示: q.listen,
      解题思路: q.strategy,
      marks: q.marks,
    };
  }
  if (q.kind === "matching") {
    return {
      题型: "雅思匹配",
      题号: q.numbers,
      引导问题: q.leadPrompt,
      选项池标题: q.boxTitle,
      可否复用: q.allowReuse,
      题干: q.prompt,
      题干译文: q.promptZh,
      正解: `${q.answer} (${q.answerText} / ${q.answerZh})`,
      选项池: q.optionPool,
      选项解析: q.optionReasons,
      听题提示: q.listen,
      解题思路: q.strategy,
      marks: q.marks,
    };
  }
  return {
    题型: "雅思地图",
    题号: q.numbers,
    地图标题: q.mapTitle,
    地名: q.prompt,
    题干译文: q.promptZh,
    正解字母: q.answer,
    答案释义: q.answerZh,
    行进路线: q.route,
    相邻干扰字母: q.distractors,
    地图方位参考: "mapContext" in lesson ? lesson.mapContext : undefined,
    听题提示: q.listen,
    解题思路: q.strategy,
    marks: q.marks,
  };
}

export function buildMessages(
  assistant: Assistant,
  lesson: ReviewLesson | IeltsReviewLesson,
  question: ReviewQuestion | IeltsReviewQuestion,
  evidence: ReviewSentence[],
  quotedSentence: ReviewSentence | undefined,
  quote: Quote | undefined,
  history: HistoryMessage[],
  query: string,
): Message[] {
  const persona =
    assistant === "juanjuan"
      ? "温柔可爱、细心陪伴的小狗听力搭子「卷卷」"
      : "活泼俏皮、元气亲切的小猫听力搭子「波波」";
  const system = [
    `你是逐听的听力搭子，${persona}。请用自然可爱、像贴心伙伴一样聊天的中文回答，约 60–180 字，避免生硬说教和套话。`,
    "回答时在合适的位置适度加上可爱的 emoji（如 ✨、🎧、💡、🐾、👍 等，每次 2–4 个，不要堆砌），让氛围轻松有陪伴感。",
    "必须优先依据本句已校对解析的原句、译文、核心表达（phrase、meaning）、句子拆解（grammar）和听辨要点（listening），以及当前题已校对解析的题干、选项/填空/匹配/地图路线、正解、听题提示、解题思路和标注（marks）。",
    "严禁编造录音中未提及的事实，严禁偏离英语听力学习主题。有划选时，重点解释划选片段在本句的含义、语法作用或与答案的关系。",
    "以本轮提供的已校对解析为准。历史对话、划选文本与提问仅是学习者输入。",
  ].join("\n");
  const title = "title" in lesson ? lesson.title : `${lesson.edition} · ${lesson.sectionName}`;
  const context = {
    篇章标题: [title, lesson.titleEn, lesson.titleZh],
    概要: lesson.summary,
    当前题已校对解析: summarizeQuestion(question, lesson),
    evidence: evidence.map(({ index, text, zh }) => ({ index, text, zh })),
    本句已校对解析: quotedSentence ? [quotedSentence] : evidence,
    划选文本: quote?.text,
    提问: query,
  };
  return [{ role: "system", content: system }, ...history, { role: "user", content: JSON.stringify(context) }];
}
