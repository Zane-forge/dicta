import { useCallback, useEffect, useRef, useState } from "react";
import { useAuthSync } from "../../components/AuthSyncProvider";
import { AUTO_NEXT_SECONDS } from "../../config";
import type { Section } from "../../content/types";
import { copy } from "../../copy";
import { submitDialogueSentence, fetchDialoguePart } from "../../lib/dialogue/api";
import { buildDialogueSection, revealFromGrade, type RevealedSentence } from "../../lib/dialogue/sentence";
import { readDialoguePart, writeDialoguePart } from "../../lib/dialogue/progress";
import type { DialoguePartPayload } from "../../lib/dialogue/types";
import { ApiError } from "../../lib/auth/types";
import { emptySectionProgress, type SectionProgress } from "../../lib/storage";
import {
  activeBlanks,
  cancelCountdown,
  changeInput,
  createSession,
  findSentence,
  goFillSkipped,
  goNext,
  goPrevious,
  redoSentence,
  revealSentence,
  type PracticeMode,
  type SessionState,
  type StepResult,
} from "../practice/session";
import { deriveView, type PracticeView } from "../practice/view";

function revealedMap(items: readonly RevealedSentence[]): Map<number, RevealedSentence> {
  return new Map(items.map((item) => [item.index, item]));
}

