import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Button } from "../../components/Button";
import { useExam } from "../../components/ExamProvider";
import { GlassDropdownMenu, type GlassMenuEntry } from "../../components/GlassDropdownMenu";
import { GlassPopover } from "../../components/GlassPopover";
import { GlassTabs, type GlassTabOption } from "../../components/GlassTabs";
import { GlassThinkingOrbs, type ThinkingOrbState } from "../../components/GlassThinkingOrbs";
import { DialogFrame, Modal } from "../../components/Modal";
import {
  copy,
  dialogueDonePartial,
  dialoguePartLabel,
  dialogueSetLabel,
  dialogueTopUpMessage,
} from "../../copy";
import { listeningKindEnabled, listeningKindsForExam, type ListeningKind } from "../../lib/dialogue/kinds";
import {
  readDialoguePart,
  readLastListeningKind,
  writeLastListeningKind,
} from "../../lib/dialogue/progress";
import { dialoguePlanningCopy, dialogueWorkingFirstCopy } from "../../lib/dialogue/stagedReveal";
import type { DialogueJobView } from "../../lib/dialogue/types";
import styles from "./DialoguePracticeCard.module.css";
import { useDialogueOffer, type DialogueFeedback } from "./useDialogueOffer";

const KIND_LABEL: Record<ListeningKind, string> = {
  news: copy.dialogueKindNews,
  dialogue: copy.dialogueKindDialogue,
  passage: copy.dialogueKindPassage,
  lecture: copy.dialogueKindLecture,
};

function generationCue(
  job: DialogueJobView | null,
  retrying: boolean,
  elapsedSec: number,
  kind: ListeningKind,
): { state: ThinkingOrbState; label: string } {
  if (retrying) {
    return { state: "working", label: copy.dialogueOrbRetrying };
  }
  if (!job) {
    return { state: "thinking", label: copy.dialogueOrbThinking };
  }
  const parts = job.parts;
  const readyCount = parts.filter((part) => part.status === "ready").length;
  if (readyCount >= 2) {
    return { state: "working", label: copy.dialogueOrbWorkingThird };
  }
  if (readyCount === 1) {
    return { state: "working", label: copy.dialogueOrbWorkingSecond };
  }
  if (parts.some((part) => part.status === "synthesizing")) {
    return { state: "working", label: dialogueWorkingFirstCopy(kind) };
  }
  if (parts.some((part) => part.status === "text_ready") || elapsedSec >= 5) {
    return { state: "writing", label: copy.dialogueOrbWriting };
  }
  return { state: "planning", label: dialoguePlanningCopy(kind) };
}

function partPracticeState(jobId: string, partNo: number): "done" | "in_progress" | "new" {
  const record = readDialoguePart(jobId, partNo);
  if (record.progress.completedAt) return "done";
  const hasWork =
    record.progress.currentIndex > 0 ||
    Object.keys(record.progress.inputs).length > 0 ||
    Object.keys(record.progress.firstResults).length > 0;
  return hasWork ? "in_progress" : "new";
}

function summarizeJobProgress(job: DialogueJobView, setNumber: number, isLatest: boolean): string {
  const base = dialogueSetLabel(setNumber);
  const readyCount = job.parts.filter((part) => part.status === "ready").length;
  const settled = job.parts.length > 0 && job.parts.every((part) => part.status === "ready" || part.status === "failed");
  if (!settled) return `${base} · 生成中`;
  if (readyCount === 0) return `${base} · 生成失败`;
  const doneCount = job.parts.filter(
    (part) => part.status === "ready" && partPracticeState(job.jobId, part.partNo) === "done",
  ).length;
  if (doneCount === 3) return `${base} · 已练完`;
  if (doneCount > 0) return `${base} · 已练 ${doneCount}/3`;
  if (readyCount < 3) return `${base} · ${readyCount}/3 就绪`;
  return isLatest ? `${base} · 最新` : base;
}

