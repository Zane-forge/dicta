import { useEffect, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { Button } from "../../components/Button";
import { GlassPopover } from "../../components/GlassPopover";
import { Modal } from "../../components/Modal";
import { loadBookIndex, sentenceAudioUrl } from "../../content/loader";
import type { Section } from "../../content/types";
import { copy, retryWrongsLabel } from "../../copy";
import { formatSectionHeadingForBook } from "../../lib/exam";
import { loadNotebook, notePracticeReset, saveNotebook } from "../../lib/notebook";
import {
  emptySectionProgress,
  loadProgress,
  saveProgress,
  sectionProgressKey,
  type ProgressStore,
} from "../../lib/storage";
import { getLearningStorage } from "../../lib/sync/scopedStorage";
import { ErrorBreakdown } from "./ErrorBreakdown";
import { ResultMistakes } from "./ResultMistakes";
import { ScoreSummary } from "./ScoreSummary";
import { nextSectionId, summarize, withoutSection } from "./summary";
import { useClipPlayback } from "./useClipPlayback";
import styles from "./ResultScreen.module.css";

export function ResultScreen({
  bookId,
  bookTitle,
  section,
  store,
  notice,
  backLabel,
  onBack,
  resolveAudio,
  showLibraryNav = true,
  captureNotebook = true,
  reviewTitle,
  retryAllLabel,
  retryAllConfirmText,
  retryWrongsText,
  onRetryWrongs,
  onRetryAll,
}: {
  bookId: string;
  bookTitle: string;
  section: Section;
  store: ProgressStore;
  notice: boolean;
  backLabel?: string;
  onBack?: () => void;
  resolveAudio?: (audio: string) => string;
  showLibraryNav?: boolean;
  captureNotebook?: boolean;
  reviewTitle?: string;
  retryAllLabel?: string;
  retryAllConfirmText?: string;
  retryWrongsText?: (count: number) => string;
  onRetryWrongs?: () => void;
  onRetryAll?: () => void;
}) {
  const navigate = useNavigate();
  const location = useLocation();
  const backTo = (location.state as { backTo?: string } | null)?.backTo;
  const backTarget = backTo ?? "/";
  const navState = backTo ? { backTo } : undefined;
  const progressKey = sectionProgressKey(bookId, section.id);
  const scored = summarize(section, store.sections[progressKey] ?? emptySectionProgress());
  const playback = useClipPlayback();
  const [ids, setIds] = useState<string[] | null>(null);
  const [confirming, setConfirming] = useState(false);

  useEffect(() => {
    if (!showLibraryNav) return;
    let cancelled = false;
    loadBookIndex({ id: bookId, title: bookTitle, path: bookId })
      .then((index) => {
        if (!cancelled) setIds(index.sections.map((item) => item.id));
      })
      .catch(() => {
        if (!cancelled) setIds([]);
      });
    return () => {
      cancelled = true;
    };
  }, [bookId, bookTitle, showLibraryNav]);

  const nextId = ids === null ? null : nextSectionId(ids, section.id);

  function restart() {
    const storage = getLearningStorage();
    let base = store;
    try {
      base = loadProgress(storage).store;
    } catch {
      base = store;
    }
    const notebook = loadNotebook(storage);
    saveNotebook(notePracticeReset(notebook, bookId, section.id), storage);
    saveProgress(withoutSection(base, progressKey), storage);
    setConfirming(false);
    navigate(`/practice/${bookId}/${section.id}`, { state: navState });
  }

  return (
    <div className={styles.shell}>
      <header className={styles.top}>
        <h1 className={styles.heading}>
          <Button variant="nav" onClick={onBack ?? (() => navigate(backTarget))}>
            {onBack
              ? `← ${backLabel ?? bookTitle}`
              : `← ${bookTitle} · ${formatSectionHeadingForBook({ bookId }, section.test, section.section)}`}
          </Button>
        </h1>
      </header>
      {notice ? <p className={styles.notice}>{copy.progressReset}</p> : null}
      <div className={styles.board}>
        <GlassPopover padding="md">
          <ScoreSummary
            correct={scored.correct}
            total={scored.total}
            accuracy={scored.accuracy}
            keyPoint={scored.keyPoint}
          />
          <ErrorBreakdown counts={scored.errors} />
        </GlassPopover>
        {playback.phase === "error" ? (
          <div className={styles.audio}>
            <p>{copy.audioFailed}</p>
            <Button variant="local" onClick={playback.retry}>
              {copy.retry}
            </Button>
          </div>
        ) : null}
        {playback.phase === "blocked" ? (
          <div className={styles.audio}>
            <Button variant="local" onClick={playback.start}>{`▶ ${copy.startPlayback}`}</Button>
          </div>
        ) : null}
        {scored.mistakes.length > 0 ? (
          <div className={styles.mistakes}>
            <GlassPopover padding="sm" fill>
              <ResultMistakes
                bookId={bookId}
                sectionId={section.id}
                items={scored.mistakes}
                playingId={playback.phase === "playing" ? playback.activeId : null}
                capture={captureNotebook}
                reviewTitle={reviewTitle}
                onPlay={(item) => playback.play(item.blankId, (resolveAudio ?? ((audio) => sentenceAudioUrl(bookId, audio)))(item.audio))}
              />
            </GlassPopover>
          </div>
        ) : null}
      </div>
      <div className={styles.actions}>
        {scored.mistakes.length > 0 ? (
          <Button
            variant="nav"
            onClick={() => {
              if (onRetryWrongs) onRetryWrongs();
              else navigate(`/practice/${bookId}/${section.id}?mode=retry`, { state: navState });
            }}
          >
            {(retryWrongsText ?? retryWrongsLabel)(scored.mistakes.length)}
          </Button>
        ) : null}
        <Button variant="nav" onClick={() => setConfirming(true)}>
          {retryAllLabel ?? copy.retryAll}
        </Button>
        {showLibraryNav && nextId ? (
          <Button variant="nav" onClick={() => navigate(`/practice/${bookId}/${nextId}`, { state: navState })}>
            {`${copy.nextSection} ›`}
          </Button>
        ) : null}
      </div>
      {confirming ? (
        <Modal
          mode="confirm"
          title={retryAllConfirmText ?? copy.retryAllConfirm}
          cancelLabel={copy.cancel}
          confirmLabel={retryAllLabel ?? copy.retryAll}
          onClose={() => setConfirming(false)}
          onConfirm={() => {
            setConfirming(false);
            if (onRetryAll) onRetryAll();
            else restart();
          }}
        />
      ) : null}
    </div>
  );
}
