import type { HomeCard } from "../../features/home/sectionState";
import {
  examOfBookId,
  formatSectionHeadingForBook,
  formatShortBookTitle,
  type ExamId,
} from "../exam";
import type { NotebookStore } from "../notebook";
import {
  filterEligiblePracticeCards,
  getReservedPaperSets,
  type AssistantCharacter,
} from "../preferences";
import type {
  DailyMaterialTask,
  PlanDailyState,
  PlanTaskId,
  PracticeCardData,
  ReplayRealTask,
  ReviewWordsTask,
} from "./types";

const MAX_REVIEW_WORDS = 5;
const PREVIEW_WORDS_LIMIT = 3;

const PLACEHOLDER_DAILY_MATERIAL: Record<
  ExamId,
  Omit<DailyMaterialTask, "id" | "status" | "skipped" | "isPlaceholder">
> = {
  ielts: {
    topicLabel: "今日素材 · 校园与生活",
    title: "Why students study in cafés",
    subtitle: "先读 3 道题，再听原文",
    durationLabel: "4 分 20 秒",
  },
  cet4: {
    topicLabel: "今日素材 · 校园与生活",
    title: "Campus Library Night Hours",
    subtitle: "先读 3 道题，再听原文",
    durationLabel: "3 分 10 秒",
  },
  cet6: {
    topicLabel: "今日素材 · 科技与社会",
    title: "How AI Changes Everyday Work",
    subtitle: "先读 3 道题，再听原文",
    durationLabel: "3 分 45 秒",
  },
};

export interface BuildPracticeCardInput {
  exam: ExamId;
  cards: readonly HomeCard[];
  notebook: NotebookStore;
  dailyState: PlanDailyState;
  reservedMockSets?: number;
  reservedPaperIds?: readonly string[];
}

function buildReviewWordsTask(
  exam: ExamId,
  notebook: NotebookStore,
  dailyState: PlanDailyState,
): ReviewWordsTask {
  const skipped = dailyState.skippedIds.includes("review_words");
  const done = dailyState.completedIds.includes("review_words");

  const wrongEntries = notebook.entries
    .filter((entry) => entry.kind === "wrong" && examOfBookId(entry.bookId) === exam && entry.answer.trim().length > 0)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));

  const seen = new Set<string>();
  const uniqueWords: string[] = [];
  for (const entry of wrongEntries) {
    const raw = entry.answer.trim();
    const key = raw.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    uniqueWords.push(raw);
    if (uniqueWords.length >= MAX_REVIEW_WORDS) break;
  }

  if (uniqueWords.length === 0) {
    return {
      id: "review_words",
      status: done ? "done" : "empty",
      wordCount: 0,
      previewWords: [],
      skipped,
    };
  }

  return {
    id: "review_words",
    status: done ? "done" : "ready",
    wordCount: uniqueWords.length,
    previewWords: uniqueWords.slice(0, PREVIEW_WORDS_LIMIT),
    skipped,
  };
}

function buildDailyMaterialTask(exam: ExamId, dailyState: PlanDailyState): DailyMaterialTask {
  const template = PLACEHOLDER_DAILY_MATERIAL[exam];
  const skipped = dailyState.skippedIds.includes("daily_material");
  const done = dailyState.completedIds.includes("daily_material");
  return {
    id: "daily_material",
    status: done ? "done" : "ready",
    ...template,
    skipped,
    isPlaceholder: true,
  };
}

function formatReplayTitle(card: HomeCard): string {
  const shortBook = formatShortBookTitle({ bookId: card.bookId, bookNumber: extractBookNumber(card.bookId) });
  const sectionPart = formatSectionHeadingForBook({ bookId: card.bookId }, card.test, card.section);
  return `${shortBook} · ${sectionPart}`;
}

function extractBookNumber(bookId: string): number | undefined {
  const match = /(\d+)$/.exec(bookId);
  return match ? Number(match[1]) : undefined;
}

