import { Button } from "../../components/Button";
import { GlassPopover } from "../../components/GlassPopover";
import { GlassTabs, type GlassTabOption } from "../../components/GlassTabs";
import { copy } from "../../copy";
import { isCetExam, type ExamId } from "../../lib/exam";
import { HeaderAppearanceActions } from "../home/AppearanceToggle";
import { ContinueBar } from "../home/ContinueBar";
import { BookIcon } from "../home/icons";
import type { PaperScreen } from "../../lib/papers/screen";
import type { PaperAction, PaperBrowseMode, QuestionKind } from "../../lib/papers/types";
import { GridIcon } from "./icons";
import { PaperCatalog } from "./PaperCatalog";
import styles from "./PaperMain.module.css";

const IELTS_MODES: readonly GlassTabOption<PaperBrowseMode>[] = [
  { value: "type", label: copy.paperByType, icon: <GridIcon /> },
  { value: "book", label: copy.paperByBook, icon: <BookIcon /> },
];

const CET_MODES: readonly GlassTabOption<PaperBrowseMode>[] = [
  { value: "type", label: copy.paperByMaterial, icon: <GridIcon /> },
  { value: "book", label: copy.paperBySession, icon: <BookIcon /> },
];

export function PaperMain({
  exam = "ielts",
  status,
  mode,
  kind,
  part,
  screen,
  onMode,
  onKind,
  onPart,
  onBook,
  onTest,
  onBookPage,
  onRetry,
  onAction,
}: {
  exam?: ExamId;
  status: "loading" | "error" | "ready";
  mode: PaperBrowseMode;
  kind: QuestionKind;
  part: string;
  screen: PaperScreen | null;
  onMode: (mode: PaperBrowseMode) => void;
  onKind: (kind: QuestionKind) => void;
  onPart: (part: string) => void;
  onBook: (bookId: string) => void;
  onTest: (test: number) => void;
  onBookPage: (page: number) => void;
  onRetry: () => void;
  onAction: (action: PaperAction) => void;
}) {
  const current = screen?.continue ?? null;
  const modes = isCetExam(exam) ? CET_MODES : IELTS_MODES;
  return (
    <>
      <header className={styles.header}>
        <h1 className={styles.title}>{copy.navPapers}</h1>
        <HeaderAppearanceActions />
      </header>
      {current ? (
        <ContinueBar
          bookTitle={current.bookTitle}
          title={current.title}
          detail={current.detail}
          progressCaption={current.caption}
          test={current.test}
          section={current.part}
          current={current.filled}
          total={current.total}
          heading={null}
          actionLabel={copy.paperContinueAction}
          ariaLabel={current.actionAria}
          progressLabel={current.caption}
          onContinue={() => onAction(current.action)}
        />
      ) : null}
      <GlassTabs label={copy.paperModeLabel} fullWidth value={mode} options={modes} onChange={onMode} />
      <section className={styles.board} aria-label={copy.navPapers}>
        {status === "ready" && screen ? (
          <PaperCatalog
            exam={exam}
            mode={mode}
            kind={kind}
            part={part}
            screen={screen}
            onKind={onKind}
            onPart={onPart}
            onBook={onBook}
            onTest={onTest}
            onBookPage={onBookPage}
            onAction={onAction}
          />
        ) : (
          <GlassPopover fill>
            <div className={styles.message}>
              {status === "error" ? (
                <>
                  <p>{copy.paperLoadFailed}</p>
                  <Button variant="nav" onClick={onRetry}>
                    {copy.retry}
                  </Button>
                </>
              ) : (
                <p>{copy.paperLoading}</p>
              )}
            </div>
          </GlassPopover>
        )}
      </section>
    </>
  );
}
