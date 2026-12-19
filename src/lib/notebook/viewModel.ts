import { sentenceAudioUrl } from "../../content/loader";
import type { Section } from "../../content/types";
import {
  bookSearchKeywords,
  formatIntensiveOriginLabel,
  formatPaperOriginLabel,
} from "../exam";
import type { ErrorType } from "../judge";
import {
  paperAudioUrl,
  type PaperBlock,
  type PaperChoiceOption,
  type PaperChoiceQuestion,
  type PaperGroupDetail,
  type PaperMapBlock,
  type PaperMatchingBlock,
  type PaperQuestion,
  type PaperSentenceRef,
} from "../papers/content";
import type { PaperActivityStore, PaperAttemptItem } from "../papers/storage";
import type { QuestionKind } from "../papers/types";
import { matchPaperToIntensiveSentence } from "./crossMatch";
import { wordKey } from "./model";
import {
  paperAttemptRecordId,
  paperQuestionKey,
  sortQuestionNumbers,
  type NotebookLinksStore,
  type NotebookRedoRecord,
} from "./paperLinks";
import type { NotebookEntry, NotebookStore } from "./types";

export type NotebookTab = "word" | "sentence" | "paper";
export type SourceFilter = "all" | "intensive" | "paper";
export type PaperKindFilter = "all" | QuestionKind;

export interface MediaClipSpec {
  id: string;
  src: string;
  startSec?: number;
  endSec?: number;
  label?: string;
}

export type RemoveAction =
  | { kind: "intensiveEntry"; entryId: string }
  | { kind: "paperWord"; linkId: string }
  | { kind: "paperSentence"; linkId: string }
  | { kind: "savedQuestion"; questionKey: string }
  | { kind: "paperAttempt"; tombstoneId: string }
  | { kind: "redo"; redoId: string };

export interface WordOccurrenceView {
  id: string;
  source: "intensive" | "paper";
  kind: "wrong" | "saved";
  bookId: string;
  bookNumber: number;
  test: number;
  partOrSection: number;
  locationNumber: number;
  contextText: string | null;
  highlightStart: number;
  highlightEnd: number;
  answer: string;
  accepted: readonly string[];
  input: string;
  errorType: ErrorType | null;
  clip: MediaClipSpec | null;
  paperRef: { groupId: string; attemptId: string | null; questionNumber: number } | null;
  removeAction: RemoveAction;
  createdAt: string;
}

export interface WordViewItem {
  id: string;
  key: string;
  answer: string;
  accepted: readonly string[];
  wrongCount: number;
  savedOnly: boolean;
  latestAt: string;
  occurrences: WordOccurrenceView[];
  redos: NotebookRedoRecord[];
}

export interface SentenceViewItem {
  id: string;
  source: "intensive" | "paper";
  bookId: string;
  bookNumber: number;
  test: number;
  partOrSection: number;
  locationLabel: string;
  text: string | null;
  isExcerpt: boolean;
  clip: MediaClipSpec | null;
  paperRef: { groupId: string; questionNumber: number } | null;
  removeAction: RemoveAction;
  createdAt: string;
}

export type PaperObjectiveStatus = "unanswered" | "wrongChoice" | "missedChoice" | "partial" | "mastered" | ErrorType;

export interface PaperAttemptHistoryItem {
  id: string;
  origin: "official" | "redo";
  attemptId: string | null;
  correctCount: number;
  totalCount: number;
  allCorrect: boolean;
  status: PaperObjectiveStatus;
  items: readonly PaperAttemptItem[];
  createdAt: string;
  removeAction: RemoveAction;
}

