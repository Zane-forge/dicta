import { useEffect, useRef, useState } from "react";
import { useAuthSync } from "../../components/AuthSyncProvider";
import { useExam } from "../../components/ExamProvider";
import { copy } from "../../copy";
import { ApiError } from "../../lib/auth/types";
import {
  createDialogueJob,
  fetchDialogueJob,
  fetchDialogueJobs,
  restartDialogueCycle,
  retryDialogueJob,
} from "../../lib/dialogue/api";
import type { ListeningKind } from "../../lib/dialogue/kinds";
import { readActiveDialogueJob, writeActiveDialogueJob } from "../../lib/dialogue/progress";
import {
  evaluateStagedReveal,
  projectStagedRevealJob,
  type StagedRevealCue,
} from "../../lib/dialogue/stagedReveal";
import type { DialogueBlockReason, DialogueJobView } from "../../lib/dialogue/types";
import type { ExamId } from "../../lib/exam";

export type DialoguePrompt =
  | { kind: "too_few"; totalEligible: number; needed: number }
  | { kind: "top_up"; freshAvailable: number; needed: number; requestId: string }
  | { kind: "cycle" }
  | { kind: "pending"; jobIds: string[] };

export type DialogueFeedback =
  | { kind: "completed" }
  | { kind: "partial"; readyCount: number }
  | { kind: "failed" };

