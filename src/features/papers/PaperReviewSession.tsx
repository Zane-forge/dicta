import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { Button } from "../../components/Button";
import { GlassPopover } from "../../components/GlassPopover";
import { Modal } from "../../components/Modal";
import { ScrollArea } from "../../components/ScrollArea";
import { Toaster, type ToastNotice } from "../../components/Toaster";
import { UnderlineTabs } from "../../components/UnderlineTabs";
import { copy, fillTemplate } from "../../copy";
import { examOfBookId } from "../../lib/exam";
import { buildCetPaperSetKey, evaluateCetReviewAccess } from "../../lib/membership";
import { useOptionalMembership } from "../membership/MembershipProvider";
import {
  confirmPaperSpellingWrong,
  hasPaperSentence,
  hasPaperWordSaved,
  hasPaperWordWrong,
  hasSavedPaperQuestion,
  loadNotebookLinks,
  saveNotebookLinks,
  setPaperSentenceSaved,
  setPaperWordSaved,
  setSavedPaperQuestion,
  type NotebookLinksStore,
} from "../../lib/notebook";
import {
  loadPaperCatalog,
  paperAssetUrl,
  paperAudioUrl,
  type PaperGroupDetail,
  type PaperMapBlock,
  type PaperQuestion,
} from "../../lib/papers/content";
import { resolveIeltsGroupReview } from "../../lib/papers/ieltsReviewContent";
import { resolveGroupReviewEntries, type ReviewIndexEntry } from "../../lib/papers/reviewContent";
import { CetReviewWorkspace } from "../cetReview/CetReviewWorkspace";
import { bookLabel, calendarLabel, testPartLabel } from "../../lib/papers/labels";
import {
  clearPaperDraft,
  formatLocalIso,
  paperErrorCounts,
  stampPaperAttempt,
  readPaperActivityStore,
  writePaperActivityStore,
  type PaperAttemptItem,
  type PaperAttemptRecord,
} from "../../lib/papers/storage";
import { getLearningStorage } from "../../lib/sync/scopedStorage";
import { ErrorBreakdown } from "../result/ErrorBreakdown";
import { ScoreSummary } from "../result/ScoreSummary";
import { ListeningTicket } from "./ListeningTicket";
import { PaperMapFigure } from "./PaperMapFigure";
import type { PaperRowNotebookState } from "./PaperReviewActions";
import { PaperReviewChoiceRow } from "./PaperReviewChoiceRow";
import { PaperReviewMatchingRow } from "./PaperReviewMatchingRow";
import { PaperReviewRow } from "./PaperReviewRow";
import { buildReviewEntries, type ReviewEntry } from "./reviewEntries";
import { useSegmentPlayer } from "./useSegmentPlayer";
import styles from "./PaperReviewSession.module.css";

type ReviewFilter = "all" | "wrong";

interface SpellingConfirmTarget {
  question: PaperQuestion;
  item: PaperAttemptItem;
}

