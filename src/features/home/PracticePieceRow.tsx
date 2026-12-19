import { Button } from "../../components/Button";
import { StatusRow } from "../../components/StatusRow";
import { copy, fillTemplate, sectionLabel } from "../../copy";
import { examOfBookId, formatPartLabel, isCetExam } from "../../lib/exam";
import { HeadphonesIcon } from "./icons";
import type { HomeCard } from "./sectionState";

/** 跟读页面还没接上，先保留入口，不跳转。 */
const SECTION_ENTRIES = [
  { id: "dictation", label: copy.modeDictation, opens: true },
  { id: "blind", label: copy.modeBlind, opens: true },
  { id: "shadow", label: copy.modeShadow, opens: false },
] as const;

export type PracticePieceEntry = "dictation" | "blind";

function detail(card: HomeCard): { text: string; tone: "idle" | "active" | "done" } {
  if (card.state.kind === "active") {
    return {
      text: fillTemplate(copy.historyActive, { current: card.state.current, total: card.state.total }),
      tone: "active",
    };
  }
  if (card.state.kind === "done") {
    return {
      text: fillTemplate(copy.historyDone, { accuracy: card.state.accuracy }),
      tone: "done",
    };
  }
  return { text: copy.progressNew, tone: "idle" };
}

export function PracticePieceRow({
  card,
  onOpen,
}: {
  card: HomeCard;
  onOpen: (card: HomeCard, entry?: PracticePieceEntry) => void;
}) {
  const info = detail(card);
  const exam = examOfBookId(card.bookId);
  const name = isCetExam(exam)
    ? formatPartLabel({ bookId: card.bookId, exam }, card.section)
    : sectionLabel(card.section);

  return (
    <StatusRow
      icon={<HeadphonesIcon />}
      iconTone={info.tone}
      detailTone={info.tone}
      title={name}
      detail={info.text}
      actions={SECTION_ENTRIES.map((entry) => (
        <Button
          key={entry.id}
          variant="nav"
          interactive={entry.opens}
          aria-label={`${name} ${entry.label}`}
          onClick={entry.opens ? () => onOpen(card, entry.id === "blind" ? "blind" : "dictation") : undefined}
        >
          {entry.label}
        </Button>
      ))}
    />
  );
}
