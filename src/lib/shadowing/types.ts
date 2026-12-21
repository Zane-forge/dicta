export type ShadowingGrade = "A" | "B" | "C" | "D";

export type ShadowingWordStatus = "ok" | "wrong" | "missing";

export interface ShadowingWordResult {
  /** 原句中的展示词（保留大小写和内部撇号，不含外围标点）。 */
  text: string;
  /** 用于比对的标准化小写词形。 */
  normalized: string;
  status: ShadowingWordStatus;
  /** 当 status 为 wrong 时，记录识别出的对应词，便于提示用户读成了什么。 */
  spoken?: string;
}

export interface ShadowingEvaluation {
  grade: ShadowingGrade;
  /** 0-100 整数百分比（四舍五入），表示原句读对的词占比。 */
  score: number;
  matchedCount: number;
  totalCount: number;
  expectedText: string;
  recognizedText: string;
  words: ShadowingWordResult[];
  /** 用户多读出的词列表。 */
  extraWords: string[];
}

export interface ShadowingSentenceRecord {
  sentenceIndex: number;
  bestGrade: ShadowingGrade;
  bestScore: number;
  lastGrade: ShadowingGrade;
  lastScore: number;
  attempts: number;
  updatedAt: string;
}

export interface ShadowingSectionProgress {
  /** key 为 String(sentenceIndex) */
  sentences: Record<string, ShadowingSentenceRecord>;
  updatedAt: string;
}

export interface ShadowingStore {
  version: 1;
  /** key 为 `${bookId}:${sectionId}` */
  sections: Record<string, ShadowingSectionProgress>;
}
