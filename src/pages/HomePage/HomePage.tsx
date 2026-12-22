import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { AppColumns } from "../../components/AppColumns";
import { useOptionalAuthSync } from "../../components/AuthSyncProvider";
import { useExam } from "../../components/ExamProvider";
import { FullScreenLayout } from "../../components/FullScreenLayout";
import { Toaster, type ToastNotice } from "../../components/Toaster";
import { copy, fillTemplate } from "../../copy";
import { shanghaiDay } from "../../lib/calendar";
import { formatSectionHeadingForBook } from "../../lib/exam";
import { emptyNotebook, loadNotebook } from "../../lib/notebook";
import {
  buildPracticeCard,
  pickFirstStarterCard,
  readPlanDailyState,
  readPlanMode,
  writePlanDailyState,
  writePlanMode,
  type PlanDailyState,
  type PlanMode,
  type PlanTaskId,
} from "../../lib/plan";
import { fetchTodayDailyList, type DailyTopicMeta } from "../../lib/daily/api";
import { getPaperSetId } from "../../lib/preferences";
import { getLearningStorage } from "../../lib/sync/scopedStorage";
import { useOptionalLearningSettings } from "../../features/settings/LearningSettingsProvider";
import { HeaderAppearanceActions } from "../../features/home/AppearanceToggle";
import {
  DailyFeaturedCarousel,
  type DailyFeaturedCardItem,
} from "../../features/home/DailyFeaturedCarousel";
import { buildDailyFeaturedItems } from "../../features/home/dailyFeaturedData";
import { DailyRadio } from "../../features/home/DailyRadio";
import { BookProgress } from "../../features/home/BookProgress";
import { PracticeHistory, type PracticeHistoryItem } from "../../features/home/PracticeHistory";
import { Sidebar } from "../../features/home/Sidebar";
import { TodayPlanCard } from "../../features/home/TodayPlanCard";
import { ImportMaterialModal } from "../../features/imports/ImportMaterialModal";
import type { PracticePieceEntry } from "../../features/home/PracticePieceRow";
import { useHomeCatalog } from "../../features/home/useHomeCatalog";
import {
  buildPracticeHistory,
  cardProgressKey,
  progressMatrixCells,
  summarizeBookProgress,
  type HomeCard,
} from "../../features/home/sectionState";
import styles from "./HomePage.module.css";

function historyDetail(card: HomeCard): string {
  if (card.state.kind === "active") {
    return fillTemplate(copy.historyActive, { current: card.state.current, total: card.state.total });
  }
  if (card.state.kind === "done") {
    return fillTemplate(copy.historyDone, { accuracy: card.state.accuracy });
  }
  return "";
}

function historyItems(cards: readonly HomeCard[]): PracticeHistoryItem[] {
  return cards.map((card) => {
    const active = card.state.kind === "active";
    const name = formatSectionHeadingForBook({ bookId: card.bookId }, card.test, card.section);
    const actionLabel = active ? copy.continue : copy.viewResult;
    return {
      id: cardProgressKey(card),
      book: card.bookTitle,
      name,
      detail: historyDetail(card),
      tone: active ? "active" : "done",
      actionLabel,
      actionAria: `${actionLabel} ${name}`,
    };
  });
}