function requestId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") return crypto.randomUUID();
  return `req-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function jobSettled(job: DialogueJobView): boolean {
  return job.parts.length > 0 && job.parts.every((part) => part.status === "ready" || part.status === "failed");
}

function upsertJob(list: readonly DialogueJobView[], next: DialogueJobView): DialogueJobView[] {
  const index = list.findIndex((item) => item.jobId === next.jobId);
  if (index === -1) return [next, ...list];
  const copyList = [...list];
  copyList[index] = next;
  return copyList;
}

export function useDialogueOffer(kind: ListeningKind = "dialogue") {
  const { exam } = useExam();
  const { user, openAuthModal, syncNow } = useAuthSync();
  const [jobs, setJobs] = useState<DialogueJobView[]>([]);
  const [jobId, setJobId] = useState<string | null>(null);
  const [job, setJob] = useState<DialogueJobView | null>(null);
  const [busy, setBusyState] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [feedback, setFeedback] = useState<DialogueFeedback | null>(null);
  const [inlineError, setInlineError] = useState<string | null>(null);
  const [prompt, setPrompt] = useState<DialoguePrompt | null>(null);
  // In-memory only: refreshing, switching sets, or navigating away into Test 1 and returning
  // drops stagedReveal so the real ready state is displayed immediately without replaying 15s.
  const [stagedReveal, setStagedReveal] = useState<{ jobId: string; startedAt: number; durationMs: number } | null>(null);
  const [revealElapsedMs, setRevealElapsedMs] = useState(0);

  const busyRef = useRef(false);
  const examRef = useRef(exam);
  examRef.current = exam;
  const kindRef = useRef(kind);
  kindRef.current = kind;
  const wasActiveJobIdRef = useRef<string | null>(null);

  function setBusy(value: boolean) {
    busyRef.current = value;
    setBusyState(value);
  }

  // Load history list for current user, exam & listening kind (restoring active job or newest set)
  useEffect(() => {
    setJobs([]);
    setJob(null);
    setInlineError(null);
    setPrompt(null);
    setFeedback(null);
    setRetrying(false);
    setStagedReveal(null);
    setRevealElapsedMs(0);
    wasActiveJobIdRef.current = null;
    if (!user) {
      setJobId(null);
      return;
    }
    const stored = readActiveDialogueJob(exam, undefined, kind);
    setJobId(stored);
    let cancelled = false;
    fetchDialogueJobs(exam, user.id, kind)
      .then((list) => {
        if (cancelled) return;
        setJobs(list);
        const preferred = (stored && list.find((item) => item.jobId === stored)) || list[0] || null;
        if (preferred) {
          setJobId(preferred.jobId);
          setJob(preferred);
          writeActiveDialogueJob(exam, preferred.jobId, undefined, kind);
          if (!jobSettled(preferred)) {
            wasActiveJobIdRef.current = preferred.jobId;
          }
        } else {
          setJobId(null);
          setJob(null);
          writeActiveDialogueJob(exam, null, undefined, kind);
        }
      })
      .catch(() => {
        /* fallback single-job fetch below still works if list endpoint transiently fails */
      });
    return () => {
      cancelled = true;
    };
  }, [exam, kind, user?.id]);

  // Fetch single selected job if not already loaded
  useEffect(() => {
    if (!user || !jobId) return;
    const cached = jobs.find((item) => item.jobId === jobId);
    if (cached && (!job || job.jobId !== jobId)) {
      setJob(cached);
    }
    let cancelled = false;
    fetchDialogueJob(jobId, user.id)
      .then((next) => {
        if (cancelled) return;
        if (next.exam !== examRef.current || next.kind !== kindRef.current) return;
        setJob(next);
        setJobs((prev) => upsertJob(prev, next));
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        if (error instanceof ApiError && error.status === 404) {
          writeActiveDialogueJob(exam, null, undefined, kind);
          setJobId(null);
          setJob(null);
          return;
        }
        setInlineError(copy.dialogueActionFailed);
      });
    return () => {
      cancelled = true;
    };
  }, [exam, kind, jobId, user?.id]);

  const revealFrame =
    stagedReveal && job && stagedReveal.jobId === job.jobId
      ? evaluateStagedReveal(revealElapsedMs, stagedReveal.durationMs, kind)
      : null;
  const revealActive = Boolean(revealFrame?.active);
  const backendSettled = job ? jobSettled(job) : false;
  const settled = backendSettled && !revealActive;
  const generating = busy || revealActive || (jobId !== null && !backendSettled);

  // Staged 15-second progressive reveal ticker when claiming a pre-generated ready set
  useEffect(() => {
    if (!stagedReveal || stagedReveal.jobId !== jobId) return;
    const tick = () => {
      const elapsed = Date.now() - stagedReveal.startedAt;
      if (elapsed >= stagedReveal.durationMs) {
        setStagedReveal(null);
        setRevealElapsedMs(0);
        setFeedback({ kind: "completed" });
        return true;
      }
      setRevealElapsedMs(elapsed);
      return false;
    };
    if (tick()) return;
    const timer = window.setInterval(() => {
      if (tick()) window.clearInterval(timer);
    }, 100);
    return () => window.clearInterval(timer);
  }, [stagedReveal, jobId]);

  // Elapsed timer while generating so long pending phases step smoothly from planning -> writing
  useEffect(() => {
    if (!generating || revealActive) {
      setElapsedSec(0);
      return;
    }
    const startedAt = Date.now();
    const timer = window.setInterval(() => {
      setElapsedSec(Math.floor((Date.now() - startedAt) / 1000));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [generating, revealActive, jobId]);

  // Poll active unsettled job every 2s and emit clear completion feedback once settled
  useEffect(() => {
    if (!user || !jobId || backendSettled) return;
    wasActiveJobIdRef.current = jobId;
    let cancelled = false;
    let timer = 0;
    const schedule = () => {
      timer = window.setTimeout(() => {
        fetchDialogueJob(jobId, user.id)
          .then((next) => {
            if (cancelled) return;
            setJob(next);
            setJobs((prev) => upsertJob(prev, next));
            setInlineError(null);
            if (jobSettled(next)) {
              setRetrying(false);
              if (wasActiveJobIdRef.current === next.jobId) {
                wasActiveJobIdRef.current = null;
                const readyCount = next.parts.filter((part) => part.status === "ready").length;
                if (readyCount === next.parts.length && readyCount > 0) {
                  setFeedback({ kind: "completed" });
                } else if (readyCount > 0) {
                  setFeedback({ kind: "partial", readyCount });
                } else {
                  setFeedback({ kind: "failed" });
                }
              }
            } else {
              schedule();
            }
          })
          .catch(() => {
            if (!cancelled) schedule();
          });
      }, 2000);
    };
    schedule();
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [jobId, backendSettled, user?.id]);

  function selectJob(nextJobId: string) {
    if (!nextJobId || nextJobId === jobId) return;
    setFeedback(null);
    setInlineError(null);
    setRetrying(false);
    setStagedReveal(null);
    setRevealElapsedMs(0);
    writeActiveDialogueJob(exam, nextJobId, undefined, kind);
    setJobId(nextJobId);
    const existing = jobs.find((item) => item.jobId === nextJobId) ?? null;
    setJob(existing);
    if (existing && !jobSettled(existing)) {
      wasActiveJobIdRef.current = existing.jobId;
    } else {
      wasActiveJobIdRef.current = null;
    }
  }

  async function generate(examAtStart: ExamId, kindAtStart: ListeningKind, allowReuse: boolean, existingRequestId?: string) {
    if (!user) {
      openAuthModal();
      return;
    }
    if (busyRef.current) return;
    setBusy(true);
    setRetrying(false);
    setFeedback(null);
    setInlineError(null);
    try {
      await syncNow().catch(() => false);
      if (examAtStart !== examRef.current || kindAtStart !== kindRef.current) return;
      const id = existingRequestId ?? requestId();
      const result = await createDialogueJob({
        exam: examAtStart,
        kind: kindAtStart,
        requestId: id,
        allowReuse,
        expectedUserId: user.id,
      });
      if (examAtStart !== examRef.current || kindAtStart !== kindRef.current) return;
      if (!result.ok) {
        rememberBlock(result.reason, result, id);
        return;
      }
      if (result.stagedReveal && jobSettled(result.job)) {
        wasActiveJobIdRef.current = null;
        setStagedReveal({
          jobId: result.job.jobId,
          startedAt: Date.now(),
          durationMs: result.revealDurationMs,
        });
        setRevealElapsedMs(0);
      } else {
        setStagedReveal(null);
        setRevealElapsedMs(0);
        wasActiveJobIdRef.current = result.job.jobId;
      }
      writeActiveDialogueJob(examAtStart, result.job.jobId, undefined, kindAtStart);
      setJobId(result.job.jobId);
      setJob(result.job);
      setJobs((prev) => upsertJob(prev, result.job));
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) openAuthModal();
      else setInlineError(copy.dialogueActionFailed);
    } finally {
      setBusy(false);
    }
  }

  function rememberBlock(
    reason: DialogueBlockReason,
    result: { totalEligible: number; freshAvailable: number; needed: number; pendingJobIds: string[] },
    id: string,
  ) {
    if (reason === "too_few_words") {
      setPrompt({ kind: "too_few", totalEligible: result.totalEligible, needed: result.needed });
      return;
    }
    if (reason === "needs_top_up") {
      setPrompt({
        kind: "top_up",
        freshAvailable: result.freshAvailable,
        needed: result.needed,
        requestId: id,
      });
      return;
    }
    if (reason === "cycle_complete") {
      setPrompt({ kind: "cycle" });
      return;
    }
    setPrompt({ kind: "pending", jobIds: result.pendingJobIds });
  }

  async function confirmPrompt() {
    if (!prompt || !user) {
      setPrompt(null);
      return;
    }
    if (prompt.kind === "top_up") {
      const id = prompt.requestId;
      setPrompt(null);
      await generate(exam, kind, true, id);
      return;
    }
    if (prompt.kind === "cycle") {
      setPrompt(null);
      setBusy(true);
      try {
        await restartDialogueCycle(exam, user.id);
        setBusy(false);
        await generate(exam, kind, true);
      } catch (error) {
        setBusy(false);
        if (error instanceof ApiError && error.status === 401) openAuthModal();
        else setInlineError(copy.dialogueActionFailed);
      }
      return;
    }
    if (prompt.kind === "pending") {
      const id = prompt.jobIds[0];
      setPrompt(null);
      if (!id) {
        setInlineError(copy.dialogueActionFailed);
        return;
      }
      selectJob(id);
    }
  }

  async function retry() {
    if (!user || !jobId || busy) return;
    setBusy(true);
    setRetrying(true);
    setFeedback(null);
    setInlineError(null);
    try {
      const next = await retryDialogueJob(jobId, user.id);
      wasActiveJobIdRef.current = next.jobId;
      setJob(next);
      setJobs((prev) => upsertJob(prev, next));
    } catch (error) {
      setRetrying(false);
      if (error instanceof ApiError && error.status === 401) openAuthModal();
      else setInlineError(copy.dialogueActionFailed);
    } finally {
      setBusy(false);
    }
  }

  const displayJob = job ? projectStagedRevealJob(job, revealFrame) : null;
  const displayJobs = revealActive && stagedReveal
    ? jobs.map((item) => (item.jobId === stagedReveal.jobId ? projectStagedRevealJob(item, revealFrame) : item))
    : jobs;
  const stagedCue: StagedRevealCue | null = revealActive && revealFrame ? revealFrame.cue : null;

  return {
    exam,
    jobs: displayJobs,
    jobId,
    job: displayJob,
    busy,
    retrying,
    settled,
    generating,
    stagedCue,
    elapsedSec,
    feedback,
    inlineError,
    prompt,
    selectJob,
    dismissFeedback: () => setFeedback(null),
    dismissPrompt: () => setPrompt(null),
    confirmPrompt,
    retry,
    generate: () => generate(exam, kind, true),
  };
}
