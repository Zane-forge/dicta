import { loadPaperCatalog } from "../../lib/papers/content";
import { loadPaperBundle } from "../../lib/papers/load";
import { readPaperActivityStore, toPaperActivity } from "../../lib/papers/storage";
import { getLearningStorage } from "../../lib/sync/scopedStorage";
import type { PaperActivity, PaperDataSource, QuestionGroup } from "../../lib/papers/types";
import { ALT_ACTIVITY, ALT_GROUPS, MOCK_ACTIVITY, MOCK_GROUPS } from "./mockData";

export const EMPTY_PAPER_ACTIVITY: PaperActivity = { drafts: [], attempts: [] };

export function paperSource(groups: readonly QuestionGroup[], activity: PaperActivity): PaperDataSource {
  return {
    listGroups: () => Promise.resolve(groups),
    loadActivity: () => Promise.resolve(activity),
  };
}

export const realPaperSource: PaperDataSource = {
  listGroups: () => loadPaperCatalog(),
  loadActivity: () => Promise.resolve(toPaperActivity(readPaperActivityStore(getLearningStorage()))),
};

export const mockPaperSource = paperSource(MOCK_GROUPS, MOCK_ACTIVITY);
export const emptyPaperSource = paperSource([], EMPTY_PAPER_ACTIVITY);
export const idlePaperSource = paperSource(MOCK_GROUPS, EMPTY_PAPER_ACTIVITY);
export const alternatePaperSource = paperSource(ALT_GROUPS, ALT_ACTIVITY);

export const failingPaperSource: PaperDataSource = {
  listGroups: () => Promise.reject(new Error("unavailable")),
  loadActivity: () => Promise.reject(new Error("unavailable")),
};

export const invalidPaperSource: PaperDataSource = {
  listGroups: () => Promise.resolve([{ id: "bad" } as unknown as QuestionGroup]),
  loadActivity: () => Promise.resolve(EMPTY_PAPER_ACTIVITY),
};

export { loadPaperBundle };