export interface PaperQuestionSnapshot {
  kind: QuestionKind;
  instruction: string;
  numbers: readonly number[];
  promptDisplay?: "visible" | "spoken";
  passageClip?: MediaClipSpec;
  sentenceRefs?: readonly PaperSentenceRef[];
  completion?: PaperQuestion;
  choice?: PaperChoiceQuestion;
  matching?: {
    question: PaperMatchingBlock["questions"][number];
    block: PaperMatchingBlock;
  };
  map?: {
    question: PaperMapBlock["questions"][number];
    block: PaperMapBlock;
  };
  options?: readonly PaperChoiceOption[];
  clips: readonly MediaClipSpec[];
  transcript: string;
  trapDetail: string | null;
  distractors: readonly string[];
}

export interface PaperViewItem {
  id: string;
  questionKey: string;
  groupId: string;
  bookId: string;
  bookNumber: number;
  test: number;
  part: number;
  numbers: readonly number[];
  kind: QuestionKind | null;
  bookmarked: boolean;
  mastered: boolean;
  wrongCount: number;
  latestStatus: PaperObjectiveStatus | "saved";
  latestAt: string;
  snapshot: PaperQuestionSnapshot | null;
  history: PaperAttemptHistoryItem[];
  removeBookmarkAction: RemoveAction | null;
}

export interface NotebookSourceData {
  sections: ReadonlyMap<string, Section>;
  papers: ReadonlyMap<string, PaperGroupDetail>;
}

function bookNumberFromId(bookId: string): number {
  const m = /(\d+)$/.exec(bookId);
  return m ? Number(m[1]) : 0;
}

function sectionNumbers(sectionId: string): { test: number; section: number } {
  const m = /^t([1-4])s([1-4])$/.exec(sectionId);
  return m ? { test: Number(m[1]), section: Number(m[2]) } : { test: 0, section: 0 };
}

function findPaperCompletionQuestion(
  detail: PaperGroupDetail | undefined,
  questionNumber: number,
): { block: PaperBlock; question: PaperQuestion } | null {
  if (!detail) return null;
  for (const block of detail.blocks) {
    if (block.kind !== "completion") continue;
    for (const sec of block.sections) {
      const found = sec.questions.find((q) => q.number === questionNumber);
      if (found) return { block, question: found };
    }
  }
  return null;
}

export function extractPaperQuestionSnapshot(
  detail: PaperGroupDetail | undefined,
  numbers: readonly number[],
): PaperQuestionSnapshot | null {
  if (!detail || numbers.length === 0) return null;
  const sorted = sortQuestionNumbers(numbers);
  const first = sorted[0];
  const audioSrc = paperAudioUrl(detail.audio);

  for (const block of detail.blocks) {
    if (block.kind === "completion") {
      for (const sec of block.sections) {
        const q = sec.questions.find((item) => item.number === first);
        if (!q) continue;
        return {
          kind: "completion",
          instruction: block.instruction,
          numbers: [q.number],
          completion: q,
          clips: [{ id: `${detail.id}:${q.number}:0`, src: audioSrc, startSec: q.clipStart, endSec: q.clipEnd }],
          transcript: q.transcript,
          trapDetail: q.trapDetail,
          distractors: q.distractors,
        };
      }
    } else if (block.kind === "choice") {
      const q = block.questions.find((item) => item.numbers.includes(first ?? -1));
      if (!q) continue;
      const clips: MediaClipSpec[] =
        q.clips && q.clips.length > 0
          ? q.clips.map((c, idx) => ({
              id: `${detail.id}:${q.numbers.join("-")}:${idx}`,
              src: audioSrc,
              startSec: c.start,
              endSec: c.end,
              label: c.label,
            }))
          : [{ id: `${detail.id}:${q.numbers.join("-")}:0`, src: audioSrc, startSec: q.clipStart, endSec: q.clipEnd }];
      const passageClip: MediaClipSpec | undefined = block.passageAudio
        ? {
            id: `${detail.id}:${q.numbers.join("-")}:passage`,
            src: audioSrc,
            startSec: block.passageAudio.start,
            endSec: block.passageAudio.end,
            label: "重听整篇",
          }
        : undefined;
      return {
        kind: "choice",
        instruction: block.instruction,
        numbers: q.numbers,
        promptDisplay: block.promptDisplay,
        passageClip,
        sentenceRefs: q.sentenceRefs,
        choice: q,
        options: q.options,
        clips,
        transcript: q.transcript,
        trapDetail: q.trapDetail,
        distractors: q.distractors,
      };
    } else if (block.kind === "matching") {
      const q = block.questions.find((item) => item.number === first);
      if (!q) continue;
      return {
        kind: "matching",
        instruction: block.instruction,
        numbers: [q.number],
        matching: { question: q, block },
        options: block.options,
        clips: [{ id: `${detail.id}:${q.number}:0`, src: audioSrc, startSec: q.clipStart, endSec: q.clipEnd }],
        transcript: q.transcript,
        trapDetail: q.trapDetail,
        distractors: q.distractors,
      };
    } else {
      const q = block.questions.find((item) => item.number === first);
      if (!q) continue;
      return {
        kind: "map",
        instruction: block.instruction,
        numbers: [q.number],
        map: { question: q, block },
        clips: [{ id: `${detail.id}:${q.number}:0`, src: audioSrc, startSec: q.clipStart, endSec: q.clipEnd }],
        transcript: q.transcript,
        trapDetail: q.trapDetail,
        distractors: q.distractors,
      };
    }
  }
  return null;
}