function buildReplaySubtitle(card: HomeCard): string {
  if (card.state.kind === "done") {
    return `上次正确率 ${card.state.accuracy}%，盲听一遍巩固`;
  }
  if (card.state.kind === "active") {
    return `上次练到第 ${card.state.current}/${card.state.total} 句，继续重听`;
  }
  return "重听一遍巩固";
}

function buildReplayRealTask(
  cards: readonly HomeCard[],
  dailyState: PlanDailyState,
  reservedPaperIds: readonly string[] = [],
): ReplayRealTask {
  const skipped = dailyState.skippedIds.includes("replay_real");
  const done = dailyState.completedIds.includes("replay_real");

  // 真题保护：只从已经做过（done / active）且未被留作模考的真题里选，绝不把未做过或已保留的真题排进重听卡。
  const eligible = filterEligiblePracticeCards(cards, reservedPaperIds);
  const practiced = eligible
    .filter((card) => card.id.length > 0 && (card.state.kind === "done" || card.state.kind === "active"))
    .sort((a, b) => {
      // 优先推荐正确率偏低的已完成篇目，其次进行中篇目
      const rankA = a.state.kind === "done" ? a.state.accuracy : 101;
      const rankB = b.state.kind === "done" ? b.state.accuracy : 101;
      if (rankA !== rankB) return rankA - rankB;
      return a.bookId.localeCompare(b.bookId) || a.test - b.test || a.section - b.section;
    });

  if (practiced.length === 0) {
    return {
      id: "replay_real",
      status: done ? "done" : "empty",
      card: null,
      title: "暂无可重听的真题",
      subtitle: "练过第一篇后，这里会自动安排重听巩固",
      durationLabel: "约 5 分钟",
      canSwap: false,
      skipped,
    };
  }

  const index = dailyState.replayOffset % practiced.length;
  const chosen = practiced[index];
  const bookLabel = formatShortBookTitle({
    bookId: chosen.bookId,
    bookNumber: extractBookNumber(chosen.bookId),
  });
  const sectionLabel = formatSectionHeadingForBook(
    { bookId: chosen.bookId },
    chosen.test,
    chosen.section,
  );
  return {
    id: "replay_real",
    status: done ? "done" : "ready",
    card: chosen,
    title: formatReplayTitle(chosen),
    bookLabel,
    sectionLabel,
    subtitle: buildReplaySubtitle(chosen),
    durationLabel: "约 6 分钟",
    canSwap: practiced.length > 1,
    skipped,
  };
}

/** 按 (bookId, test) 聚合当前考种的套题，统计整套完全未开始的套数。 */
export function countRemainingSets(cards: readonly HomeCard[]): number {
  const setStatus = new Map<string, boolean>();
  for (const card of cards) {
    if (card.state.kind === "missing" || card.id.length === 0) continue;
    const key = `${card.bookId}::${card.test}`;
    const untouchedSoFar = setStatus.get(key) ?? true;
    setStatus.set(key, untouchedSoFar && card.state.kind === "new");
  }
  let count = 0;
  for (const untouched of setStatus.values()) {
    if (untouched) count += 1;
  }
  return count;
}

/** 为「自己安排」且暂无进行中练习的用户挑出第一篇精听引导篇目（跳过已留作模考的套卷）。 */
export function pickFirstStarterCard(
  cards: readonly HomeCard[],
  reservedPaperIds: readonly string[] = [],
): HomeCard | null {
  const valid = filterEligiblePracticeCards(cards, reservedPaperIds).filter(
    (card) => card.id.length > 0 && card.state.kind !== "missing",
  );
  if (valid.length === 0) return null;
  return valid.find((card) => card.state.kind === "new") ?? valid[0];
}

