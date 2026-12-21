import { useMemo } from "react";
import { useNavigate } from "react-router-dom";
import { AppColumns } from "../../components/AppColumns";
import { useExam } from "../../components/ExamProvider";
import { FullScreenLayout } from "../../components/FullScreenLayout";
import { copy, fillTemplate } from "../../copy";
import { formatSectionHeadingForBook } from "../../lib/exam";
import { HeaderAppearanceActions } from "../../features/home/AppearanceToggle";
import { DailyRadio } from "../../features/home/DailyRadio";
import { BookProgress } from "../../features/home/BookProgress";
import { ContinueBar } from "../../features/home/ContinueBar";
import { LibraryAccordion } from "../../features/home/LibraryAccordion";
import { PracticeHistory, type PracticeHistoryItem } from "../../features/home/PracticeHistory";
import { Sidebar } from "../../features/home/Sidebar";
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
  const state = useHomeCatalog(exam);
  const catalog = state.status === "ready" ? state.catalog : null;
  const continueCard = catalog?.continueCard ?? null;
  const continueState = continueCard?.state;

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

          {continueCard && continueState?.kind === "active" ? (
            <ContinueBar
              bookTitle={continueCard.bookTitle}
              pieceTitle={continueCard.title}
              test={continueCard.test}
              section={continueCard.section}
              current={continueState.current}
              total={continueState.total}
              onContinue={() => navigate(`/practice/${continueCard.bookId}/${continueCard.id}`)}
            />
          ) : null}

          <section className={styles.practice} aria-label={copy.allLibrary}>
            <div className={styles.practiceHead}>
              <h2 className={styles.sectionTitle}>{copy.allLibrary}</h2>
            </div>
            {catalog ? (
              <LibraryAccordion
                books={catalog.books}
                defaultExpandedBookId={catalog.defaultExpandedBookId}
                defaultExpandedTest={continueCard?.test ?? catalog.cards.find((card) => cardProgressKey(card) === catalog.lastSectionId)?.test ?? null}
                onOpenCard={openCard}
              />
            ) : null}
          </section>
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
    </FullScreenLayout>
  );
}
