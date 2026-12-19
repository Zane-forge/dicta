import { useCallback, useEffect, useRef, useState } from "react";
import { useOptionalAuthSync } from "../../components/AuthSyncProvider";
import type { Section } from "../../content/types";
import { epochOf, loadNotebook } from "../../lib/notebook";
import {
  emptySectionProgress,
  loadProgress,
  saveSectionProgress,
  sectionProgressKey,
  type ProgressStore,
  type SectionProgress,
} from "../../lib/storage";
import { getActiveScope, getLearningStorage } from "../../lib/sync/scopedStorage";
import {
  acceptSkipped,
  cancelCountdown,
  changeInput,
  createSession,
  goFillSkipped,
  goNext,
  goPrevious,
  redoSentence,
  revealSentence,
  submitSentence,
  type PracticeMode,
  type SessionState,
  type StepResult,
} from "./session";
import { deriveView, type PracticeView } from "./view";

export function usePractice(
  bookId: string,
  section: Section,
  initialStore: ProgressStore,
  mode: PracticeMode,
  onFinish: () => void,
  initialSentenceIndex?: number | null,
): {
  view: PracticeView;
  setBlank: (blankId: string, value: string) => void;
  submit: () => { before: SessionState; after: SessionState } | null;
  next: () => void;
  previous: () => void;
  cancelCountdown: () => void;
  redo: () => void;
  reveal: () => void;
  fillSkipped: () => void;
  finishAnyway: () => void;
} {
  const onFinishRef = useRef(onFinish);
  onFinishRef.current = onFinish;
  const dataVersion = useOptionalAuthSync()?.dataVersion ?? 0;
  const progressKey = sectionProgressKey(bookId, section.id);
  const mountedScopeRef = useRef(getActiveScope());
  const mountedEpochRef = useRef(epochOf(loadNotebook(getLearningStorage()), bookId, section.id));
  const [session, setSession] = useState<SessionState>(() =>
    createSession(section, initialStore.sections[progressKey] ?? emptySectionProgress(), mode, initialSentenceIndex),
  );
  const sessionRef = useRef(session);
  const lastVersionRef = useRef(dataVersion);

  const persist = useCallback(
    (progress: SectionProgress) => {
      // 盲听只在内存里移动句序，不能把听写进度、答案或完成时间写回本地。
      if (mode === "blind") return;
      const storage = getLearningStorage();
      if (getActiveScope() !== mountedScopeRef.current) return;
      if (epochOf(loadNotebook(storage), bookId, section.id) !== mountedEpochRef.current) return;
      saveSectionProgress(progressKey, progress, storage);
    },
    [bookId, mode, progressKey, section.id],
  );

  useEffect(() => {
    if (lastVersionRef.current === dataVersion) return;
    lastVersionRef.current = dataVersion;
    const storage = getLearningStorage();
    if (getActiveScope() !== mountedScopeRef.current) return;
    if (epochOf(loadNotebook(storage), bookId, section.id) !== mountedEpochRef.current) return;
    const remoteSec = loadProgress(storage).store.sections[progressKey];
    if (!remoteSec) return;
    const cur = sessionRef.current.progress;
    const nextProgress: SectionProgress = {
      currentIndex: cur.currentIndex,
      inputs: { ...remoteSec.inputs, ...cur.inputs },
      firstResults: { ...remoteSec.firstResults, ...cur.firstResults },
      retryResults: { ...remoteSec.retryResults, ...cur.retryResults },
      revealed: [...new Set([...cur.revealed, ...remoteSec.revealed])].sort((a, b) => a - b),
      completedAt: cur.completedAt ?? remoteSec.completedAt,
    };
    if (JSON.stringify(nextProgress) === JSON.stringify(cur)) return;
    const nextState = { ...sessionRef.current, progress: nextProgress };
    sessionRef.current = nextState;
    setSession(nextState);
  }, [bookId, dataVersion, progressKey, section.id]);

  const apply = useCallback(
    (reducer: (current: SessionState) => StepResult) => {
      const result = reducer(sessionRef.current);
      sessionRef.current = result.state;
      setSession(result.state);
      persist(result.state.progress);
      if (result.finished) onFinishRef.current();
      return result;
    },
    [persist],
  );

  useEffect(() => {
    // 从真题复盘定向跳句时，仅浏览不立刻改写原有的续练位置；等用户实际输入、提交或切句再写入。
    if (initialSentenceIndex !== null && initialSentenceIndex !== undefined) return;
    persist(sessionRef.current.progress);
  }, [persist, initialSentenceIndex]);

  useEffect(() => {
    const seconds = session.countdown;
    if (seconds === null || seconds <= 0) return;
    const timer = window.setTimeout(() => {
      const current = sessionRef.current;
      if (current.countdown !== seconds) return;
      const nextState = { ...current, countdown: seconds - 1 };
      sessionRef.current = nextState;
      setSession(nextState);
    }, 1000);
    return () => window.clearTimeout(timer);
  }, [session.countdown]);

  useEffect(() => {
    if (session.countdown !== 0) return;
    if (sessionRef.current.countdown !== 0) return;
    apply((current) => goNext(current, section, mode, new Date().toISOString()));
  }, [session.countdown, section, mode, apply]);

  return {
    view: deriveView(section, session, mode),
    setBlank: (blankId, value) => apply((current) => changeInput(current, blankId, value)),
    submit: () => {
      const before = sessionRef.current;
      const result = apply((current) => submitSentence(current, section, mode));
      if (result.state === before) return null;
      return { before, after: result.state };
    },
    next: () => apply((current) => goNext(current, section, mode, new Date().toISOString())),
    previous: () => apply((current) => goPrevious(current, section, mode)),
    cancelCountdown: () => apply((current) => cancelCountdown(current)),
    redo: () => apply((current) => redoSentence(current, section, mode)),
    reveal: () => apply((current) => revealSentence(current)),
    fillSkipped: () => apply((current) => goFillSkipped(current, section)),
    finishAnyway: () => apply((current) => acceptSkipped(current, section, new Date().toISOString())),
  };
}
