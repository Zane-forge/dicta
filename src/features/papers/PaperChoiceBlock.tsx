import { copy, fillTemplate } from "../../copy";
import { readChoiceSelection, type PaperChoiceBlock, type PaperChoiceQuestion } from "../../lib/papers/content";
import styles from "./PaperChoiceBlock.module.css";

function questionLabel(numbers: readonly number[]): string {
  if (numbers.length === 1) return String(numbers[0]);
  return `${numbers[0]}–${numbers[numbers.length - 1]}`;
}

function toggleChoice(current: readonly string[], key: string, selectCount: number): string[] {
  if (selectCount === 1) {
    return current[0] === key ? [] : [key];
  }
  if (current.includes(key)) {
    return current.filter((item) => item !== key);
  }
  if (current.length >= selectCount) return [...current];
  return [...current, key];
}

function ChoiceQuestionCard({
  question,
  spoken,
  selected,
  onSelect,
}: {
  question: PaperChoiceQuestion;
  spoken: boolean;
  selected: readonly string[];
  onSelect: (next: string[]) => void;
}) {
  const multi = question.selectCount > 1;
  const full = multi && selected.length >= question.selectCount;
  const numText = questionLabel(question.numbers);
  const groupAria = spoken
    ? fillTemplate(copy.paperChoiceAria, { number: numText })
    : question.prompt;

  return (
    <li className={styles.card}>
      <div className={styles.promptHead}>
        <span className={styles.num}>{numText}</span>
        {spoken ? null : <p className={styles.prompt}>{question.prompt}</p>}
        {multi ? (
          <span className={styles.count}>
            {fillTemplate(copy.paperChoicePicked, { picked: selected.length, total: question.selectCount })}
          </span>
        ) : null}
      </div>
      <div className={styles.options} role="group" aria-label={groupAria}>
        {question.options.map((option) => {
          const active = selected.includes(option.key);
          const locked = full && !active;
          const classes = [styles.option, active ? styles.optionActive : "", locked ? styles.optionLocked : ""]
            .filter(Boolean)
            .join(" ");
          return (
            <button
              key={option.key}
              type="button"
              className={classes}
              aria-pressed={active}
              disabled={locked}
              onClick={() => onSelect(toggleChoice(selected, option.key, question.selectCount))}
            >
              <span className={`${styles.badge} ${active ? styles.badgeActive : ""}`}>{option.key}</span>
              <span className={styles.optionText}>{option.text}</span>
            </button>
          );
        })}
      </div>
    </li>
  );
}

export function PaperChoiceBlockView({
  block,
  answers,
  onChoiceChange,
}: {
  block: PaperChoiceBlock;
  answers: Record<string, string>;
  onChoiceChange: (numbers: readonly number[], selected: readonly string[]) => void;
}) {
  const spoken = block.promptDisplay === "spoken";
  return (
    <ol className={styles.list}>
      {block.questions.map((question) => (
        <ChoiceQuestionCard
          key={question.numbers.join("-")}
          question={question}
          spoken={spoken}
          selected={readChoiceSelection(answers, question.numbers)}
          onSelect={(next) => onChoiceChange(question.numbers, next)}
        />
      ))}
    </ol>
  );
}
