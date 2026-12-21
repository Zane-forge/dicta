import { copy, errorTypeLabel } from "../copy";
import type { ErrorType } from "../lib/judge";
import styles from "./Tag.module.css";

export type TagKind =
  | ErrorType
  | "keypoint"
  | "saved"
  | "added"
  | "unanswered"
  | "wrongChoice"
  | "missedChoice"
  | "partial"
  | "mastered"
  | "sourceIntensive"
  | "sourcePaper"
  | "excerpt"
  | "reservedMock";

const EXTRA_LABELS: Record<Exclude<TagKind, ErrorType>, string> = {
  keypoint: copy.keyPoint,
  saved: copy.notebookSaved,
  added: copy.notebookAddedMark,
  unanswered: copy.notebookUnansweredTag,
  wrongChoice: copy.notebookWrongChoiceTag,
  missedChoice: copy.notebookMissedChoiceTag,
  partial: copy.notebookPartialTag,
  mastered: copy.notebookMasteredTag,
  sourceIntensive: copy.notebookFilterIntensive,
  sourcePaper: copy.notebookFilterPaper,
  excerpt: copy.notebookExcerptTag,
  reservedMock: copy.settingsReserveBadge,
};

export function Tag({ kind }: { kind: TagKind }) {
  const label = kind in errorTypeLabel ? errorTypeLabel[kind as ErrorType] : EXTRA_LABELS[kind as Exclude<TagKind, ErrorType>];
  return (
    <span className={`${styles.tag} ${styles[kind]}`}>
      {kind === "reservedMock" ? (
        <svg className={styles.icon} viewBox="0 0 16 16" fill="none" aria-hidden>
          <path
            d="M4.25 2.75h7.5a.75.75 0 0 1 .75.75v10.25L8 10.95l-4.5 2.8V3.5a.75.75 0 0 1 .75-.75Z"
            stroke="currentColor"
            strokeWidth="1.4"
            strokeLinejoin="round"
          />
        </svg>
      ) : null}
      <span>{label}</span>
    </span>
  );
}