function matchesSearch(query: string, fields: readonly (string | number | null | undefined)[]): boolean {
  const needle = query.trim().toLowerCase();
  if (!needle) return true;
  const haystack = fields
    .filter((f) => f !== null && f !== undefined && String(f).length > 0)
    .map((f) => String(f).toLowerCase())
    .join(" ");
  return needle.split(/\s+/).every((part) => haystack.includes(part));
}

function locateIntensiveBlank(section: Section | undefined, entry: NotebookEntry) {
  if (!section) return null;
  const sentence = section.sentences.find((s) => s.index === entry.sentenceIndex);
  if (!sentence) return null;
  const blank = entry.blankId ? sentence.blanks.find((b) => b.id === entry.blankId) : undefined;
  let start = blank?.charStart ?? -1;
  let end = blank?.charEnd ?? -1;
  if ((start < 0 || end <= start) && entry.answer) {
    const at = sentence.text.toLowerCase().indexOf(entry.answer.toLowerCase());
    if (at >= 0) {
      start = at;
      end = at + entry.answer.length;
    }
  }
  return { sentence, start, end, accepted: blank?.accepted ?? [] };
}

export function deriveWordItems(args: {
  notebook: NotebookStore;
  links: NotebookLinksStore;
  sources: NotebookSourceData;
  sourceFilter: SourceFilter;
  query: string;
}): WordViewItem[] {
  const rawOccurrences: WordOccurrenceView[] = [];

  if (args.sourceFilter === "all" || args.sourceFilter === "intensive") {
    for (const entry of args.notebook.entries) {
      if (entry.kind === "sentence") continue;
      const section = args.sources.sections.get(`${entry.bookId}:${entry.sectionId}`);
      const loc = locateIntensiveBlank(section, entry);
      const nums = section ? { test: section.test, section: section.section } : sectionNumbers(entry.sectionId);
      const bookNumber = bookNumberFromId(entry.bookId);
      const sentenceNum = entry.sentenceIndex + 1;
      const occ: WordOccurrenceView = {
        id: entry.id,
        source: "intensive",
        kind: entry.kind,
        bookId: entry.bookId,
        bookNumber,
        test: nums.test,
        partOrSection: nums.section,
        locationNumber: sentenceNum,
        contextText: loc?.sentence.text ?? null,
        highlightStart: loc?.start ?? -1,
        highlightEnd: loc?.end ?? -1,
        answer: entry.answer,
        accepted: loc?.accepted ?? [],
        input: entry.input,
        errorType: entry.errorType,
        clip: loc ? { id: entry.id, src: sentenceAudioUrl(entry.bookId, loc.sentence.audio) } : null,
        paperRef: null,
        removeAction: { kind: "intensiveEntry", entryId: entry.id },
        createdAt: entry.createdAt,
      };
      if (
        matchesSearch(args.query, [
          occ.answer,
          occ.input,
          occ.contextText,
          ...bookSearchKeywords({ bookId: occ.bookId, bookNumber }, nums.test, nums.section),
          `第 ${sentenceNum} 句`,
        ])
      ) {
        rawOccurrences.push(occ);
      }
    }
  }

  if (args.sourceFilter === "all" || args.sourceFilter === "paper") {
    for (const link of args.links.words) {
      const detail = args.sources.papers.get(link.groupId);
      const found = findPaperCompletionQuestion(detail, link.questionNumber);
      const section = args.sources.sections.get(`${link.bookId}:t${link.test}s${link.part}`);
      const matched = found
        ? matchPaperToIntensiveSentence(section, {
            test: link.test,
            part: link.part,
            questionNumbers: [link.questionNumber],
            answer: found.question.answer,
            transcript: found.question.transcript,
            clipStart: found.question.clipStart,
            clipEnd: found.question.clipEnd,
          })
        : null;

      let contextText: string | null = null;
      let highlightStart = -1;
      let highlightEnd = -1;
      let clip: MediaClipSpec | null = null;

      if (found) {
        const before = found.question.before;
        const ans = found.question.answer;
        const after = found.question.after;
        contextText = `${before}${ans}${after}`;
        highlightStart = before.length;
        highlightEnd = before.length + ans.length;
        if (matched) {
          clip = { id: link.id, src: sentenceAudioUrl(link.bookId, matched.sentence.audio) };
        } else if (detail) {
          clip = {
            id: link.id,
            src: paperAudioUrl(detail.audio),
            startSec: found.question.clipStart,
            endSec: found.question.clipEnd,
          };
        }
      }

      const occ: WordOccurrenceView = {
        id: link.id,
        source: "paper",
        kind: link.kind,
        bookId: link.bookId,
        bookNumber: link.bookNumber,
        test: link.test,
        partOrSection: link.part,
        locationNumber: link.questionNumber,
        contextText,
        highlightStart,
        highlightEnd,
        answer: link.answer,
        accepted: found?.question.accepted ?? [],
        input: link.input,
        errorType: link.errorType,
        clip,
        paperRef: { groupId: link.groupId, attemptId: link.attemptId, questionNumber: link.questionNumber },
        removeAction: { kind: "paperWord", linkId: link.id },
        createdAt: link.createdAt,
      };
      if (
        matchesSearch(args.query, [
          occ.answer,
          occ.input,
          occ.contextText,
          found?.question.transcript,
          ...bookSearchKeywords({ bookId: link.bookId, bookNumber: link.bookNumber }, link.test, link.part),
          `q${link.questionNumber}`,
          `第 ${link.questionNumber} 题`,
        ])
      ) {
        rawOccurrences.push(occ);
      }
    }
  }

  const buckets = new Map<string, WordOccurrenceView[]>();
  for (const occ of rawOccurrences) {
    const key = wordKey(occ.answer);
    const list = buckets.get(key);
    if (list) list.push(occ);
    else buckets.set(key, [occ]);
  }

  const items: WordViewItem[] = [];
  for (const [key, list] of buckets) {
    const sorted = [...list].sort(
      (a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id),
    );
    const latest = sorted[sorted.length - 1];
    if (!latest) continue;
    const wrongCount = sorted.filter((occ) => occ.kind === "wrong").length;
    const acceptedSet = new Set<string>();
    for (const occ of sorted) {
      for (const acc of occ.accepted) acceptedSet.add(acc);
    }
    const redos = args.links.redos
      .filter((r) => r.targetType === "word" && r.targetKey === key)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id));

    items.push({
      id: `word:${key}`,
      key,
      answer: latest.answer,
      accepted: [...acceptedSet],
      wrongCount,
      savedOnly: wrongCount === 0,
      latestAt: latest.createdAt,
      occurrences: sorted,
      redos,
    });
  }

  return items.sort((a, b) => b.latestAt.localeCompare(a.latestAt) || a.key.localeCompare(b.key));
}

