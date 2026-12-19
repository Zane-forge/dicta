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
  | "excerpt";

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
};

export function Tag({ kind }: { kind: TagKind }) {
  const label = kind in errorTypeLabel ? errorTypeLabel[kind as ErrorType] : EXTRA_LABELS[kind as Exclude<TagKind, ErrorType>];
  return <span className={`${styles.tag} ${styles[kind]}`}>{label}</span>;
}
