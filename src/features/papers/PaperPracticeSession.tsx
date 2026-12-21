import { useCallback, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Button } from "../../components/Button";
import { GlassPopover } from "../../components/GlassPopover";
import { Modal } from "../../components/Modal";
import { copy, fillTemplate } from "../../copy";
import {
  listPaperQuestionNumbers,
  paperAudioUrl,
  writeChoiceSelection,
  type PaperGroupDetail,
} from "../../lib/papers/content";
import { bookLabel, filledLabel, testPartLabel } from "../../lib/papers/labels";
import {
  clearPaperDraft,
  countFilledAnswers,
  gradePaperSubmission,
  readPaperActivityStore,
  recordPaperAttempt,
  savePaperDraft,
  writePaperActivityStore,
} from "../../lib/papers/storage";
import { getLearningStorage } from "../../lib/sync/scopedStorage";
import { PaperAudioBar } from "./PaperAudioBar";
import { PaperSheet } from "./PaperSheet";
import { usePaperAudio } from "./usePaperAudio";
import styles from "./PaperPracticeSession.module.css";

export function PaperPracticeSession({
  detail,
  headingOverride,
  backPath = "/papers",
  reviewPathForAttempt,
}: {
  detail: PaperGroupDetail;
  headingOverride?: string;
  backPath?: string;
  reviewPathForAttempt?: (attemptId: string) => string;
}) {
  const navigate = useNavigate();
  const questionNumbers = useMemo(() => listPaperQuestionNumbers(detail), [detail]);

  const initialDraft = useMemo(() => readPaperActivityStore(getLearningStorage()).drafts[detail.id] ?? null, [detail.id]);
  const [answers, setAnswers] = useState<Record<string, string>>(() => initialDraft?.answers ?? {});
  const [confirmClear, setConfirmClear] = useState(false);
  const [confirmIncomplete, setConfirmIncomplete] = useState(false);

  const answersRef = useRef(answers);
  answersRef.current = answers;
  const submittedRef = useRef(false);

  const persistDraft = useCallback(
    (nextAnswers: Record<string, string>, audioTime: number) => {
      if (submittedRef.current) return;
      const storage = getLearningStorage();
      const store = readPaperActivityStore(storage);
      const updated = savePaperDraft(store, detail.id, nextAnswers, questionNumbers, audioTime);
      writePaperActivityStore(updated, storage);
    },
    [detail.id, questionNumbers],
  );

  const handleAudioPause = useCallback(
    (seconds: number) => {
      persistDraft(answersRef.current, seconds);
    },
    [persistDraft],
  );

  const audio = usePaperAudio(
    paperAudioUrl(detail.audio),
    detail.durationSec,
    initialDraft?.audioTime ?? detail.audioStartSec ?? 0,
    handleAudioPause,
  );

  const filled = countFilledAnswers(answers, questionNumbers);
  const total = questionNumbers.length;
  const missing = total - filled;
  const heading = headingOverride ?? `${bookLabel(detail.bookNumber, detail)} · ${testPartLabel(detail.test, detail.part, detail)}`;

  function handleCompletionChange(questionNumber: number, value: string) {
    const next = { ...answers, [String(questionNumber)]: value };
    setAnswers(next);
    persistDraft(next, audio.currentTime);
  }

  function handleChoiceChange(numbers: readonly number[], selected: readonly string[]) {
    const next = writeChoiceSelection(answers, numbers, selected);
    setAnswers(next);
    persistDraft(next, audio.currentTime);
  }

  function submitNow() {
    submittedRef.current = true;
    const storage = getLearningStorage();
    const store = readPaperActivityStore(storage);
    const existingCount = store.attempts.filter((item) => item.groupId === detail.id).length;
    const attempt = gradePaperSubmission(detail, answers, existingCount);
    writePaperActivityStore(recordPaperAttempt(store, attempt), storage);
    setConfirmIncomplete(false);
    const reviewPath = reviewPathForAttempt
      ? reviewPathForAttempt(attempt.id)
      : `/papers/${detail.id}/review/${attempt.id}`;
    navigate(reviewPath, { replace: true });
  }

  function handleSubmitClick() {
    if (missing > 0) {
      setConfirmIncomplete(true);
      return;
    }
    submitNow();
  }

  function handleClearConfirm() {
    setAnswers({});
    const storage = getLearningStorage();
    const store = readPaperActivityStore(storage);
    writePaperActivityStore(clearPaperDraft(store, detail.id), storage);
    setConfirmClear(false);
  }

  return (
    <div className={styles.shell}>
      <header className={styles.top}>
        <h1 className={styles.heading}>
          <Button variant="nav" onClick={() => navigate(backPath)}>
            {`← ${heading}`}
          </Button>
        </h1>
        <span className={styles.progress}>{filledLabel(filled, total)}</span>
      </header>

      <div className={styles.board}>
        <PaperAudioBar audio={audio} />
        <div className={styles.paper}>
          <GlassPopover padding="md" fill>
            <PaperSheet
              detail={detail}
              answers={answers}
              onCompletionChange={handleCompletionChange}
              onChoiceChange={handleChoiceChange}
            />
          </GlassPopover>
        </div>
      </div>

      <footer className={styles.actions}>
        <Button variant="nav" disabled={filled === 0} onClick={() => setConfirmClear(true)}>
          {copy.paperClearAnswers}
        </Button>
        <Button variant="action" onClick={handleSubmitClick}>
          {copy.paperSubmit}
        </Button>
      </footer>

      {confirmClear ? (
        <Modal
          mode="confirm"
          title={copy.paperClearConfirm}
          cancelLabel={copy.cancel}
          confirmLabel={copy.paperClearAnswers}
          onClose={() => setConfirmClear(false)}
          onConfirm={handleClearConfirm}
        />
      ) : null}

      {confirmIncomplete ? (
        <Modal
          mode="confirm"
          title={fillTemplate(copy.paperIncompleteTitle, { count: missing })}
          cancelLabel={copy.paperKeepAnswering}
          confirmLabel={copy.paperSubmitNow}
          onClose={() => setConfirmIncomplete(false)}
          onConfirm={submitNow}
        />
      ) : null}
    </div>
  );
}
