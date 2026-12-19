import type { Section } from "../../content/types";
import {
  epochOf,
  firstWrongId,
  sentenceWrongCount,
  submissionIdFor,
  type NotebookStore,
  type WrongDraft,
} from "../../lib/notebook";
import { activeBlanks, findSentence, type PracticeMode, type SessionState } from "../practice/session";

/**
 * 只收这次真正判完、而且没写对的空。未作答和写错同一套。
 * 没提交的草稿没有新成绩，这里不会产生条目。
 */
export function captureWrongDrafts(args: {
  before: SessionState;
  after: SessionState;
  section: Section;
  mode: PracticeMode;
  bookId: string;
  store: NotebookStore;
  now: string;
}): WrongDraft[] {
  if (args.mode === "blind" || args.after === args.before) return [];
  const sentence = findSentence(args.section, args.before.progress.currentIndex);
  if (!sentence) return [];
  const blanks = activeBlanks(sentence, args.before.progress, args.mode);
  const again = args.mode === "retry" || args.before.redoing;
  const epoch = epochOf(args.store, args.bookId, args.section.id);
  const prior = sentenceWrongCount(args.store, args.bookId, args.section.id, sentence.index);
  const submissionId = submissionIdFor({
    again,
    epoch,
    bookId: args.bookId,
    sectionId: args.section.id,
    sentenceIndex: sentence.index,
    priorSentenceWrongs: prior,
  });
  const drafts: WrongDraft[] = [];
  for (const blank of blanks) {
    const prev = again ? args.before.progress.retryResults[blank.id] : args.before.progress.firstResults[blank.id];
    const next = again ? args.after.progress.retryResults[blank.id] : args.after.progress.firstResults[blank.id];
    if (!next?.result.errorType || next.result.correct) continue;
    if (!(args.before.redoing || prev === undefined)) continue;
    drafts.push({
      id: again
        ? `wrong-again:${submissionId}:${blank.id}`
        : firstWrongId(epoch, args.bookId, args.section.id, blank.id),
      submissionId,
      bookId: args.bookId,
      sectionId: args.section.id,
      sentenceIndex: sentence.index,
      blankId: blank.id,
      answer: blank.answer,
      input: next.input,
      errorType: next.result.errorType,
      epoch,
      createdAt: args.now,
    });
  }
  return drafts;
}