export function PaperReviewSession({
  detail,
  attempt,
  headingOverride,
  backPath = "/papers",
  backLabel,
  redoPath,
  showNextGroup = true,
}: {
  detail: PaperGroupDetail;
  attempt: PaperAttemptRecord;
  headingOverride?: string;
  backPath?: string;
  backLabel?: string;
  redoPath?: string;
  showNextGroup?: boolean;
}) {
  const navigate = useNavigate();
  const location = useLocation();
  const membership = useOptionalMembership();
  const [searchParams] = useSearchParams();
  const fromNotebook = Boolean((location.state as { fromNotebook?: boolean } | null)?.fromNotebook);
  const focusQ = Number(searchParams.get("q") ?? 0);

  const [filter, setFilter] = useState<ReviewFilter>("all");
  const [showMap, setShowMap] = useState(true);
  const [nextGroupId, setNextGroupId] = useState<string | null>(null);
  const [links, setLinks] = useState<NotebookLinksStore>(() => loadNotebookLinks(getLearningStorage()));
  const [spellingTarget, setSpellingTarget] = useState<SpellingConfirmTarget | null>(null);
  const [notice, setNotice] = useState<ToastNotice | null>(null);
  const [reviewEntries, setReviewEntries] = useState<readonly ReviewIndexEntry[] | null>(null);
  const [detailQuestion, setDetailQuestion] = useState<number | null>(null);
  const autoOpenedFocusRef = useRef(false);
  const player = useSegmentPlayer(paperAudioUrl(detail.audio));
  const mapBlock = useMemo<PaperMapBlock | null>(
    () => detail.blocks.find((block): block is PaperMapBlock => block.kind === "map") ?? null,
    [detail.blocks],
  );

  const itemByNum = useMemo(() => new Map(attempt.items.map((item) => [item.number, item])), [attempt.items]);
  const entries = useMemo(() => buildReviewEntries(detail, itemByNum), [detail, itemByNum]);
  const errorCounts = useMemo(() => paperErrorCounts(attempt.items), [attempt.items]);
  const wrongCount = attempt.total - attempt.correct;

  const examKind = useMemo(() => examOfBookId(detail.bookId, detail.exam), [detail.bookId, detail.exam]);
  const isCetGroup = examKind === "cet4" || examKind === "cet6";
  const isIeltsPaperGroup = showNextGroup && examKind === "ielts";
  const cetPaperSetKey = useMemo(() => buildCetPaperSetKey(detail.bookId, detail.test), [detail.bookId, detail.test]);

  const requestOpenDetailReview = useCallback(
    (questionNum: number) => {
      if (!isCetGroup && !isIeltsPaperGroup) return;
      if (isCetGroup && membership) {
        const decision = evaluateCetReviewAccess(membership.state, cetPaperSetKey, examKind);
        if (!decision.allowed && decision.kind === "paywall_free_limit") {
          membership.openPaywall({
            reason: "cet_review_limit",
            used: decision.used,
            onUnlocked: () => {
              player.stop();
              setDetailQuestion(questionNum);
            },
          });
          return;
        }
        membership.recordCetTrialPaperSet(cetPaperSetKey);
      }
      player.stop();
      setDetailQuestion(questionNum);
    },
    [cetPaperSetKey, examKind, isCetGroup, isIeltsPaperGroup, membership, player],
  );

  const coveredQuestionSet = useMemo(() => {
    const set = new Set<number>();
    if (!reviewEntries) return set;
    for (const entry of reviewEntries) {
      for (const n of entry.questionNumbers) set.add(n);
    }
    return set;
  }, [reviewEntries]);

  useEffect(() => {
    if (!isCetGroup && !isIeltsPaperGroup) {
      setReviewEntries(null);
      setDetailQuestion(null);
      return;
    }
    const controller = new AbortController();
    let live = true;
    const req = isCetGroup
      ? resolveGroupReviewEntries(detail.id, controller.signal)
      : resolveIeltsGroupReview(detail.id, controller.signal).then((entry) =>
          entry ? [{ id: entry.id, questionNumbers: entry.questionNumbers }] : null,
        );
    void req
      .then((entries) => {
        if (!live) return;
        setReviewEntries(entries && entries.length > 0 ? entries : null);
      })
      .catch(() => {
        if (live) setReviewEntries(null);
      });
    return () => {
      live = false;
      controller.abort();
    };
  }, [detail.id, isCetGroup, isIeltsPaperGroup]);

  // 错题本带 ?q=题号 直达时，已收录四六级题组统一走精讲权限判定入口
  useEffect(() => {
    if (!focusQ || autoOpenedFocusRef.current) return;
    if (coveredQuestionSet.has(focusQ)) {
      autoOpenedFocusRef.current = true;
      requestOpenDetailReview(focusQ);
    }
  }, [coveredQuestionSet, focusQ, requestOpenDetailReview]);

  useEffect(() => {
    if (!focusQ || detailQuestion !== null) return;
    const node = document.querySelector<HTMLElement>(`[data-review-q="${focusQ}"]`);
    node?.scrollIntoView({ block: "center" });
  }, [focusQ, detailQuestion]);

  useEffect(() => {
    if (!showNextGroup) {
      setNextGroupId(null);
      return;
    }
    let live = true;
    const currentExam = examOfBookId(detail.bookId, detail.exam);
    void loadPaperCatalog()
      .then((catalog) => {
        if (!live) return;
        const available = catalog.filter(
          (g) => g.availability === "available" && examOfBookId(g.bookId, g.exam) === currentExam,
        );
        const idx = available.findIndex((g) => g.id === detail.id);
        setNextGroupId(idx >= 0 && idx + 1 < available.length ? (available[idx + 1]?.id ?? null) : null);
      })
      .catch(() => {
        if (live) setNextGroupId(null);
      });
    return () => {
      live = false;
    };
  }, [detail.id, detail.bookId, detail.exam]);

  const visible = useMemo(
    () => (filter === "all" ? entries : entries.filter((entry) => !entry.allCorrect)),
    [entries, filter],
  );

  const heading = headingOverride ?? `${bookLabel(detail.bookNumber, detail)} · ${testPartLabel(detail.test, detail.part, detail)}`;
  const when = calendarLabel(attempt.submittedAt, new Date());
  const tabs = [
    { value: "all" as const, label: fillTemplate(copy.paperReviewAll, { count: attempt.total }) },
    { value: "wrong" as const, label: fillTemplate(copy.paperReviewWrongOnly, { count: wrongCount }) },
  ];

  function persistLinks(next: NotebookLinksStore, successMessage?: string) {
    if (!saveNotebookLinks(next, getLearningStorage())) {
      setNotice({ tone: "error", message: copy.notebookWriteFailed, token: Date.now() });
      return;
    }
    setLinks(next);
    if (successMessage) {
      setNotice({ tone: "success", message: successMessage, token: Date.now() });
    }
  }

  function notebookStateFor(entry: ReviewEntry): PaperRowNotebookState {
    const questionSaved = hasSavedPaperQuestion(links, detail.id, entry.numbers);
    const sentenceSaved = hasPaperSentence(links, detail.id, entry.numbers);
    const hasTranscript = Boolean(entry.question.transcript?.trim());
    const now = formatLocalIso(new Date());

    const baseMeta = {
      groupId: detail.id,
      bookId: detail.bookId,
      bookNumber: detail.bookNumber,
      test: detail.test,
      part: detail.part,
      createdAt: now,
    };

    const onToggleQuestion = () => {
      const next = setSavedPaperQuestion(
        loadNotebookLinks(getLearningStorage()),
        { ...baseMeta, questionNumbers: entry.numbers },
        !questionSaved,
      );
      persistLinks(next, questionSaved ? copy.notebookRemoved : copy.notebookAdded);
    };

    const onToggleSentence = hasTranscript
      ? () => {
          const next = setPaperSentenceSaved(
            loadNotebookLinks(getLearningStorage()),
            { ...baseMeta, questionNumbers: entry.numbers },
            !sentenceSaved,
          );
          persistLinks(next, sentenceSaved ? copy.notebookRemoved : copy.notebookAdded);
        }
      : undefined;

    if (entry.kind !== "completion") {
      const firstRef = entry.kind === "choice" ? entry.question.sentenceRefs?.[0] : undefined;
      const onGoIntensive = firstRef
        ? () => {
            player.stop();
            navigate(`/practice/${firstRef.bookId}/${firstRef.sectionId}?sentence=${firstRef.sentenceIndex}`, {
              state: {
                returnTo: `${location.pathname}?q=${entry.numbers[0] ?? 1}`,
                returnLabel: copy.practiceReturnToPaper,
              },
            });
          }
        : undefined;
      const firstNum = entry.numbers[0];
      const onOpenDetailReview =
        entry.kind === "choice" && firstNum !== undefined && coveredQuestionSet.has(firstNum)
          ? () => requestOpenDetailReview(firstNum)
          : undefined;
      return {
        questionSaved,
        sentenceSaved,
        wordState: "none",
        onToggleQuestion,
        onToggleSentence,
        onGoIntensive,
        onOpenDetailReview,
      };
    }

    const isConfirmedWrong = hasPaperWordWrong(links, attempt.id, detail.id, entry.question.number);
    const isWordSaved = hasPaperWordSaved(links, detail.id, entry.question.number);
    const wordState: PaperRowNotebookState["wordState"] = isConfirmedWrong ? "wrong" : isWordSaved ? "saved" : "none";

    const onPracticeWord = () => {
      if (isConfirmedWrong) return;
      if (isWordSaved) {
        const next = setPaperWordSaved(
          loadNotebookLinks(getLearningStorage()),
          {
            ...baseMeta,
            questionNumber: entry.question.number,
            attemptId: attempt.id,
            answer: entry.question.answer,
            input: entry.item.input,
          },
          false,
        );
        persistLinks(next, copy.notebookRemoved);
        return;
      }
      if (!entry.item.correct && entry.item.errorType === "spelling") {
        setSpellingTarget({ question: entry.question, item: entry.item });
        return;
      }
      const next = setPaperWordSaved(
        loadNotebookLinks(getLearningStorage()),
        {
          ...baseMeta,
          questionNumber: entry.question.number,
          attemptId: attempt.id,
          answer: entry.question.answer,
          input: entry.item.input,
        },
        true,
      );
      persistLinks(next, copy.notebookAdded);
    };

    return { questionSaved, sentenceSaved, wordState, onToggleQuestion, onToggleSentence, onPracticeWord };
  }

  function handleConfirmSpelling(asWrong: boolean) {
    if (!spellingTarget) return;
    const { question, item } = spellingTarget;
    const draft = {
      groupId: detail.id,
      bookId: detail.bookId,
      bookNumber: detail.bookNumber,
      test: detail.test,
      part: detail.part,
      questionNumber: question.number,
      attemptId: attempt.id,
      answer: question.answer,
      input: item.input,
      createdAt: formatLocalIso(new Date()),
    };
    const storage = getLearningStorage();
    const next = asWrong
      ? confirmPaperSpellingWrong(loadNotebookLinks(storage), draft)
      : setPaperWordSaved(loadNotebookLinks(storage), draft, true);
    persistLinks(next, copy.notebookAdded);
    setSpellingTarget(null);
  }

  function handleRedo() {
    player.stop();
    const storage = getLearningStorage();
    const store = readPaperActivityStore(storage);
    writePaperActivityStore(clearPaperDraft(store, detail.id), storage);
    navigate(redoPath ?? `/papers/${detail.id}`);
  }

  const firstCoveredQuestion = useMemo(() => {
    if (!reviewEntries || reviewEntries.length === 0) return null;
    if (filter === "wrong") {
      const wrongHit = visible.find((entry) => entry.numbers.some((n) => coveredQuestionSet.has(n)));
      const found = wrongHit?.numbers.find((n) => coveredQuestionSet.has(n));
      if (found !== undefined) return found;
    }
    return reviewEntries[0]?.questionNumbers[0] ?? null;
  }, [coveredQuestionSet, filter, reviewEntries, visible]);

  if (detailQuestion !== null && reviewEntries && reviewEntries.length > 0) {
    return (
      <CetReviewWorkspace
        detail={detail}
        attempt={attempt}
        initialQuestionNumber={detailQuestion}
        wrongOnly={filter === "wrong"}
        backSummaryLabel="返回成绩单"
        onBackToSummary={() => setDetailQuestion(null)}
        onFallbackLegacy={() => setDetailQuestion(null)}
      />
    );
  }

  return (
    <div className={styles.shell}>
      <header className={styles.top}>
        <h1 className={styles.heading}>
          <Button variant="nav" onClick={() => navigate(fromNotebook ? "/notebook" : backPath)}>
            {fromNotebook ? `← ${copy.notebookBackFromPaper}` : `← ${heading}`}
          </Button>
        </h1>
        <span className={styles.meta}>{fromNotebook ? `${heading} · ${when}` : when}</span>
      </header>

      <div className={styles.board}>
        <GlassPopover padding="md">
          <ScoreSummary correct={attempt.correct} total={attempt.total} accuracy={attempt.accuracy} keyPoint={null} />
          <ErrorBreakdown counts={errorCounts} />
        </GlassPopover>

        <ListeningTicket
          heading={heading}
          attempt={attempt}
          onStamp={() => {
            const saved = stampPaperAttempt(detail.id, attempt.id, getLearningStorage());
            if (!saved) setNotice({ tone: "error", message: copy.ticketSaveFailed, token: Date.now() });
            return saved;
          }}
        />
        {player.error ? <p className={styles.audioError}>{copy.audioFailed}</p> : null}

        <div className={styles.listCard}>
          <GlassPopover padding="sm" fill>
            <div className={styles.listHead}>
              <UnderlineTabs label={copy.paperReview} value={filter} options={tabs} onChange={setFilter} />
              <div className={styles.listHeadActions}>
                {firstCoveredQuestion !== null ? (
                  <Button
                    variant="local"
                    size="compact"
                    onClick={() => requestOpenDetailReview(firstCoveredQuestion)}
                  >
                    进入逐题精讲 ›
                  </Button>
                ) : null}
                {mapBlock ? (
                  <Button variant="local" size="compact" onClick={() => setShowMap((open) => !open)}>
                    {showMap ? copy.paperMapHide : copy.paperMapShow}
                  </Button>
                ) : null}
              </div>
            </div>
            {visible.length === 0 ? (
              <p className={styles.empty}>{copy.paperReviewNoMistakes}</p>
            ) : (
              <ScrollArea className={styles.scroll} resetKey={`${attempt.id}:${filter}`}>
                {mapBlock && showMap ? (
                  <div className={styles.mapPreview}>
                    <PaperMapFigure src={paperAssetUrl(mapBlock.image)} title={mapBlock.mapTitle} compact />
                  </div>
                ) : null}
                <ol className={styles.list}>
                  {visible.map((entry) => {
                    const nb = notebookStateFor(entry);
                    return entry.kind === "completion" ? (
                      <PaperReviewRow
                        key={entry.id}
                        question={entry.question}
                        item={entry.item}
                        playing={player.activeId === String(entry.id)}
                        onToggleClip={() =>
                          player.playSegment(String(entry.id), entry.question.clipStart, entry.question.clipEnd)
                        }
                        notebook={nb}
                      />
                    ) : entry.kind === "choice" ? (
                      <PaperReviewChoiceRow
                        key={entry.id}
                        question={entry.question}
                        items={entry.items}
                        spoken={entry.spoken}
                        passageAudio={entry.passageAudio}
                        activeClipId={player.activeId}
                        onToggleClip={(clipId, startSec, endSec) => player.playSegment(clipId, startSec, endSec)}
                        notebook={nb}
                      />
                    ) : (
                      <PaperReviewMatchingRow
                        key={entry.id}
                        question={entry.question}
                        options={entry.options}
                        item={entry.item}
                        playing={player.activeId === String(entry.id)}
                        onToggleClip={() =>
                          player.playSegment(String(entry.id), entry.question.clipStart, entry.question.clipEnd)
                        }
                        notebook={nb}
                      />
                    );
                  })}
                </ol>
              </ScrollArea>
            )}
          </GlassPopover>
        </div>
      </div>

      <footer className={styles.actions}>
        <Button variant="nav" onClick={handleRedo}>
          {copy.paperReviewRedo}
        </Button>
        <Button variant="nav" onClick={() => navigate(fromNotebook ? "/notebook" : backPath)}>
          {fromNotebook ? copy.notebookBackFromPaper : (backLabel ?? copy.paperBackToCatalog)}
        </Button>
        {nextGroupId ? (
          <Button variant="nav" onClick={() => navigate(`/papers/${nextGroupId}`)}>
            {`${copy.paperReviewNextGroup} ›`}
          </Button>
        ) : null}
      </footer>

      {spellingTarget ? (
        <Modal
          mode="confirm"
          title={copy.notebookConfirmSpellingTitle}
          description={`${copy.notebookWrote}「${spellingTarget.item.input}」，${copy.notebookCorrectAnswer}「${spellingTarget.question.answer}」`}
          cancelLabel={copy.cancel}
          confirmLabel={copy.notebookConfirmSpellingYes}
          onClose={() => setSpellingTarget(null)}
          onConfirm={() => handleConfirmSpelling(true)}
        />
      ) : null}

      <Toaster notice={notice} onClose={() => setNotice(null)} />
    </div>
  );
}
