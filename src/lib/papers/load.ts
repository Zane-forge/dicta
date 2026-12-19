import { isPaperActivity, isQuestionGroup, type PaperActivity, type PaperDataSource, type QuestionGroup } from "./types";

export type LoadedPapers =
  | { ok: true; groups: readonly QuestionGroup[]; activity: PaperActivity }
  | { ok: false };

/** 目录或记录不合契约时当成读取失败，让页面走重试，而不是渲染半份数据。 */
export async function loadPaperBundle(source: PaperDataSource): Promise<LoadedPapers> {
  try {
    const [groups, activity] = await Promise.all([source.listGroups(), source.loadActivity()]);
    if (!Array.isArray(groups) || !groups.every((group) => isQuestionGroup(group))) return { ok: false };
    if (!isPaperActivity(activity)) return { ok: false };
    return { ok: true, groups, activity };
  } catch {
    return { ok: false };
  }
}
