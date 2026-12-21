import { useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { AppColumns } from "../../components/AppColumns";
import { useExam } from "../../components/ExamProvider";
import { FullScreenLayout } from "../../components/FullScreenLayout";
import { Toaster, type ToastNotice } from "../../components/Toaster";
import { PAPER_HISTORY_PREVIEW } from "../../config";
import { copy } from "../../copy";
import { BookProgress } from "../../features/home/BookProgress";
import { PracticeHistory, type PracticeHistoryItem } from "../../features/home/PracticeHistory";
import { Sidebar } from "../../features/home/Sidebar";
import { HistoryDialog } from "../../features/papers/HistoryDialog";
import { PaperMain } from "../../features/papers/PaperMain";
import { realPaperSource } from "../../features/papers/source";
import { usePapers } from "../../features/papers/usePapers";
import { useOptionalLearningSettings } from "../../features/settings/LearningSettingsProvider";
import { paperActionNotice } from "../../lib/papers/labels";
import type { PaperHistoryEntry } from "../../lib/papers/screen";
import type { PaperAction, PaperDataSource } from "../../lib/papers/types";
import { getPaperSetId, paperSetIdFromGroupId } from "../../lib/preferences";

function toHistory(entries: readonly PaperHistoryEntry[]): PracticeHistoryItem[] {
  return entries.map((entry) => ({
    id: entry.attemptId,
    book: entry.book,
    name: entry.name,
    detail: entry.detail,
    tone: "done",
    actionLabel: copy.paperReview,
    actionAria: entry.actionAria,
  }));
}

const EMPTY_PROGRESS = { done: 0, active: 0, fresh: 0, percent: 0 };

export function PapersPage({
  source = realPaperSource,
  onAction,
}: {
  source?: PaperDataSource;
  onAction?: (action: PaperAction) => void;
}) {
  const navigate = useNavigate();
  const { exam } = useExam();
  const papers = usePapers(source, exam);
  const learningSettings = useOptionalLearningSettings();
  const [notice, setNotice] = useState<ToastNotice | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false);
  const token = useRef(0);
  const screen = papers.screen;
  const history = toHistory(screen?.history ?? []);
  const part = papers.preference.type.part === "all" ? "all" : String(papers.preference.type.part);

  function executeAction(action: PaperAction) {
    if (onAction) {
      onAction(action);
      const group = papers.locate(action.groupId);
      token.current += 1;
      setNotice({
        tone: "success",
        token: token.current,
        message: group
          ? paperActionNotice(group.bookNumber, group.test, group.part, action.kind, group)
          : copy.paperPendingContinue,
      });
      return;
    }
    if (action.kind === "review") {
      navigate(`/papers/${action.groupId}/review/${action.attemptId}`);
      return;
    }
    navigate(`/papers/${action.groupId}`);
  }

  function handle(action: PaperAction) {
    setHistoryOpen(false);
    if (action.kind === "review" || !learningSettings) {
      executeAction(action);
      return;
    }
    const group = papers.locate(action.groupId);
    const paperSetId = group
      ? getPaperSetId(group.bookId, group.test)
      : paperSetIdFromGroupId(action.groupId);
    learningSettings.guardPaperSet(paperSetId, () => executeAction(action));
  }

  function openAttempt(id: string) {
    const entry = screen?.history.find((item) => item.attemptId === id);
    if (entry) handle(entry.action);
  }

  return (
    <FullScreenLayout fill>
      <AppColumns
        sidebar={<Sidebar current="papers" />}
        main={
          <PaperMain
            exam={exam}
            status={papers.status}
            mode={papers.preference.mode}
            kind={papers.preference.type.kind}
            part={part}
            screen={screen}
            onMode={papers.setMode}
            onKind={papers.setKind}
            onPart={(value) => papers.setPart(value === "all" ? "all" : Number(value))}
            onBook={papers.setBook}
            onTest={papers.setTest}
            onBookPage={papers.setBookPage}
            onRetry={papers.retry}
            onAction={handle}
          />
        }
        aside={
          <>
            <BookProgress
              title={screen?.progress.title ?? copy.paperFillProgress}
              summary={screen?.progress ?? EMPTY_PROGRESS}
              cells={screen?.progress.cells ?? []}
              emptyLabel={screen ? copy.paperComingSoon : undefined}
            />
            <PracticeHistory
              records={history.slice(0, PAPER_HISTORY_PREVIEW)}
              headerAction={{
                label: copy.paperHistoryAll,
                ariaLabel: copy.paperHistoryAllTitle,
                onClick: () => setHistoryOpen(true),
              }}
              onOpen={openAttempt}
            />
          </>
        }
      />
      {historyOpen ? <HistoryDialog records={history} onClose={() => setHistoryOpen(false)} onOpen={openAttempt} /> : null}
      <Toaster notice={notice} onClose={() => setNotice(null)} />
    </FullScreenLayout>
  );
}
