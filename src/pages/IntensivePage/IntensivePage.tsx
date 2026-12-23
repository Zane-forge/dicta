import { useMemo } from "react";
import { useNavigate } from "react-router-dom";
import { AppColumns } from "../../components/AppColumns";
import { useExam } from "../../components/ExamProvider";
import { FullScreenLayout } from "../../components/FullScreenLayout";
import { copy, fillTemplate } from "../../copy";
import { HeaderAppearanceActions } from "../../features/home/AppearanceToggle";
import { BookProgress } from "../../features/home/BookProgress";
import { LibraryAccordion } from "../../features/home/LibraryAccordion";
import { PracticeHistory, type PracticeHistoryItem } from "../../features/home/PracticeHistory";
import type { PracticePieceEntry } from "../../features/home/PracticePieceRow";
import { Sidebar } from "../../features/home/Sidebar";
import {
  buildPracticeHistory,
  cardProgressKey,
  progressMatrixCells,
  summarizeBookProgress,
  type HomeCard,
} from "../../features/home/sectionState";
import { useHomeCatalog } from "../../features/home/useHomeCatalog";
import { useOptionalLearningSettings } from "../../features/settings/LearningSettingsProvider";
import { formatSectionHeadingForBook } from "../../lib/exam";
import { getPaperSetId } from "../../lib/preferences";
import styles from "./IntensivePage.module.css";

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

export function IntensivePage() {
  const navigate = useNavigate();
  const { exam } = useExam();
  const learningSettings = useOptionalLearningSettings();
  const state = useHomeCatalog(exam);
  const catalog = state.status === "ready" ? state.catalog : null;
  const continueCard = catalog?.continueCard ?? null;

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

  function openCard(card: HomeCard, entry: PracticePieceEntry = "dictation") {
    if (card.state.kind === "missing" || card.id.length === 0) return;
    const navState = { backTo: "/intensive" };
    const go = () => {
      if (entry === "blind") {
        navigate(`/practice/${card.bookId}/${card.id}?mode=blind`, { state: navState });
        return;
      }
      if (entry === "shadow") {
        navigate(`/shadowing/${card.bookId}/${card.id}`, { state: navState });
        return;
      }
      const path =
        card.state.kind === "done"
          ? `/result/${card.bookId}/${card.id}`
          : `/practice/${card.bookId}/${card.id}`;
      navigate(path, { state: navState });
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
        sidebar={<Sidebar current="intensive" />}
        main={
          <>
            <header className={styles.header}>
              <div className={styles.titleRow}>
                <h1 className={styles.title}>{copy.navIntensive}</h1>
                <HeaderAppearanceActions />
              </div>
              {catalog?.progressNotice ? <p className={styles.notice}>{copy.progressReset}</p> : null}
              {state.status === "error" ? <p className={styles.notice}>{copy.contentLoadFailed}</p> : null}
            </header>

            <section className={styles.practice} aria-label={copy.allLibrary}>
              {catalog ? (
                <LibraryAccordion
                  books={catalog.books}
                  defaultExpandedBookId={catalog.defaultExpandedBookId}
                  defaultExpandedTest={
                    continueCard?.test ??
                    catalog.cards.find((card) => cardProgressKey(card) === catalog.lastSectionId)?.test ??
                    null
                  }
                  onOpenCard={openCard}
                />
              ) : null}
            </section>
          </>
        }
        aside={
          <>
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
    </FullScreenLayout>
  );
}