export function deriveSentenceItems(args: {
  notebook: NotebookStore;
  links: NotebookLinksStore;
  sources: NotebookSourceData;
  sourceFilter: SourceFilter;
  query: string;
}): SentenceViewItem[] {
  const items: SentenceViewItem[] = [];

  if (args.sourceFilter === "all" || args.sourceFilter === "intensive") {
    for (const entry of args.notebook.entries) {
      if (entry.kind !== "sentence") continue;
      const section = args.sources.sections.get(`${entry.bookId}:${entry.sectionId}`);
      const sentence = section?.sentences.find((s) => s.index === entry.sentenceIndex) ?? null;
      const nums = section ? { test: section.test, section: section.section } : sectionNumbers(entry.sectionId);
      const bookNumber = bookNumberFromId(entry.bookId);
      const sentenceNum = entry.sentenceIndex + 1;
      const item: SentenceViewItem = {
        id: `sent:${entry.id}`,
        source: "intensive",
        bookId: entry.bookId,
        bookNumber,
        test: nums.test,
        partOrSection: nums.section,
        locationLabel: formatIntensiveOriginLabel({ bookId: entry.bookId, bookNumber }, nums.test, nums.section, sentenceNum),
        text: sentence?.text ?? null,
        isExcerpt: false,
        clip: sentence ? { id: entry.id, src: sentenceAudioUrl(entry.bookId, sentence.audio) } : null,
        paperRef: null,
        removeAction: { kind: "intensiveEntry", entryId: entry.id },
        createdAt: entry.createdAt,
      };
      if (
        matchesSearch(args.query, [
          item.text,
          item.locationLabel,
          ...bookSearchKeywords({ bookId: entry.bookId, bookNumber }, nums.test, nums.section),
        ])
      ) {
        items.push(item);
      }
    }
  }

  if (args.sourceFilter === "all" || args.sourceFilter === "paper") {
    for (const link of args.links.sentences) {
      const detail = args.sources.papers.get(link.groupId);
      const snapshot = extractPaperQuestionSnapshot(detail, link.questionNumbers);
      const section = args.sources.sections.get(`${link.bookId}:t${link.test}s${link.part}`);
      const firstClip = snapshot?.clips[0];
      const explicitRef = snapshot?.sentenceRefs?.[0];
      const explicitSection = explicitRef
        ? args.sources.sections.get(`${explicitRef.bookId}:${explicitRef.sectionId}`)
        : undefined;
      const explicitSentence =
        explicitRef && explicitSection
          ? (explicitSection.sentences.find((s) => s.index === explicitRef.sentenceIndex) ?? null)
          : null;
      const matched = explicitSentence
        ? { sentence: explicitSentence, charStart: -1, charEnd: -1 }
        : !explicitRef && snapshot && firstClip?.startSec !== undefined && firstClip.endSec !== undefined
          ? matchPaperToIntensiveSentence(section, {
              test: link.test,
              part: link.part,
              questionNumbers: link.questionNumbers,
              answer: snapshot.completion?.answer,
              transcript: snapshot.transcript,
              clipStart: firstClip.startSec,
              clipEnd: firstClip.endSec,
            })
          : null;

      const qRange =
        link.questionNumbers.length === 1
          ? String(link.questionNumbers[0])
          : `${link.questionNumbers[0]}–${link.questionNumbers[link.questionNumbers.length - 1]}`;
      const text = matched?.sentence.text ?? (snapshot?.transcript ? snapshot.transcript : null);
      const matchedBookId = explicitRef ? explicitRef.bookId : link.bookId;
      const clip: MediaClipSpec | null = matched
        ? { id: link.id, src: sentenceAudioUrl(matchedBookId, matched.sentence.audio) }
        : firstClip
          ? { ...firstClip, id: link.id }
          : null;
      const item: SentenceViewItem = {
        id: `sent:${link.id}`,
        source: "paper",
        bookId: link.bookId,
        bookNumber: link.bookNumber,
        test: link.test,
        partOrSection: link.part,
        locationLabel: formatPaperOriginLabel(
          { bookId: link.bookId, bookNumber: link.bookNumber },
          link.test,
          link.part,
          qRange,
        ),
        text,
        isExcerpt: !matched && text !== null,
        clip,
        paperRef: { groupId: link.groupId, questionNumber: link.questionNumbers[0] ?? 1 },
        removeAction: { kind: "paperSentence", linkId: link.id },
        createdAt: link.createdAt,
      };
      if (
        matchesSearch(args.query, [
          item.text,
          item.locationLabel,
          ...bookSearchKeywords({ bookId: link.bookId, bookNumber: link.bookNumber }, link.test, link.part),
          `q${qRange}`,
        ])
      ) {
        items.push(item);
      }
    }
  }

  return items.sort((a, b) => b.createdAt.localeCompare(a.createdAt) || a.id.localeCompare(b.id));
}

