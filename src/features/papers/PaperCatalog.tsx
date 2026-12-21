import { Button } from "../../components/Button";
import { GlassDropdownMenu } from "../../components/GlassDropdownMenu";
import { GlassPopover } from "../../components/GlassPopover";
import { ScrollArea } from "../../components/ScrollArea";
import { UnderlineTabs } from "../../components/UnderlineTabs";
import { copy } from "../../copy";
import { isCetExam, type ExamId } from "../../lib/exam";
import type { PaperScreen } from "../../lib/papers/screen";
import type { PaperAction, PaperBrowseMode, QuestionKind } from "../../lib/papers/types";
import { BookmarkIcon } from "../settings/icons";
import { useOptionalLearningSettings } from "../settings/LearningSettingsProvider";
import { PaperGroupRow } from "./PaperGroupRow";
import { PaperPager } from "./PaperPager";
import styles from "./PaperCatalog.module.css";

const KINDS: readonly { value: QuestionKind; label: string }[] = [
  { value: "completion", label: copy.paperKindCompletion },
  { value: "choice", label: copy.paperKindChoice },
  { value: "matching", label: copy.paperKindMatching },
  { value: "map", label: copy.paperKindMap },
];

const CET4_MATERIALS: readonly { value: string; label: string }[] = [
  { value: "all", label: copy.paperMaterialAll },
  { value: "1", label: copy.paperMaterialNews },
  { value: "2", label: copy.paperMaterialConversation },
  { value: "3", label: copy.paperMaterialPassage },
];

const CET6_MATERIALS: readonly { value: string; label: string }[] = [
  { value: "all", label: copy.paperMaterialAll },
  { value: "1", label: copy.paperMaterialConversation },
  { value: "2", label: copy.paperMaterialPassage },
  { value: "3", label: copy.paperMaterialLecture },
];

export function PaperCatalog({
  exam = "ielts",
  mode,
  kind,
  part,
  screen,
  onKind,
  onPart,
  onBook,
  onTest,
  onBookPage,
  onAction,
}: {
  exam?: ExamId;
  mode: PaperBrowseMode;
  kind: QuestionKind;
  part: string;
  screen: PaperScreen;
  onKind: (kind: QuestionKind) => void;
  onPart: (part: string) => void;
  onBook: (bookId: string) => void;
  onTest: (test: number) => void;
  onBookPage: (page: number) => void;
  onAction: (action: PaperAction) => void;
}) {
  const cet = isCetExam(exam);
  const typeMode = mode === "type";
  const rows = typeMode ? screen.type.rows : screen.book.rows;
  const empty = typeMode ? screen.type.empty : screen.book.empty;
  const resetKey = typeMode
    ? `type:${exam}:${kind}:${part}`
    : `book:${exam}:${screen.book.bookId ?? ""}:${screen.book.test ?? ""}`;

  const partLabel = screen.type.partOptions.find((item) => item.value === part)?.label ?? copy.paperAllParts;
  const bookFieldLabel = cet ? copy.paperSessionField : copy.paperBookField;
  const bookLabel =
    screen.book.bookOptions.find((item) => item.value === screen.book.bookId)?.label ?? bookFieldLabel;
  const cetMaterialTabs = exam === "cet6" ? CET6_MATERIALS : CET4_MATERIALS;
  const settings = useOptionalLearningSettings();
  const reserveButton = settings ? (
    <Button
      variant="text"
      size="compact"
      className={styles.reserveBtn}
      icon={<BookmarkIcon />}
      iconPosition="start"
      aria-label={copy.settingsReserveEntryAria}
      onClick={() => settings.openLearningSettings("reserve")}
    >
      {copy.settingsReserveEntry}
    </Button>
  ) : null;

  return (
    <GlassPopover padding="sm" fill>
      <div className={styles.card}>
        <div className={typeMode ? styles.filters : `${styles.filters} ${styles.filtersCompact}`}>
          {typeMode ? (
            cet ? (
              <>
                <UnderlineTabs
                  label={copy.paperMaterialLabel}
                  value={part}
                  options={cetMaterialTabs}
                  onChange={onPart}
                />
                {reserveButton}
              </>
            ) : (
              <>
                <UnderlineTabs label={copy.paperKindLabel} value={kind} options={KINDS} onChange={onKind} />
                <div className={styles.filterTools}>
                  {reserveButton}
                  <GlassDropdownMenu
                    ariaLabel={copy.paperPartLabel}
                    label={partLabel}
                    value={part}
                    items={screen.type.partOptions}
                    align="end"
                    onSelect={onPart}
                  />
                </div>
              </>
            )
          ) : (
            <>
              <div className={styles.filterMain}>
                <GlassDropdownMenu
                  ariaLabel={bookFieldLabel}
                  label={bookLabel}
                  value={screen.book.bookId ?? ""}
                  items={screen.book.bookOptions}
                  align="start"
                  onSelect={onBook}
                />
                <UnderlineTabs
                  label={cet ? copy.paperSetLabel : copy.paperTestLabel}
                  value={screen.book.test === null ? "" : String(screen.book.test)}
                  options={screen.book.testOptions}
                  onChange={(value) => onTest(Number(value))}
                />
              </div>
              {reserveButton}
            </>
          )}
        </div>
        <ScrollArea className={styles.scroller} resetKey={resetKey}>
          {rows.length === 0 ? (
            <p className={styles.empty}>{empty}</p>
          ) : (
            <div className={styles.rows} role="list">
              {rows.map((row) => (
                <PaperGroupRow key={row.id} row={row} onAction={onAction} />
              ))}
            </div>
          )}
        </ScrollArea>
        <footer className={styles.footer}>
          <p className={styles.summary}>{typeMode ? screen.type.summary : screen.book.summary}</p>
          {typeMode ? null : (
            <PaperPager
              page={screen.book.page}
              pages={screen.book.pages}
              previousLabel={copy.paperPreviousSet}
              nextLabel={copy.paperNextSet}
              onPage={onBookPage}
            />
          )}
        </footer>
      </div>
    </GlassPopover>
  );
}
