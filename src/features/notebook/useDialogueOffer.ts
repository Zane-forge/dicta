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
import { readActiveDialogueJob, writeActiveDialogueJob } from "../../lib/dialogue/progress";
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

export function useDialogueOffer() {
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

  const busyRef = useRef(false);
  const examRef = useRef(exam);
  examRef.current = exam;
  const wasActiveJobIdRef = useRef<string | null>(null);

  function setBusy(value: boolean) {
    busyRef.current = value;
    setBusyState(value);
  }

  // Load history list for current user & exam (restoring active job or newest set)
  useEffect(() => {
    setJobs([]);
    setJob(null);
    setInlineError(null);
    setPrompt(null);
    setFeedback(null);
    setRetrying(false);
    wasActiveJobIdRef.current = null;
    if (!user) {
      setJobId(null);
      return;
    }
    const stored = readActiveDialogueJob(exam);
    setJobId(stored);
    let cancelled = false;
    fetchDialogueJobs(exam, user.id)
      .then((list) => {
        if (cancelled) return;
        setJobs(list);
        const preferred = (stored && list.find((item) => item.jobId === stored)) || list[0] || null;
        if (preferred) {
          setJobId(preferred.jobId);
          setJob(preferred);
          writeActiveDialogueJob(exam, preferred.jobId);
          if (!jobSettled(preferred)) {
            wasActiveJobIdRef.current = preferred.jobId;
          }
        } else {
          setJobId(null);
          setJob(null);
          writeActiveDialogueJob(exam, null);
        }
      })
      .catch(() => {
        /* fallback single-job fetch below still works if list endpoint transiently fails */
      });
    return () => {
      cancelled = true;
    };
  }, [exam, user?.id]);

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
        setJob(next);
        setJobs((prev) => upsertJob(prev, next));
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        if (error instanceof ApiError && error.status === 404) {
          writeActiveDialogueJob(exam, null);
          setJobId(null);
          setJob(null);
          return;
        }
        setInlineError(copy.dialogueActionFailed);
      });
    return () => {
      cancelled = true;
    };
  }, [exam, jobId, user?.id]);

  const settled = job ? jobSettled(job) : false;
  const generating = busy || (jobId !== null && !settled);

  // Elapsed timer while generating so long pending phases step smoothly from planning -> writing
  useEffect(() => {
    if (!generating) {
      setElapsedSec(0);
      return;
    }
    const startedAt = Date.now();
    const timer = window.setInterval(() => {
      setElapsedSec(Math.floor((Date.now() - startedAt) / 1000));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [generating, jobId]);

  // Poll active unsettled job every 2s and emit clear completion feedback once settled
  useEffect(() => {
    if (!user || !jobId || settled) return;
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
  }, [jobId, settled, user?.id]);

  function selectJob(nextJobId: string) {
    if (!nextJobId || nextJobId === jobId) return;
    setFeedback(null);
    setInlineError(null);
    setRetrying(false);
    writeActiveDialogueJob(exam, nextJobId);
    setJobId(nextJobId);
    const existing = jobs.find((item) => item.jobId === nextJobId) ?? null;
    setJob(existing);
    if (existing && !jobSettled(existing)) {
      wasActiveJobIdRef.current = existing.jobId;
    } else {
      wasActiveJobIdRef.current = null;
    }
  }

  async function generate(examAtStart: ExamId, allowReuse: boolean, existingRequestId?: string) {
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
      if (examAtStart !== examRef.current) return;
      const id = existingRequestId ?? requestId();
      const result = await createDialogueJob({
        exam: examAtStart,
        requestId: id,
        allowReuse,
        expectedUserId: user.id,
      });
      if (examAtStart !== examRef.current) return;
      if (!result.ok) {
        rememberBlock(result.reason, result, id);
        return;
      }
      wasActiveJobIdRef.current = result.job.jobId;
      writeActiveDialogueJob(examAtStart, result.job.jobId);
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
      await generate(exam, true, id);
      return;
    }
    if (prompt.kind === "cycle") {
      setPrompt(null);
      setBusy(true);
      try {
        await restartDialogueCycle(exam, user.id);
        setBusy(false);
        await generate(exam, true);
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

  return {
    exam,
    jobs,
    jobId,
    job,
    busy,
    retrying,
    settled,
    generating,
    elapsedSec,
    feedback,
    inlineError,
    prompt,
    selectJob,
    dismissFeedback: () => setFeedback(null),
    dismissPrompt: () => setPrompt(null),
    confirmPrompt,
    retry,
    generate: () => generate(exam, true),
  };
}
