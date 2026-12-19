import { copy, fillTemplate } from "../../copy";
import { normalizeAnswer } from "../../lib/judge/normalize";
import type { PaperMatchingBlock } from "../../lib/papers/content";
import styles from "./PaperMatchingBlock.module.css";

export function PaperMatchingBlockView({
  block,
  answers,
  onSelect,
}: {
  block: PaperMatchingBlock;
  answers: Record<string, string>;
  onSelect: (questionNumber: number, value: string) => void;
}) {
  const usedLetters = new Set(
    block.questions
      .map((q) => normalizeAnswer(answers[String(q.number)] ?? "").toUpperCase())
      .filter(Boolean),
  );

  return (
    <div className={styles.wrap}>
      {block.leadPrompt ? <p className={styles.lead}>{block.leadPrompt}</p> : null}
      <div className={styles.layout}>
        <ol className={styles.questions}>
          {block.questions.map((question) => {
            const value = answers[String(question.number)] ?? "";
            return (
              <li key={question.number} className={styles.row}>
                <span className={styles.num}>{question.number}</span>
                <p className={styles.prompt}>{question.prompt}</p>
                <span className={styles.slot}>
                  <input
                    type="text"
                    className={styles.field}
                    value={value}
                    maxLength={2}
                    autoComplete="off"
                    autoCorrect="off"
                    autoCapitalize="characters"
                    spellCheck={false}
                    aria-label={fillTemplate(copy.paperMatchingAria, { number: question.number })}
                    onChange={(event) => onSelect(question.number, event.target.value)}
                  />
                </span>
              </li>
            );
          })}
        </ol>

        <aside className={styles.box} aria-label={block.boxTitle ?? copy.paperMatchingBoxTitle}>
          <div className={styles.boxHead}>
            <h3 className={styles.boxTitle}>{block.boxTitle ?? copy.paperMatchingBoxTitle}</h3>
            {block.allowReuse ? <span className={styles.reuse}>{copy.paperMatchingAllowReuse}</span> : null}
          </div>
          <ul className={styles.options}>
            {block.options.map((opt) => {
              const used = !block.allowReuse && usedLetters.has(opt.key);
              return (
                <li key={opt.key} className={`${styles.optRow} ${used ? styles.optUsed : ""}`}>
                  <span className={styles.optKey}>{opt.key}</span>
                  <span className={styles.optText}>{opt.text}</span>
                </li>
              );
            })}
          </ul>
        </aside>
      </div>
    </div>
  );
}
