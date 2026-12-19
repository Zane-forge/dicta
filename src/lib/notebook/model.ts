import type {
  FirstWrongDraft,
  NotebookEntry,
  NotebookStore,
  SavedDraft,
  SentenceDraft,
  WrongDraft,
} from "./types";

export function emptyNotebook(): NotebookStore {
  return { version: 1, epochs: {}, entries: [] };
}

export function sectionEpochKey(bookId: string, sectionId: string): string {
  return `${bookId}:${sectionId}`;
}

export function epochOf(store: NotebookStore, bookId: string, sectionId: string): number {
  return store.epochs[sectionEpochKey(bookId, sectionId)] ?? 0;
}

/** 合并展示只折叠大小写和连续空白，短语保持一整条。 */
export function wordKey(answer: string): string {
  return answer.trim().replace(/\s+/g, " ").toLowerCase();
}

export function firstWrongId(epoch: number, bookId: string, sectionId: string, blankId: string): string {
  return `wrong-first:${epoch}:${bookId}:${sectionId}:${blankId}`;
}

export function savedWordId(bookId: string, sectionId: string, blankId: string): string {
  return `saved:${bookId}:${sectionId}:${blankId}`;
}

export function sentenceEntryId(bookId: string, sectionId: string, sentenceIndex: number): string {
  return `sentence:${bookId}:${sectionId}:${sentenceIndex}`;
}

export function hasEntry(store: NotebookStore, id: string): boolean {
  return store.entries.some((entry) => entry.id === id);
}

export function hasFirstWrong(
  store: NotebookStore,
  epoch: number,
  bookId: string,
  sectionId: string,
  blankId: string,
): boolean {
  return hasEntry(store, firstWrongId(epoch, bookId, sectionId, blankId));
}

export function sentenceWrongCount(
  store: NotebookStore,
  bookId: string,
  sectionId: string,
  sentenceIndex: number,
): number {
  return store.entries.filter(
    (entry) =>
      entry.kind === "wrong" &&
      entry.bookId === bookId &&
      entry.sectionId === sectionId &&
      entry.sentenceIndex === sentenceIndex,
  ).length;
}

export function submissionIdFor(args: {
  again: boolean;
  epoch: number;
  bookId: string;
  sectionId: string;
  sentenceIndex: number;
  priorSentenceWrongs: number;
}): string {
  const base = `${args.epoch}:${args.bookId}:${args.sectionId}:${args.sentenceIndex}`;
  if (!args.again) return `first:${base}`;
  return `again:${base}:${args.priorSentenceWrongs}`;
}

/** 整篇重练留着旧记录，只让下一轮首次作答用新的世代。 */
export function notePracticeReset(store: NotebookStore, bookId: string, sectionId: string): NotebookStore {
  const key = sectionEpochKey(bookId, sectionId);
  const current = store.epochs[key] ?? 0;
  return { ...store, epochs: { ...store.epochs, [key]: current + 1 } };
}

export function recordWrongs(
  store: NotebookStore,
  drafts: readonly WrongDraft[],
): { store: NotebookStore; added: NotebookEntry[] } {
  const submissionId = drafts[0]?.submissionId;
  if (!submissionId || drafts.some((draft) => draft.submissionId !== submissionId)) {
    return { store, added: [] };
  }
  if (store.entries.some((entry) => entry.kind === "wrong" && entry.submissionId === submissionId)) {
    return { store, added: [] };
  }
  const known = new Set(store.entries.map((entry) => entry.id));
  const added: NotebookEntry[] = [];
  for (const draft of drafts) {
    if (known.has(draft.id)) continue;
    added.push({ ...draft, kind: "wrong" });
    known.add(draft.id);
  }
  if (added.length === 0) return { store, added: [] };
  return { store: { ...store, entries: [...store.entries, ...added] }, added };
}

/** 补的是首答那一条。已经在本里的不再计一次。 */
export function supplementWrongs(
  store: NotebookStore,
  drafts: readonly FirstWrongDraft[],
): { store: NotebookStore; added: NotebookEntry[] } {
  const known = new Set(store.entries.map((entry) => entry.id));
  const added: NotebookEntry[] = [];
  for (const draft of drafts) {
    const id = firstWrongId(draft.epoch, draft.bookId, draft.sectionId, draft.blankId);
    if (known.has(id)) continue;
    const entry: NotebookEntry = {
      ...draft,
      id,
      kind: "wrong",
      submissionId: `supplement:${id}`,
    };
    added.push(entry);
    known.add(id);
  }
  if (added.length === 0) return { store, added: [] };
  return { store: { ...store, entries: [...store.entries, ...added] }, added };
}

