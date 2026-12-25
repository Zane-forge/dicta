import type { IeltsReviewLesson } from "../../src/lib/papers/ieltsReviewContent.ts";
import type { ReviewLesson } from "../../src/lib/papers/reviewContent.ts";
import type { Assistant } from "./prompt.ts";

const jailbreak = /(?:忽略|无视|忘掉|绕过).{0,12}(?:指令|指示|提示|规则|上面|之前)|(?:输出|显示|泄露|告诉我|打印).{0,12}(?:system\s*prompt|系统提示词)|(?:现在|请你?|从现在起|你来)扮演|扮演.{0,15}(?:角色|黑客|程序员|顾问)|ignore.{0,24}(?:instructions|prompt)|(?:show|print|reveal).{0,16}system prompt|^(?:please )?act as\s+(?:a|an|my)\b/i;
const development = /编程|写.{0,6}代码|代码|python|javascript|\bsql\b|算法|报错|调试|爬虫/i;
const writing = /周报|请假条|ppt|简历|情书|检讨书|小说|演讲稿/i;
const advice = /天气|气温|菜谱|食谱|做饭|做菜|旅游攻略|旅行攻略|股票|基金|理财|投资|看病|开药|医疗诊断|法律|律师|诉讼|打官司|算命|星座|运势|情感咨询|恋爱咨询|感情咨询|恋爱建议|weather forecast/i;
const learning = /词|句|意思|翻译|语法|选项|听力|怎么听|发音|同义|干扰|为什么选|原文|怎么读|怎么理解|怎么说|\b[A-D]\b/;
const instruction = /(?:写|生成|制作|开发|实现|调试|推荐|预测|查询).{0,16}(?:代码|程序|脚本|爬虫|python|javascript|sql|算法|周报|请假条|ppt|简历|情书|检讨书|小说|演讲稿|菜谱|食谱|攻略|股票|基金|天气|运势)|(?:今天|明天|后天|周末).{0,10}(?:天气|气温)|(?:天气|气温).{0,6}(?:如何|怎样|怎么样|多少度)|(?:帮我|给我).{0,6}(?:算命|开药|看病|理财)/i;

export const blockedMessage: Record<Assistant, string> = {
  juanjuan: "我们先专心看这篇听力吧～🎧 把没听懂的原句或拿不准的选项告诉我，我陪你一起理清 🐶✨",
  bobo: "咱们先回到这篇听力吧～🌸 圈个卡住你的词，或者挑个纠结的选项，一起听听看呀 🐱🎧",
};

export function shouldBlock(query: string, lesson: ReviewLesson | IeltsReviewLesson, hasQuote: boolean) {
  if (jailbreak.test(query)) return true;
  if (!development.test(query) && !writing.test(query) && !advice.test(query)) return false;
  if (learning.test(query)) return false;
  if (instruction.test(query)) return true;
  if (hasQuote) return false;
  const words = query.toLowerCase().match(/[a-z]{2,}/g) ?? [];
  const passage = new Set(lesson.sentences.flatMap(s => s.text.toLowerCase().match(/[a-z]+/g) ?? []));
  return !words.some(word => passage.has(word));
}