export function buildPracticeCard(input: BuildPracticeCardInput): PracticeCardData {
  const reservedPaperIds = input.reservedPaperIds ?? [];
  const reviewWords = buildReviewWordsTask(input.exam, input.notebook, input.dailyState);
  const dailyMaterial = buildDailyMaterialTask(input.exam, input.dailyState);
  const replayReal = buildReplayRealTask(input.cards, input.dailyState, reservedPaperIds);

  const ordered: Array<{ id: PlanTaskId; actionable: boolean; done: boolean }> = [
    { id: "review_words", actionable: reviewWords.status === "ready" && !reviewWords.skipped, done: reviewWords.status === "done" },
    { id: "daily_material", actionable: dailyMaterial.status === "ready" && !dailyMaterial.skipped, done: dailyMaterial.status === "done" },
    { id: "replay_real", actionable: replayReal.status === "ready" && !replayReal.skipped, done: replayReal.status === "done" },
  ];

  const recommendedId = ordered.find((item) => item.actionable)?.id ?? null;
  const completedCount = ordered.filter((item) => item.done).length;
  const reservedMockSets =
    input.reservedMockSets ??
    getReservedPaperSets(input.exam, { reservedPaperIds: [...reservedPaperIds] }).length;

  return {
    reviewWords,
    dailyMaterial,
    replayReal,
    recommendedId,
    completedCount,
    totalCount: 3,
    remainingSets: countRemainingSets(input.cards),
    reservedMockSets,
  };
}

function timeGreeting(hour: number): string {
  if (hour >= 5 && hour < 12) return "早上好";
  if (hour >= 12 && hour < 18) return "下午好";
  return "晚上好";
}

export function getAutoGreeting(
  hour: number,
  data: PracticeCardData,
  character: AssistantCharacter = "juanjuan",
): string {
  const hello = timeGreeting(hour);

  if (character === "bobo") {
    if (data.completedCount >= data.totalCount) {
      return "哇，今天 3 步练习全都完成啦！你真的好棒呀～ 🐱💕";
    }
    if (data.recommendedId === "daily_material") {
      if (data.reviewWords.status === "done") {
        return `${hello}呀～ 错词都已经过完啦，好厉害！接着听一篇今日素材好不好？ 💕✨`;
      }
      return `${hello}呀～ 今天先听一篇轻松的今日素材热热耳吧，慢慢来就好～ 🐱✨`;
    }
    if (data.recommendedId === "review_words") {
      return `${hello}呀～ 今天 15 分钟就够啦，先陪你把最近的 ${data.reviewWords.wordCount} 个错词过一遍好不好？ 🐱✨`;
    }
    if (data.recommendedId === "replay_real") {
      return `${hello}呀～ 再一起重听一段做过的真题吧，把熟悉感拉得满满的！ 💕`;
    }
    return `${hello}呀～ 挑一篇喜欢的真题开始今天的精听吧，我一直陪着你呢 🐱✨`;
  }

  // 卷卷：话少、简短干脆，夸人直接，句尾带 😎🐾👍
  if (data.completedCount >= data.totalCount) {
    return `${hello}，今天 3 步全拿下了，挺厉害的 😎👍`;
  }
  if (data.recommendedId === "daily_material") {
    if (data.reviewWords.status === "done") {
      return `${hello}，错词清空了，挺稳。接着听篇今日素材？ 👍`;
    }
    return `${hello}，今天 15 分钟就够。先听篇今日素材热热耳 😎`;
  }
  if (data.recommendedId === "review_words") {
    return `${hello}，先把最近 ${data.reviewWords.wordCount} 个错词拿下，15 分钟够了 🐾`;
  }
  if (data.recommendedId === "replay_real") {
    return `${hello}，把做过的真题再盲听一遍，直接锁死熟悉感 👍`;
  }
  return `${hello}，挑一篇真题直接开听，我陪着 🐾`;
}

export function getManualEncouragement(
  hour: number,
  hasContinueCard: boolean,
  character: AssistantCharacter = "juanjuan",
): string {
  const hello = timeGreeting(hour);

  if (character === "bobo") {
    if (hasContinueCard) {
      return `${hello}呀～ 按自己的节奏来就好啦，接着听完这一段就很棒哦～ 🐱💕`;
    }
    return `${hello}呀～ 不用着急哦，每天认真听一小段，耳朵会悄悄记住的 ✨🐱`;
  }

  if (hasContinueCard) {
    return `${hello}，按你的节奏来，接着听完这段就行 👍`;
  }
  return `${hello}，不急，每天听一小段，进步看得见 😎🐾`;
}