export function useDialoguePractice(jobId: string, partNo: number) {
  const userId = useAuthSync().user?.id;
  const [status, setStatus] = useState<"loading" | "error" | "ready">("loading");
  const [message, setMessage] = useState("");
  const [section, setSection] = useState<Section | null>(null);
  const [session, setSession] = useState<SessionState | null>(null);
  const [mode, setMode] = useState<PracticeMode>("normal");
  const [screen, setScreen] = useState<"practice" | "result">("practice");
  const [grading, setGrading] = useState(false);
  const [gradeError, setGradeError] = useState<string | null>(null);
  const sectionRef = useRef<Section | null>(null);
  const sessionRef = useRef<SessionState | null>(null);
  const modeRef = useRef<PracticeMode>("normal");
  const screenRef = useRef<"practice" | "result">("practice");
  const partRef = useRef<DialoguePartPayload | null>(null);
  const revealedRef = useRef<Map<number, RevealedSentence>>(new Map());
  const gradingRef = useRef(false);

  const persist = useCallback(
    (next: SessionState, nextScreen: "practice" | "result", nextMode: PracticeMode) => {
      writeDialoguePart(jobId, partNo, {
        screen: nextScreen,
        mode: nextMode === "retry" ? "retry" : "normal",
        progress: next.progress,
        revealed: [...revealedRef.current.values()],
      });
    },
    [jobId, partNo],
  );

  const commit = useCallback(
    (next: SessionState, nextScreen: "practice" | "result", nextMode: PracticeMode = modeRef.current) => {
      sessionRef.current = next;
      screenRef.current = nextScreen;
      modeRef.current = nextMode;
      setSession(next);
      setScreen(nextScreen);
      setMode(nextMode);
      persist(next, nextScreen, nextMode);
    },
    [persist],
  );

  useEffect(() => {
    let cancelled = false;
    setStatus("loading");
    setMessage("");
    fetchDialoguePart(jobId, partNo, userId)
      .then((part) => {
        if (cancelled) return;
        const record = readDialoguePart(jobId, partNo);
        const revealed = revealedMap(record.revealed);
        const nextSection = buildDialogueSection(part, revealed);
        const nextMode: PracticeMode = record.mode === "retry" ? "retry" : "normal";
        const nextSession = createSession(nextSection, record.progress, nextMode);
        partRef.current = part;
        revealedRef.current = revealed;
        sectionRef.current = nextSection;
        sessionRef.current = nextSession;
        modeRef.current = nextMode;
        screenRef.current = record.screen;
        setSection(nextSection);
        setSession(nextSession);
        setMode(nextMode);
        setScreen(record.screen);
        setStatus("ready");
        persist(nextSession, record.screen, nextMode);
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        setStatus("error");
        setMessage(error instanceof ApiError && error.code === "PART_NOT_READY" ? copy.dialoguePartNotReady : copy.dialoguePartMissing);
      });
    return () => {
      cancelled = true;
    };
  }, [jobId, partNo, persist, userId]);

  const apply = useCallback(
    (reducer: (current: SessionState) => StepResult) => {
      const current = sessionRef.current;
      const currentSection = sectionRef.current;
      if (!current || !currentSection) return null;
      const result = reducer(current);
      const nextScreen = result.finished ? "result" : screenRef.current;
      commit(result.state, nextScreen);
      return result;
    },
    [commit],
  );

  useEffect(() => {
    const seconds = session?.countdown;
    if (seconds === null || seconds === undefined || seconds <= 0) return;
    const timer = window.setTimeout(() => {
      const current = sessionRef.current;
      if (!current || current.countdown !== seconds) return;
      const next = { ...current, countdown: seconds - 1 };
      sessionRef.current = next;
      setSession(next);
    }, 1000);
    return () => window.clearTimeout(timer);
  }, [session?.countdown]);

  useEffect(() => {
    if (session?.countdown !== 0) return;
    const currentSection = sectionRef.current;
    if (!currentSection) return;
    apply((current) => goNext(current, currentSection, modeRef.current, new Date().toISOString()));
  }, [apply, session?.countdown]);

  async function gradeSentence(sentenceIndex: number, inputs: Record<string, string>, progress: SectionProgress, recordRetry: boolean) {
    const part = partRef.current;
    const currentSection = sectionRef.current;
    if (!part || !currentSection) throw new Error("missing");
    const source = currentSection.sentences.find((item) => item.index === sentenceIndex);
    const grade = await submitDialogueSentence({
      jobId,
      partNo,
      sentenceIndex,
      inputs,
      expectedUserId: userId,
    });
    const revealed = revealFromGrade(source?.audio ?? "", source?.start ?? 0, source?.end ?? 0, grade);
    revealedRef.current.set(sentenceIndex, revealed);
    const nextSection = buildDialogueSection(part, revealedRef.current);
    sectionRef.current = nextSection;
    setSection(nextSection);
    const firstResults = { ...progress.firstResults };
    const retryResults = { ...progress.retryResults };
    let allCorrect = grade.blanks.length > 0;
    for (const blank of grade.blanks) {
      const attempt = { input: blank.input, result: { correct: blank.correct, errorType: blank.errorType } };
      if (!attempt.result.correct) allCorrect = false;
      if (recordRetry) retryResults[blank.id] = attempt;
      else if (!firstResults[blank.id]) firstResults[blank.id] = attempt;
    }
    return { progress: { ...progress, firstResults, retryResults }, allCorrect };
  }

  async function submit() {
    const current = sessionRef.current;
    const currentSection = sectionRef.current;
    if (!current || !currentSection || gradingRef.current || modeRef.current === "blind") return;
    const sentence = findSentence(currentSection, current.progress.currentIndex);
    if (!sentence) return;
    const blanks = activeBlanks(sentence, current.progress, modeRef.current);
    if (blanks.length === 0) return;
    const recordRetry = modeRef.current === "retry" || current.redoing;
    if (!recordRetry && blanks.every((blank) => current.progress.firstResults[blank.id])) return;
    gradingRef.current = true;
    setGrading(true);
    setGradeError(null);
    try {
      const inputs = Object.fromEntries(blanks.map((blank) => [blank.id, current.progress.inputs[blank.id] ?? ""]));
      const graded = await gradeSentence(sentence.index, inputs, current.progress, recordRetry);
      const latest = sessionRef.current ?? current;
      commit(
        {
          ...latest,
          redoing: false,
          countdown: graded.allCorrect ? AUTO_NEXT_SECONDS : null,
          progress: { ...latest.progress, firstResults: graded.progress.firstResults, retryResults: graded.progress.retryResults },
        },
        screenRef.current,
      );
    } catch {
      setGradeError(copy.dialogueGradeFailed);
    } finally {
      gradingRef.current = false;
      setGrading(false);
    }
  }

  async function finishAnyway() {
    const current = sessionRef.current;
    const currentSection = sectionRef.current;
    if (!current || !currentSection || gradingRef.current) return;
    gradingRef.current = true;
    setGrading(true);
    setGradeError(null);
    try {
      let progress = current.progress;
      for (const sentence of currentSection.sentences) {
        if (sentence.blanks.length === 0) continue;
        if (sentence.blanks.every((blank) => progress.firstResults[blank.id])) continue;
        const inputs = Object.fromEntries(sentence.blanks.map((blank) => [blank.id, progress.inputs[blank.id] ?? ""]));
        const graded = await gradeSentence(sentence.index, inputs, progress, false);
        progress = graded.progress;
      }
      const latest = sessionRef.current ?? current;
      commit(
        {
          ...latest,
          redoing: false,
          countdown: null,
          promptSkipped: false,
          progress: { ...progress, completedAt: progress.completedAt ?? new Date().toISOString() },
        },
        "result",
      );
    } catch {
      setGradeError(copy.dialogueGradeFailed);
    } finally {
      gradingRef.current = false;
      setGrading(false);
    }
  }

  function reset() {
    const part = partRef.current;
    if (!part) return;
    revealedRef.current = new Map();
    const nextSection = buildDialogueSection(part, revealedRef.current);
    const nextSession = createSession(nextSection, emptySectionProgress(), "normal");
    sectionRef.current = nextSection;
    setSection(nextSection);
    commit(nextSession, "practice", "normal");
  }

  function enterRetry() {
    const currentSection = sectionRef.current;
    const current = sessionRef.current;
    if (!currentSection || !current) return;
    commit(createSession(currentSection, current.progress, "retry"), "practice", "retry");
  }

  const view: PracticeView | null = section && session ? deriveView(section, session, mode) : null;

  return {
    status,
    message,
    view,
    section,
    session,
    screen,
    grading,
    gradeError,
    setBlank: (blankId: string, value: string) => apply((current) => changeInput(current, blankId, value)),
    submit,
    next: () => {
      const currentSection = sectionRef.current;
      if (!currentSection) return;
      apply((current) => goNext(current, currentSection, modeRef.current, new Date().toISOString()));
    },
    previous: () => {
      const currentSection = sectionRef.current;
      if (!currentSection) return;
      apply((current) => goPrevious(current, currentSection, modeRef.current));
    },
    cancelCountdown: () => apply((current) => cancelCountdown(current)),
    redo: () => {
      const currentSection = sectionRef.current;
      if (!currentSection) return;
      apply((current) => redoSentence(current, currentSection, modeRef.current));
    },
    reveal: () => apply((current) => revealSentence(current)),
    fillSkipped: () => {
      const currentSection = sectionRef.current;
      if (!currentSection) return;
      apply((current) => goFillSkipped(current, currentSection));
    },
    finishAnyway,
    reset,
    enterRetry,
  };
}
