import { useCallback, useEffect } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { Button } from "../../components/Button";
import { Modal } from "../../components/Modal";
import { ProgressBar } from "../../components/ProgressBar";
import { sentenceAudioUrl } from "../../content/loader";
import type { Section } from "../../content/types";
import { copy, countdownNextLabel, skippedBlanksMessage } from "../../copy";
import { formatSectionHeadingForBook } from "../../lib/exam";
import type { ProgressStore } from "../../lib/storage";
import { usePracticeNotebook } from "../notebook/usePracticeNotebook";
import { BlindStage } from "./BlindStage";
import { ControlBar } from "./ControlBar";
import { DictationStage } from "./DictationStage";
import { NotebookHint } from "./NotebookHint";
import { Stage } from "./Stage";
import type { PracticeMode } from "./session";
import { usePractice } from "./usePractice";
import { useSentenceAudio } from "./useSentenceAudio";
import styles from "./PracticeSession.module.css";

export function PracticeSession({
  bookId,
  bookTitle,
  section,
  store,
  notice,
  mode,
  initialSentenceIndex = null,
}: {
  bookId: string;
  bookTitle: string;
  section: Section;
  store: ProgressStore;
  notice: boolean;
  mode: PracticeMode;
  initialSentenceIndex?: number | null;
}) {
  const navigate = useNavigate();
  const location = useLocation();
  const routeState = (location.state as { returnTo?: string; returnLabel?: string; backTo?: string } | null) ?? null;
  const backTarget = routeState?.returnTo ?? routeState?.backTo ?? "/";
  const finish = useCallback(() => {
    if (routeState?.returnTo) {
      navigate(routeState.returnTo);
      return;
    }
    if (mode === "blind") {
      navigate(routeState?.backTo ?? "/");
      return;
    }
    navigate(`/result/${bookId}/${section.id}`, {
      state: routeState?.backTo ? { backTo: routeState.backTo } : undefined,
    });
  }, [navigate, mode, bookId, section.id, routeState?.returnTo, routeState?.backTo]);
  const practice = usePractice(bookId, section, store, mode, finish, initialSentenceIndex);
  const view = practice.view;
  const notebook = usePracticeNotebook(bookId, section, view, mode);
  const sentence = view.sentence;
  const audio = useSentenceAudio(sentence ? sentenceAudioUrl(bookId, sentence.audio) : null);
  const modalOpen = view.skippedCount !== null && view.skippedCount > 0;

  useEffect(() => {
    if (mode === "retry" && view.total === 0) finish();
  }, [mode, view.total, finish]);

  useEffect(() => {
    if (modalOpen) audio.halt();
  }, [modalOpen, audio.halt]);

  const nextLabel =
    view.countdown !== null && view.countdown > 0
      ? countdownNextLabel(view.countdown)
      : view.isLast
        ? copy.finish
        : `${copy.nextSentence} ›`;

  return (
    <div className={styles.shell}>
      <header className={styles.top}>
        <h1 className={styles.heading}>
          <Button variant="nav" onClick={() => navigate(backTarget)}>
            {routeState?.returnTo
              ? `← ${routeState.returnLabel ?? copy.practiceReturnToPaper}`
              : `← ${bookTitle} · ${formatSectionHeadingForBook({ bookId }, section.test, section.section)}`}
          </Button>
        </h1>
        <p className={styles.count}>{view.total > 0 ? `${view.position} / ${view.total}` : ""}</p>
      </header>
      {notice ? <p className={styles.notice}>{copy.progressReset}</p> : null}
      <ProgressBar segments={view.segments} />
      <Stage>
        {mode === "blind" && sentence ? (
          <BlindStage
            sentence={sentence}
            phase={audio.phase}
            progress={audio.progress}
            peaks={audio.peaks}
            rate={audio.rate}
            onToggle={audio.toggle}
            onCycleRate={audio.cycleRate}
            onRetry={audio.retry}
          />
        ) : (
          <DictationStage
            view={view}
            phase={audio.phase}
            onStart={audio.start}
            onRetry={audio.retry}
            onChange={practice.setBlank}
            onRedo={practice.redo}
            onReveal={practice.reveal}
            onCancelCountdown={practice.cancelCountdown}
            favorite={notebook.favorite}
          />
        )}
      </Stage>
      <NotebookHint
        token={notebook.hint?.token ?? null}
        count={notebook.hint?.count ?? null}
        failed={notebook.failure}
        onUndo={notebook.undoHint}
      />
      <ControlBar
        nextLabel={nextLabel}
        previousDisabled={!view.canGoPrevious}
        submitDisabled={!view.canSubmit}
        onReplay={() => {
          audio.replay();
          if (view.countdown !== null) practice.cancelCountdown();
        }}
        onPrevious={practice.previous}
        onNext={practice.next}
        onSubmit={() => {
          const outcome = practice.submit();
          if (outcome) notebook.capture(outcome.before, outcome.after);
        }}
        save={
          mode === "blind"
            ? {
                saved: notebook.sentenceSaved,
                resetKey: sentence?.index ?? "blind",
                disabled: sentence === null,
                onClick: () => notebook.toggleSentence(),
              }
            : undefined
        }
      />
      {mode !== "blind" && view.skippedCount !== null && view.skippedCount > 0 ? (
        <Modal
          mode="confirm"
          title={skippedBlanksMessage(view.skippedCount)}
          cancelLabel={copy.fillSkipped}
          confirmLabel={copy.viewResultAnyway}
          onClose={practice.fillSkipped}
          onConfirm={practice.finishAnyway}
        />
      ) : null}
    </div>
  );
}