export function HomePage() {
  const navigate = useNavigate();
  const { exam } = useExam();
  const auth = useOptionalAuthSync();
  const learningSettings = useOptionalLearningSettings();
  const dataVersion = auth?.dataVersion ?? 0;
  const state = useHomeCatalog(exam);
  const catalog = state.status === "ready" ? state.catalog : null;
  const continueCard = catalog?.continueCard ?? null;

  const today = shanghaiDay();
  const [localPlanMode, setLocalPlanMode] = useState<PlanMode>(() => readPlanMode());
  const planMode: PlanMode = learningSettings
    ? learningSettings.preferences.planningMode === "self"
      ? "manual"
      : "auto"
    : localPlanMode;
  const reservedPaperIds = learningSettings?.preferences.reservedPaperIds ?? [];
  const [dailyState, setDailyState] = useState<PlanDailyState>(() => readPlanDailyState(today));
  const [dailyItems, setDailyItems] = useState<DailyTopicMeta[]>([]);
  const [toast, setToast] = useState<ToastNotice | null>(null);
  const [importModalOpen, setImportModalOpen] = useState(false);
  const [pendingImportAfterLogin, setPendingImportAfterLogin] = useState(false);

  useEffect(() => {
    if (!pendingImportAfterLogin) return;
    if (auth?.user && auth.activeDialog === null) {
      setPendingImportAfterLogin(false);
      setImportModalOpen(true);
      return;
    }
    if (!auth?.user && auth?.activeDialog === null) {
      setPendingImportAfterLogin(false);
    }
  }, [pendingImportAfterLogin, auth?.user, auth?.activeDialog]);

  function handleOpenImportMaterial() {
    if (!auth?.user) {
      setPendingImportAfterLogin(true);
      auth?.openAuthModal();
      return;
    }
    setImportModalOpen(true);
  }

  useEffect(() => {
    const controller = new AbortController();
    void fetchTodayDailyList(exam, controller.signal)
      .then((res) => setDailyItems(res.items))
      .catch((err) => {
        if (err instanceof DOMException && err.name === "AbortError") return;
        setDailyItems([]);
      });
    return () => controller.abort();
  }, [exam]);

  const dailyTopics = useMemo<readonly DailyFeaturedCardItem[]>(
    () => buildDailyFeaturedItems(dailyItems),
    [dailyItems],
  );

  const notebook = useMemo(() => {
    void dataVersion;
    try {
      return loadNotebook(getLearningStorage());
    } catch {
      return emptyNotebook();
    }
  }, [dataVersion]);

  const practiceCardData = useMemo(
    () =>
      buildPracticeCard({
        exam,
        cards: catalog?.cards ?? [],
        notebook,
        dailyState,
        reservedPaperIds,
      }),
    [exam, catalog?.cards, notebook, dailyState, reservedPaperIds],
  );

  const starterCard = useMemo(
    () => pickFirstStarterCard(catalog?.cards ?? [], reservedPaperIds),
    [catalog?.cards, reservedPaperIds],
  );

  const bookSummary = useMemo(
    () => summarizeBookProgress(catalog?.cards ?? []),
    [catalog?.cards],
  );
  const matrixCells = useMemo(
    () => progressMatrixCells(catalog?.cards ?? []),
    [catalog?.cards],
  );
  const history = useMemo(
    () => buildPracticeHistory(catalog?.cards ?? [], catalog?.lastSectionId ?? null),
    [catalog?.cards, catalog?.lastSectionId],
  );

  function handleModeChange(next: PlanMode) {
    setLocalPlanMode(next);
    writePlanMode(next);
    learningSettings?.savePreferences(
      { planningMode: next === "manual" ? "self" : "guided" },
      { silent: true },
    );
  }

  function updateDailyState(updater: (current: PlanDailyState) => PlanDailyState) {
    setDailyState((current) => {
      const base = current.day === today ? current : readPlanDailyState(today);
      const next = updater(base);
      writePlanDailyState(next);
      return next;
    });
  }

  function handleSkipTask(id: PlanTaskId) {
    updateDailyState((current) =>
      current.skippedIds.includes(id)
        ? current
        : { ...current, skippedIds: [...current.skippedIds, id] },
    );
  }

  function handleRestoreTask(id: PlanTaskId) {
    updateDailyState((current) => ({
      ...current,
      skippedIds: current.skippedIds.filter((item) => item !== id),
    }));
  }

  function handleSwapReplay() {
    updateDailyState((current) => ({
      ...current,
      replayOffset: current.replayOffset + 1,
    }));
  }

  function handleStartDailyMaterial() {
    setToast({
      tone: "success",
      message: copy.planDailyComingSoon,
      token: Date.now(),
    });
  }

  function handleSelectDailyTopic(topic: DailyFeaturedCardItem) {
    if (topic.day) {
      navigate(`/daily/${topic.day}/${exam}/${topic.id}`);
      return;
    }
    setToast({
      tone: "success",
      message: fillTemplate(copy.dailyTopicComingSoon, { topic: topic.englishName }),
      token: Date.now(),
    });
  }

  function openCard(card: HomeCard, entry: PracticePieceEntry = "dictation") {
    if (card.state.kind === "missing" || card.id.length === 0) return;
    const go = () => {
      if (entry === "blind") {
        navigate(`/practice/${card.bookId}/${card.id}?mode=blind`);
        return;
      }
      if (entry === "shadow") {
        navigate(`/shadowing/${card.bookId}/${card.id}`);
        return;
      }
      const path = card.state.kind === "done" ? `/result/${card.bookId}/${card.id}` : `/practice/${card.bookId}/${card.id}`;
      navigate(path);
    };
    if (entry === "dictation" && card.state.kind === "done") {
      go();
      return;
    }
    const paperSetId = getPaperSetId(card.bookId, card.test);
    if (learningSettings) {
      learningSettings.guardPaperSet(paperSetId, go, { bookTitle: card.bookTitle });
    } else {
      go();
    }
  }

  return (
    <FullScreenLayout fill>
      <AppColumns
        layout="home"
        sidebar={<Sidebar />}
        main={
          <>
          <header className={styles.header}>
            <div className={styles.titleRow}>
              <h1 className={styles.title}>{copy.homeTitle}</h1>
              <HeaderAppearanceActions />
            </div>
            {catalog?.progressNotice ? <p className={styles.notice}>{copy.progressReset}</p> : null}
            {state.status === "error" ? <p className={styles.notice}>{copy.contentLoadFailed}</p> : null}
          </header>

          <TodayPlanCard
            exam={exam}
            character={learningSettings?.preferences.assistantCharacter ?? "juanjuan"}
            onToggleCharacter={() => {
              const current = learningSettings?.preferences.assistantCharacter ?? "juanjuan";
              learningSettings?.savePreferences(
                { assistantCharacter: current === "juanjuan" ? "bobo" : "juanjuan" },
                { silent: true },
              );
            }}
            mode={planMode}
            onModeChange={handleModeChange}
            data={practiceCardData}
            continueCard={continueCard}
            starterCard={starterCard}
            onContinue={(card) => openCard(card, "dictation")}
            onStartStarter={(card) => openCard(card, "dictation")}
            onOpenReviewWords={() => navigate("/notebook")}
            onStartDailyMaterial={handleStartDailyMaterial}
            onStartReplayReal={(card) => openCard(card, "blind")}
            onSwapReplay={handleSwapReplay}
            onSkipTask={handleSkipTask}
            onRestoreTask={handleRestoreTask}
          />

          <DailyFeaturedCarousel
            topics={dailyTopics}
            onSelectTopic={handleSelectDailyTopic}
            onImportMaterial={handleOpenImportMaterial}
          />
          </>
        }
        aside={
          <>
          <DailyRadio />
          <BookProgress summary={bookSummary} cells={matrixCells} />
          <PracticeHistory
            records={historyItems(history)}
            onOpen={(id) => {
              const card = history.find((item) => cardProgressKey(item) === id);
              if (card) openCard(card);
            }}
          />
          </>
        }
      />
      <ImportMaterialModal
        open={importModalOpen}
        exam={exam}
        onClose={() => setImportModalOpen(false)}
      />
      <Toaster notice={toast} onClose={() => setToast(null)} />
    </FullScreenLayout>
  );
}