/** 客观判定真题单题状态：不把选错/漏选笼统归为听错了。 */
export function classifyPaperQuestionStatus(
  kind: QuestionKind,
  items: readonly PaperAttemptItem[],
): PaperObjectiveStatus {
  const correctCount = items.filter((item) => item.correct).length;
  if (correctCount === items.length) return "mastered";
  if (items.every((item) => item.input.trim().length === 0)) return "unanswered";
  if (kind === "completion") {
    return items[0]?.errorType ?? "misheard";
  }
  if (items.length > 1) {
    const hasWrongPick = items.some((item) => !item.correct && item.input.trim().length > 0);
    if (correctCount > 0) return hasWrongPick ? "partial" : "missedChoice";
    return hasWrongPick ? "wrongChoice" : "unanswered";
  }
  return "wrongChoice";
}

function listDetailQuestionUnits(detail: PaperGroupDetail): Array<{ kind: QuestionKind; numbers: readonly number[] }> {
  const units: Array<{ kind: QuestionKind; numbers: readonly number[] }> = [];
  for (const block of detail.blocks) {
    if (block.kind === "completion") {
      for (const sec of block.sections) {
        for (const q of sec.questions) units.push({ kind: "completion", numbers: [q.number] });
      }
    } else if (block.kind === "choice") {
      for (const q of block.questions) units.push({ kind: "choice", numbers: q.numbers });
    } else if (block.kind === "matching") {
      for (const q of block.questions) units.push({ kind: "matching", numbers: [q.number] });
    } else {
      for (const q of block.questions) units.push({ kind: "map", numbers: [q.number] });
    }
  }
  return units;
}