function resolveFeedback(
  job: DialogueJobView | null,
  settled: boolean,
  feedback: DialogueFeedback | null,
): { tone: "ok" | "warn"; text: string } | null {
  if (!job || !settled) return null;
  if (feedback?.kind === "completed") {
    return { tone: "ok", text: copy.dialogueDoneAll };
  }
  const readyCount = job.parts.filter((part) => part.status === "ready").length;
  const failedCount = job.parts.filter((part) => part.status === "failed").length;
  if (failedCount > 0 && readyCount > 0) {
    return { tone: "warn", text: dialogueDonePartial(readyCount) };
  }
  if (failedCount > 0 && readyCount === 0) {
    return { tone: "warn", text: copy.dialogueDoneFailed };
  }
  return null;
}

export function DialoguePracticeCard() {
  const navigate = useNavigate();
  const { exam } = useExam();
  const [kind, setKind] = useState<ListeningKind>(() => readLastListeningKind(exam));
  const offer = useDialogueOffer(kind);

  useEffect(() => {
    setKind(readLastListeningKind(exam));
  }, [exam]);

  function handleKindChange(nextKind: ListeningKind) {
    setKind(nextKind);
    writeLastListeningKind(exam, nextKind);
  }

  const options: GlassTabOption<ListeningKind>[] = listeningKindsForExam(offer.exam).map((item) => ({
    value: item,
    disabled: !listeningKindEnabled(item),
    label: listeningKindEnabled(item) ? KIND_LABEL[item] : `${KIND_LABEL[item]}${copy.dialogueKindSoon}`,
  }));

  const showParts = offer.job !== null;
  const cue = offer.generating ? (offer.stagedCue ?? generationCue(offer.job, offer.retrying, offer.elapsedSec, kind)) : null;
  const feedbackBanner = offer.generating ? null : resolveFeedback(offer.job, offer.settled, offer.feedback);

  const setMenuItems = useMemo<GlassMenuEntry[]>(() => {
    const total = offer.jobs.length;
    return offer.jobs.map((item, idx) => ({
      value: item.jobId,
      label: summarizeJobProgress(item, total - idx, idx === 0),
    }));
  }, [offer.jobs]);

  const activeSetIndex = offer.jobId ? offer.jobs.findIndex((item) => item.jobId === offer.jobId) : -1;
  const activeSetLabel =
    activeSetIndex >= 0 ? dialogueSetLabel(offer.jobs.length - activeSetIndex) : dialogueSetLabel(1);

  return (
    <>
      <GlassPopover padding="none">
        <section className={styles.card} aria-label={copy.dialoguePracticeTitle}>
          {/* 1. 头部：标题与说明 + 多套题切换下拉 */}
          <div className={styles.head}>
            <div className={styles.titleBlock}>
              <h2 className={styles.title}>{copy.dialoguePracticeTitle}</h2>
              <p className={styles.subtitle}>{copy.dialoguePracticeSubtitle}</p>
            </div>
            {offer.jobs.length > 0 && offer.jobId ? (
              <GlassDropdownMenu
                ariaLabel={copy.dialogueSetSwitcherLabel}
                label={activeSetLabel}
                value={offer.jobId}
                items={setMenuItems}
                onSelect={offer.selectJob}
                align="end"
              />
            ) : null}
          </div>

          {/* 2. 先配置听力类型 */}
          <div className={styles.types}>
            <span className={styles.typeLabel}>{copy.dialogueTypeLabel}</span>
            <div className={styles.typeSwitch}>
              <GlassTabs
                label={copy.dialogueTypeLabel}
                value={kind}
                options={options}
                onChange={handleKindChange}
                size="sm"
                fullWidth
              />
            </div>
          </div>

          {/* 3. 通栏主操作区：生成中复用加宽 GlassThinkingOrbs；结束后反馈 + 复用 Button */}
          <div className={styles.actionSlot}>
            {cue ? (
              <GlassThinkingOrbs state={cue.state} label={cue.label} fullWidth />
            ) : (
              <>
                {feedbackBanner ? (
                  <p
                    className={
                      feedbackBanner.tone === "ok"
                        ? `${styles.feedback} ${styles.feedbackOk}`
                        : `${styles.feedback} ${styles.feedbackWarn}`
                    }
                    role="status"
                  >
                    {feedbackBanner.text}
                  </p>
                ) : null}
                <Button
                  variant="local"
                  size="compact"
                  className={styles.generateBtn}
                  disabled={!listeningKindEnabled(kind)}
                  onClick={offer.generate}
                >
                  {showParts ? copy.dialogueRegenerate : copy.dialogueGenerate}
                </Button>
              </>
            )}
          </div>

          {/* 4. Test 1 / Test 2 / Test 3 列表 */}
          {showParts && offer.job ? (
            <ul className={styles.parts}>
              {offer.job.parts.map((part) => {
                const label = dialoguePartLabel(part.partNo);
                const progressState =
                  part.status === "ready" && offer.jobId ? partPracticeState(offer.jobId, part.partNo) : null;
                const metaText =
                  part.status === "ready"
                    ? progressState === "done"
                      ? copy.dialoguePartDone
                      : progressState === "in_progress"
                        ? copy.dialoguePartInProgress
                        : copy.dialoguePartReady
                    : part.status === "failed"
                      ? copy.dialoguePartFailed
                      : null;
                const actionLabel =
                  progressState === "done"
                    ? copy.dialogueReplayPart
                    : progressState === "in_progress"
                      ? copy.dialogueContinuePart
                      : copy.dialogueStartPart;

                return (
                  <li key={part.partNo} className={styles.part}>
                    <span className={styles.partInfo}>
                      <span className={styles.partName}>{label}</span>
                      {metaText ? (
                        <span
                          className={
                            part.status === "failed"
                              ? `${styles.partMeta} ${styles.partMetaWarn}`
                              : styles.partMeta
                          }
                        >
                          {metaText}
                        </span>
                      ) : null}
                    </span>
                    {part.status === "ready" && offer.jobId ? (
                      <Button
                        variant="local"
                        size="compact"
                        aria-label={`${actionLabel} ${label}`}
                        onClick={() => {
                          offer.dismissFeedback();
                          navigate(`/notebook/practice/${offer.jobId}/${part.partNo}`);
                        }}
                      >
                        {actionLabel}
                      </Button>
                    ) : part.status === "failed" ? (
                      <Button
                        variant="local"
                        size="compact"
                        aria-label={`${copy.dialoguePartRetry} ${label}`}
                        disabled={offer.busy}
                        onClick={() => void offer.retry()}
                      >
                        {copy.dialoguePartRetry}
                      </Button>
                    ) : (
                      <span className={styles.pending}>
                        {part.status === "synthesizing" ? copy.dialoguePartSynthesizing : copy.dialoguePreparing}
                      </span>
                    )}
                  </li>
                );
              })}
            </ul>
          ) : null}
          {offer.inlineError ? <p className={styles.note}>{offer.inlineError}</p> : null}
        </section>
      </GlassPopover>

      {offer.prompt?.kind === "too_few" ? (
        <DialogFrame
          title={copy.dialogueTooFewTitle}
          role="alertdialog"
          footer={
            <div className={styles.promptFooter}>
              <Button variant="primary" onClick={offer.dismissPrompt}>
                {copy.dialogueTooFewDismiss}
              </Button>
            </div>
          }
        />
      ) : null}
      {offer.prompt?.kind === "top_up" ? (
        <Modal
          mode="confirm"
          title={copy.dialogueTopUpTitle}
          description={dialogueTopUpMessage(offer.prompt.freshAvailable, offer.prompt.needed)}
          cancelLabel={copy.cancel}
          confirmLabel={copy.dialogueTopUpConfirm}
          onClose={offer.dismissPrompt}
          onConfirm={() => void offer.confirmPrompt()}
        />
      ) : null}
      {offer.prompt?.kind === "cycle" ? (
        <Modal
          mode="confirm"
          title={copy.dialogueCycleTitle}
          description={copy.dialogueCycleBody}
          cancelLabel={copy.cancel}
          confirmLabel={copy.dialogueCycleConfirm}
          onClose={offer.dismissPrompt}
          onConfirm={() => void offer.confirmPrompt()}
        />
      ) : null}
      {offer.prompt?.kind === "pending" ? (
        <Modal
          mode="confirm"
          title={copy.dialoguePendingTitle}
          description={copy.dialoguePendingBody}
          cancelLabel={copy.cancel}
          confirmLabel={copy.dialoguePendingConfirm}
          onClose={offer.dismissPrompt}
          onConfirm={() => void offer.confirmPrompt()}
        />
      ) : null}
    </>
  );
}
