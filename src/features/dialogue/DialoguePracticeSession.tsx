import { useEffect } from "react";
import { useNavigate } from "react-router-dom";
import { Button } from "../../components/Button";
import { Modal } from "../../components/Modal";
import { ProgressBar } from "../../components/ProgressBar";
import { copy, countdownNextLabel, dialoguePracticeHeading, dialogueRetryWrongs, skippedBlanksMessage } from "../../copy";
import { sectionProgressKey, type ProgressStore } from "../../lib/storage";
import { ResultScreen } from "../result/ResultScreen";
import { ControlBar } from "../practice/ControlBar";
import { DictationStage } from "../practice/DictationStage";
import { Stage } from "../practice/Stage";
import { useSentenceAudio } from "../practice/useSentenceAudio";
import styles from "../practice/PracticeSession.module.css";
import pageStyles from "./DialoguePracticeSession.module.css";
import { useDialoguePractice } from "./useDialoguePractice";

export function DialoguePracticeSession({ jobId, partNo }: { jobId: string; partNo: number }) {
  const navigate = useNavigate();
  const practice = useDialoguePractice(jobId, partNo);
  const view = practice.view;
  const sentence = view?.sentence ?? null;
  const audio = useSentenceAudio(sentence?.audio ?? null);
  const modalOpen = view !== null && view.skippedCount !== null && view.skippedCount > 0;
  const heading = dialoguePracticeHeading(partNo);

  useEffect(() => {
    if (modalOpen || practice.screen === "result") audio.halt();
  }, [modalOpen, practice.screen, audio.halt]);

  function goBack() {
    audio.halt();
    navigate("/notebook");
  }

  if (practice.status !== "ready" || !view || !practice.section || !practice.session) {
    return (
      <div className={pageStyles.status}>
        {practice.status === "error" ? (
          <>
            <p className={pageStyles.message}>{practice.message}</p>
            <Button variant="nav" onClick={goBack}>{`← ${copy.notebookTitle}`}</Button>
          </>
        ) : (
          <p className={pageStyles.message}>{copy.dialogueOpening}</p>
        )}
      </div>
    );
  }

  if (practice.screen === "result") {
    const progressKey = sectionProgressKey("dialogue", practice.section.id);
    const store: ProgressStore = {
      lastSectionId: null,
      sections: { [progressKey]: practice.session.progress },
    };
    return (
      <ResultScreen
        bookId="dialogue"
        bookTitle={copy.notebookTitle}
        section={practice.section}
        store={store}
        notice={false}
        backLabel={heading}
        onBack={goBack}
        resolveAudio={(src) => src}
        showLibraryNav={false}
        captureNotebook={false}
        reviewTitle={copy.dialogueReviewTitle}
        retryAllLabel={copy.dialogueRetryPart}
        retryAllConfirmText={copy.dialogueRetryPartConfirm}
        retryWrongsText={dialogueRetryWrongs}
        onRetryWrongs={practice.enterRetry}
        onRetryAll={practice.reset}
      />
    );
  }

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
          <Button variant="nav" onClick={goBack}>{`← ${heading}`}</Button>
        </h1>
        <p className={styles.count}>{view.total > 0 ? `${view.position} / ${view.total}` : ""}</p>
      </header>
      {practice.gradeError ? <p className={styles.notice}>{practice.gradeError}</p> : null}
      <ProgressBar segments={view.segments} />
      <Stage>
        <DictationStage
          view={view}
          phase={audio.phase}
          onStart={audio.start}
          onRetry={audio.retry}
          onChange={practice.setBlank}
          onRedo={practice.redo}
          onReveal={practice.reveal}
          onCancelCountdown={practice.cancelCountdown}
          favorite={null}
        />
      </Stage>
      <ControlBar
        nextLabel={nextLabel}
        previousDisabled={!view.canGoPrevious}
        submitDisabled={!view.canSubmit || practice.grading}
        onReplay={() => {
          audio.replay();
          if (view.countdown !== null) practice.cancelCountdown();
        }}
        onPrevious={practice.previous}
        onNext={practice.next}
        onSubmit={() => void practice.submit()}
      />
      {modalOpen && view.skippedCount !== null ? (
        <Modal
          mode="confirm"
          title={skippedBlanksMessage(view.skippedCount)}
          cancelLabel={copy.fillSkipped}
          confirmLabel={copy.viewResultAnyway}
          onClose={practice.fillSkipped}
          onConfirm={() => void practice.finishAnyway()}
        />
      ) : null}
    </div>
  );
}