export function derivePaperItems(args: {
  activity: PaperActivityStore;
  links: NotebookLinksStore;
  sources: NotebookSourceData;
  kindFilter: PaperKindFilter;
  query: string;
}): PaperViewItem[] {
  const tombstones = new Set(args.links.removedPaperAttempts);
  const savedByKey = new Map(args.links.savedQuestions.map((s) => [s.id, s]));

  interface Bucket {
    questionKey: string;
    groupId: string;
    bookId: string;
    bookNumber: number;
    test: number;
    part: number;
    numbers: readonly number[];
    snapshot: PaperQuestionSnapshot | null;
    history: PaperAttemptHistoryItem[];
    seenAttempts: Set<string>;
  }

  const buckets = new Map<string, Bucket>();

  function ensureBucket(meta: {
    groupId: string;
    bookId: string;
    bookNumber: number;
    test: number;
    part: number;
    numbers: readonly number[];
  }): Bucket {
    const sorted = sortQuestionNumbers(meta.numbers);
    const key = paperQuestionKey(meta.groupId, sorted);
    const existing = buckets.get(key);
    if (existing) return existing;
    const detail = args.sources.papers.get(meta.groupId);
    const created: Bucket = {
      questionKey: key,
      groupId: meta.groupId,
      bookId: meta.bookId,
      bookNumber: meta.bookNumber,
      test: meta.test,
      part: meta.part,
      numbers: sorted,
      snapshot: extractPaperQuestionSnapshot(detail, sorted),
      history: [],
      seenAttempts: new Set(),
    };
    buckets.set(key, created);
    return created;
  }

  // 1. 从正式交卷历史收录错题、部分答对和整题未答（草稿永不进入）
  for (const attempt of args.activity.attempts) {
    const detail = args.sources.papers.get(attempt.groupId);
    const itemByNum = new Map(attempt.items.map((item) => [item.number, item]));

    if (detail) {
      for (const unit of listDetailQuestionUnits(detail)) {
        const unitItems = unit.numbers.map(
          (n) => itemByNum.get(n) ?? { number: n, input: "", correct: false, errorType: "empty" as const },
        );
        const allCorrect = unitItems.every((it) => it.correct);
        if (allCorrect) continue;
        const qKey = paperQuestionKey(detail.id, unit.numbers);
        const tombstoneId = paperAttemptRecordId(attempt.id, qKey);
        if (tombstones.has(tombstoneId)) continue;

        const bucket = ensureBucket({
          groupId: detail.id,
          bookId: detail.bookId,
          bookNumber: detail.bookNumber,
          test: detail.test,
          part: detail.part,
          numbers: unit.numbers,
        });
        if (bucket.seenAttempts.has(attempt.id)) continue;
        bucket.seenAttempts.add(attempt.id);

        const correctCount = unitItems.filter((it) => it.correct).length;
        bucket.history.push({
          id: tombstoneId,
          origin: "official",
          attemptId: attempt.id,
          correctCount,
          totalCount: unitItems.length,
          allCorrect: false,
          status: classifyPaperQuestionStatus(unit.kind, unitItems),
          items: unitItems,
          createdAt: attempt.submittedAt,
          removeAction: { kind: "paperAttempt", tombstoneId },
        });
      }
    } else {
      const m = /^((?:cam|cet[46]y)(\d+))-t(\d+)-p(\d+)-/.exec(attempt.groupId);
      const bookId = m?.[1] ?? "";
      const bookNumber = Number(m?.[2] ?? 0);
      const test = Number(m?.[3] ?? 0);
      const part = Number(m?.[4] ?? 0);
      for (const item of attempt.items) {
        if (item.correct) continue;
        const qKey = paperQuestionKey(attempt.groupId, [item.number]);
        const tombstoneId = paperAttemptRecordId(attempt.id, qKey);
        if (tombstones.has(tombstoneId)) continue;
        const bucket = ensureBucket({
          groupId: attempt.groupId,
          bookId,
          bookNumber,
          test,
          part,
          numbers: [item.number],
        });
        if (bucket.seenAttempts.has(attempt.id)) continue;
        bucket.seenAttempts.add(attempt.id);
        bucket.history.push({
          id: tombstoneId,
          origin: "official",
          attemptId: attempt.id,
          correctCount: 0,
          totalCount: 1,
          allCorrect: false,
          status: item.input.trim().length === 0 ? "unanswered" : (item.errorType ?? "wrongChoice"),
          items: [item],
          createdAt: attempt.submittedAt,
          removeAction: { kind: "paperAttempt", tombstoneId },
        });
      }
    }
  }

  // 2. 合并手动收藏的真题（包括答对但没把握的题）
  for (const saved of args.links.savedQuestions) {
    ensureBucket({
      groupId: saved.groupId,
      bookId: saved.bookId,
      bookNumber: saved.bookNumber,
      test: saved.test,
      part: saved.part,
      numbers: saved.questionNumbers,
    });
  }

  // 3. 合并独立重练记录
  for (const redo of args.links.redos) {
    if (redo.targetType !== "paper") continue;
    const bucket = buckets.get(redo.targetKey);
    if (!bucket) continue;
    const redoItems: readonly PaperAttemptItem[] =
      redo.items && redo.items.length > 0
        ? redo.items
        : [{ number: bucket.numbers[0] ?? 1, input: redo.input, correct: redo.correct, errorType: redo.errorType }];
    const kind = bucket.snapshot?.kind ?? "completion";
    const correctCount = redoItems.filter((it) => it.correct).length;
    bucket.history.push({
      id: redo.id,
      origin: "redo",
      attemptId: null,
      correctCount,
      totalCount: redoItems.length,
      allCorrect: redo.correct,
      status: redo.correct ? "mastered" : classifyPaperQuestionStatus(kind, redoItems),
      items: redoItems,
      createdAt: redo.createdAt,
      removeAction: { kind: "redo", redoId: redo.id },
    });
  }

  const results: PaperViewItem[] = [];
  for (const bucket of buckets.values()) {
    const saved = savedByKey.get(bucket.questionKey) ?? null;
    if (bucket.history.length === 0 && !saved) continue;

    const kind = bucket.snapshot?.kind ?? null;
    if (args.kindFilter !== "all" && kind !== args.kindFilter) continue;

    const sortedHistory = [...bucket.history].sort(
      (a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id),
    );
    const latestHistory = sortedHistory[0] ?? null;
    const latestRedo = sortedHistory.find((h) => h.origin === "redo") ?? null;
    const latestAt =
      latestHistory && saved
        ? latestHistory.createdAt >= saved.createdAt
          ? latestHistory.createdAt
          : saved.createdAt
        : (latestHistory?.createdAt ?? saved?.createdAt ?? "");

    const wrongCount = sortedHistory.filter((h) => !h.allCorrect).length;
    const mastered = Boolean(latestRedo?.allCorrect);
    const latestStatus: PaperObjectiveStatus | "saved" = mastered
      ? "mastered"
      : latestHistory
        ? latestHistory.status
        : "saved";

    const qLabel =
      bucket.numbers.length === 1
        ? String(bucket.numbers[0])
        : `${bucket.numbers[0]}–${bucket.numbers[bucket.numbers.length - 1]}`;
    const stemText =
      bucket.snapshot?.completion
        ? `${bucket.snapshot.completion.before}${bucket.snapshot.completion.after}`
        : bucket.snapshot?.choice?.prompt ??
          bucket.snapshot?.matching?.question.prompt ??
          bucket.snapshot?.map?.question.prompt ??
          "";

    if (
      !matchesSearch(args.query, [
        stemText,
        bucket.snapshot?.transcript,
        ...bookSearchKeywords({ bookId: bucket.bookId, bookNumber: bucket.bookNumber }, bucket.test, bucket.part),
        `q${qLabel}`,
        `第 ${qLabel} 题`,
        ...bucket.numbers.map((n) => `q${n} ${n}`),
      ])
    ) {
      continue;
    }

    results.push({
      id: `paper:${bucket.questionKey}`,
      questionKey: bucket.questionKey,
      groupId: bucket.groupId,
      bookId: bucket.bookId,
      bookNumber: bucket.bookNumber,
      test: bucket.test,
      part: bucket.part,
      numbers: bucket.numbers,
      kind,
      bookmarked: Boolean(saved),
      mastered,
      wrongCount,
      latestStatus,
      latestAt,
      snapshot: bucket.snapshot,
      history: sortedHistory,
      removeBookmarkAction: saved ? { kind: "savedQuestion", questionKey: bucket.questionKey } : null,
    });
  }

  return results.sort((a, b) => b.latestAt.localeCompare(a.latestAt) || a.id.localeCompare(b.id));
}
