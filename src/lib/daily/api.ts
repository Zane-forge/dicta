import type { ExamId } from "../exam";
import type { PaperChoiceQuestion, PaperGroupDetail } from "../papers/content";

export type DailyTopicId = "campus" | "tech" | "culture" | "nature";

export const DAILY_TOPIC_ENGLISH_NAMES: Record<DailyTopicId, string> = {
  campus: "Campus & Life",
  tech: "Tech & Society",
  culture: "Culture & Humanities",
  nature: "Nature & Health",
};

export interface DailyTopicMeta {
  day: string;
  exam: ExamId;
  topic: DailyTopicId;
  title: string;
  summary: string;
  difficulty: string;
  durationSec: number;
  questionCount?: number;
  status: string;
}

export interface DailyTodayListResponse {
  day: string | null;
  exam: ExamId;
  approved: boolean;
  items: DailyTopicMeta[];
}

export interface DailySentence {
  index: number;
  text: string;
  start: number;
  end: number;
}

export interface DailyQuestion {
  stem: string;
  options: string[];
  answer: number;
  evidenceIndex: number;
  phrase: string;
  explanation: string;
}

export interface DailyMaterialDetail extends DailyTopicMeta {
  audioUrl: string;
  sentences: DailySentence[];
  questions: DailyQuestion[];
}

const OPTION_KEYS = ["A", "B", "C", "D"] as const;

export function dailyGroupId(day: string, exam: string, topic: string): string {
  return `daily-${day}-${exam}-${topic}`;
}

export async function fetchTodayDailyList(
  exam: ExamId,
  signal?: AbortSignal,
): Promise<DailyTodayListResponse> {
  const res = await fetch(`/api/daily/today?exam=${encodeURIComponent(exam)}`, { signal });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return (await res.json()) as DailyTodayListResponse;
}

export async function fetchDailyMaterialDetail(
  day: string,
  exam: string,
  topic: string,
  signal?: AbortSignal,
): Promise<DailyMaterialDetail> {
  const res = await fetch(
    `/api/daily/${encodeURIComponent(day)}/${encodeURIComponent(exam)}/${encodeURIComponent(topic)}`,
    { signal },
  );
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return (await res.json()) as DailyMaterialDetail;
}

export function dailyDetailToPaperGroup(detail: DailyMaterialDetail): PaperGroupDetail {
  const questions: PaperChoiceQuestion[] = detail.questions.map((q, idx) => {
    const number = idx + 1;
    const evidence = detail.sentences[q.evidenceIndex] ?? detail.sentences[0];
    const answerKey = OPTION_KEYS[q.answer] ?? "A";
    const options = q.options.map((text, optIdx) => ({
      key: OPTION_KEYS[optIdx] ?? String.fromCharCode(65 + optIdx),
      text,
    }));
    const distractors = q.options.filter((_, optIdx) => optIdx !== q.answer);
    return {
      numbers: [number],
      selectCount: 1,
      prompt: q.stem,
      options,
      answers: [answerKey],
      clipStart: evidence?.start ?? 0,
      clipEnd: evidence?.end ?? detail.durationSec,
      transcript: evidence?.text ?? "",
      trapDetail: q.explanation || null,
      distractors,
    };
  });

  const topicOrder: DailyTopicId[] = ["campus", "tech", "culture", "nature"];
  const part = Math.max(1, topicOrder.indexOf(detail.topic) + 1);

  return {
    id: dailyGroupId(detail.day, detail.exam, detail.topic),
    bookId: `daily-${detail.exam}`,
    bookNumber: 1,
    exam: detail.exam,
    test: 1,
    part,
    firstQuestion: 1,
    lastQuestion: Math.max(1, questions.length),
    audio: detail.audioUrl,
    durationSec: detail.durationSec,
    audioStartSec: 0,
    blocks: [
      {
        kind: "choice",
        firstQuestion: 1,
        lastQuestion: Math.max(1, questions.length),
        instruction: detail.title,
        promptDisplay: detail.exam === "ielts" ? "visible" : "spoken",
        passageAudio: { start: 0, end: detail.durationSec },
        questions,
      },
    ],
  };
}
