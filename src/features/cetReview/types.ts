import type { ReviewGuidedQA, ReviewLesson, ReviewQuestion, ReviewSentence } from "../../lib/papers/reviewContent";
import type { AssistantCharacter } from "../../lib/preferences";

export type AssistantId = AssistantCharacter;

export interface PassageRange {
  begin: number;
  end: number;
}

export interface TranscriptReference {
  lessonId: string;
  index: number;
  text?: string;
}

export interface PendingQuote {
  lessonId: string;
  sentenceIndex: number;
  text: string;
}

export type DrawerMode = "chat" | "overview" | TranscriptReference;

export type ChatMessageKind =
  | "guided_passage"
  | "guided_question"
  | "offline_search"
  | "remote_ai"
  | "blocked";

export interface ChatTurn {
  id: string;
  lessonId: string;
  questionNumber: number;
  question: string;
  answer: string;
  refs: readonly number[];
  kind: ChatMessageKind;
  isPassageLevel?: boolean;
  /** 用户划词引用片段（类似 Claude 文档引用块） */
  quote?: {
    sentenceIndex: number;
    text: string;
  };
  /** 后端 SSE 是否仍在持续输出中 */
  streaming?: boolean;
  /** 是否已完成流式打字动效（已完成的不再重播） */
  streamDone?: boolean;
  /** 用户对该条回复的赞/踩状态 */
  feedback?: "like" | "dislike";
}

export interface ChatReplyRequest {
  query: string;
  lesson: ReviewLesson;
  question: ReviewQuestion;
  sentenceByIndex: ReadonlyMap<number, ReviewSentence>;
  assistant: AssistantId;
  signal?: AbortSignal;
}

export interface ChatReplyResult {
  answer: string;
  refs: readonly number[];
  kind: "offline_search" | "remote_ai";
}

/**
 * 预留的可替换自由追问接口。
 * 后续若接入获授权的实时模型服务，只需传入实现此签名的 provider 即可替换本地离线查找。
 */
export type ChatReplyProvider = (request: ChatReplyRequest) => Promise<ChatReplyResult>;

export interface AssistantMeta {
  id: AssistantId;
  name: string;
  avatar: string;
  askLabel: string;
  greeting: string;
  placeholder: string;
  backLabel: string;
}

export type GuidedPromptType = "passage" | "question";

export interface GuidedPromptItem {
  type: GuidedPromptType;
  qa: ReviewGuidedQA;
}
