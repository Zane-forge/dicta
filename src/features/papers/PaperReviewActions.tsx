import { Button } from "../../components/Button";
import { copy } from "../../copy";
import styles from "./PaperReviewActions.module.css";

export interface PaperRowNotebookState {
  questionSaved: boolean;
  sentenceSaved: boolean;
  wordState: "none" | "saved" | "wrong";
  onToggleQuestion: () => void;
  onToggleSentence?: () => void;
  onPracticeWord?: () => void;
  onGoIntensive?: () => void;
  onOpenDetailReview?: () => void;
}

export function PaperReviewActions({ state }: { state?: PaperRowNotebookState }) {
  if (!state) return null;
  const wordLabel =
    state.wordState === "wrong"
      ? copy.notebookAddedMark
      : state.wordState === "saved"
        ? copy.notebookPracticingWord
        : copy.notebookPracticeThisWord;

  return (
    <div className={styles.bar}>
      {state.onOpenDetailReview ? (
        <Button
          variant="text"
          size="compact"
          className={styles.active}
          onClick={state.onOpenDetailReview}
        >
          逐题精讲 ›
        </Button>
      ) : null}
      <Button
        variant="text"
        size="compact"
        className={state.questionSaved ? styles.active : styles.btn}
        aria-pressed={state.questionSaved}
        onClick={state.onToggleQuestion}
      >
        {state.questionSaved ? copy.notebookSavedQuestion : copy.notebookSaveQuestion}
      </Button>
      {state.onToggleSentence ? (
        <Button
          variant="text"
          size="compact"
          className={state.sentenceSaved ? styles.active : styles.btn}
          aria-pressed={state.sentenceSaved}
          onClick={state.onToggleSentence}
        >
          {state.sentenceSaved ? copy.notebookSavedSentence : copy.notebookSaveSentence}
        </Button>
      ) : null}
      {state.onPracticeWord ? (
        <Button
          variant="text"
          size="compact"
          className={state.wordState !== "none" ? styles.active : styles.btn}
          aria-pressed={state.wordState !== "none"}
          onClick={state.onPracticeWord}
        >
          {wordLabel}
        </Button>
      ) : null}
      {state.onGoIntensive ? (
        <Button
          variant="text"
          size="compact"
          className={styles.btn}
          onClick={state.onGoIntensive}
        >
          {`${copy.paperReviewGoIntensive} ›`}
        </Button>
      ) : null}
    </div>
  );
}