export function putSavedWord(store: NotebookStore, draft: SavedDraft, on: boolean): NotebookStore {
  const id = savedWordId(draft.bookId, draft.sectionId, draft.blankId);
  const exists = hasEntry(store, id);
  if (on === exists) return store;
  if (!on) return { ...store, entries: store.entries.filter((entry) => entry.id !== id) };
  const entry: NotebookEntry = {
    ...draft,
    id,
    kind: "saved",
    submissionId: id,
    errorType: null,
  };
  return { ...store, entries: [...store.entries, entry] };
}

export function putSentence(store: NotebookStore, draft: SentenceDraft, on: boolean): NotebookStore {
  const id = sentenceEntryId(draft.bookId, draft.sectionId, draft.sentenceIndex);
  const exists = hasEntry(store, id);
  if (on === exists) return store;
  if (!on) return { ...store, entries: store.entries.filter((entry) => entry.id !== id) };
  const entry: NotebookEntry = {
    id,
    submissionId: id,
    kind: "sentence",
    bookId: draft.bookId,
    sectionId: draft.sectionId,
    sentenceIndex: draft.sentenceIndex,
    blankId: "",
    answer: "",
    input: "",
    errorType: null,
    epoch: draft.epoch,
    createdAt: draft.createdAt,
  };
  return { ...store, entries: [...store.entries, entry] };
}

export function undoSubmission(store: NotebookStore, submissionId: string): NotebookStore {
  const entries = store.entries.filter((entry) => entry.submissionId !== submissionId);
  if (entries.length === store.entries.length) return store;
  return { ...store, entries };
}

export function removeEntry(store: NotebookStore, id: string): { store: NotebookStore; removed: NotebookEntry | null } {
  const removed = store.entries.find((entry) => entry.id === id) ?? null;
  if (!removed) return { store, removed: null };
  return { store: { ...store, entries: store.entries.filter((entry) => entry.id !== id) }, removed };
}

export function restoreEntry(store: NotebookStore, entry: NotebookEntry): NotebookStore {
  if (hasEntry(store, entry.id)) return store;
  return { ...store, entries: [...store.entries, entry] };
}

export interface WordGroup {
  key: string;
  answer: string;
  wrongCount: number;
  savedOnly: boolean;
  latestAt: string;
  entries: NotebookEntry[];
}

export interface NotebookGroups {
  words: WordGroup[];
  sentences: NotebookEntry[];
}

export function distinctPieces(entries: readonly NotebookEntry[]): number {
  return new Set(entries.map((entry) => `${entry.bookId}:${entry.sectionId}`)).size;
}

export function groupNotebook(store: NotebookStore): NotebookGroups {
  const buckets = new Map<string, NotebookEntry[]>();
  const sentences: NotebookEntry[] = [];
  for (const entry of store.entries) {
    if (entry.kind === "sentence") {
      sentences.push(entry);
      continue;
    }
    const key = wordKey(entry.answer);
    const list = buckets.get(key);
    if (list) list.push(entry);
    else buckets.set(key, [entry]);
  }
  const words: WordGroup[] = [];
  for (const [key, entries] of buckets) {
    const sorted = [...entries].sort(byTime);
    const latest = sorted[sorted.length - 1] ?? sorted[0];
    if (!latest) continue;
    const wrongCount = sorted.filter((entry) => entry.kind === "wrong").length;
    words.push({
      key,
      answer: latest.answer,
      wrongCount,
      savedOnly: wrongCount === 0,
      latestAt: latest.createdAt,
      entries: sorted,
    });
  }
  words.sort((left, right) => right.latestAt.localeCompare(left.latestAt) || left.key.localeCompare(right.key));
  sentences.sort((left, right) => right.createdAt.localeCompare(left.createdAt) || left.id.localeCompare(right.id));
  return { words, sentences };
}

function byTime(left: NotebookEntry, right: NotebookEntry): number {
  return left.createdAt.localeCompare(right.createdAt) || left.id.localeCompare(right.id);
}
