import { copy, fillTemplate } from "../../copy";
import { normalizeAnswer } from "../../lib/judge/normalize";
import { paperAssetUrl, type PaperMapBlock } from "../../lib/papers/content";
import { PaperMapFigure } from "./PaperMapFigure";
import styles from "./PaperMapBlock.module.css";

export function PaperMapBlockView({
  block,
  answers,
  onSelect,
}: {
  block: PaperMapBlock;
  answers: Record<string, string>;
  onSelect: (questionNumber: number, value: string) => void;
}) {
  const usedLetters = new Set(
    block.questions
      .map((q) => normalizeAnswer(answers[String(q.number)] ?? "").toUpperCase())
      .filter(Boolean),
  );
  const firstLetter = block.letterRange[0] ?? "A";
  const lastLetter = block.letterRange[block.letterRange.length - 1] ?? "A";

  return (
    <div className={styles.layout}>
      <div className={styles.mapCol}>
        <PaperMapFigure src={paperAssetUrl(block.image)} title={block.mapTitle} />
      </div>

      <div className={styles.listCol}>
        <div className={styles.rangeBar}>
          <span className={styles.rangeLabel}>
            {fillTemplate(copy.paperMapRange, { first: firstLetter, last: lastLetter })}
          </span>
          <div className={styles.letters} aria-hidden>
            {block.letterRange.map((letter) => (
              <span
                key={letter}
                className={`${styles.letterChip} ${usedLetters.has(letter) ? styles.letterUsed : ""}`}
              >
                {letter}
              </span>
            ))}
          </div>
        </div>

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
                    aria-label={fillTemplate(copy.paperMapAria, { number: question.number })}
                    onChange={(event) => onSelect(question.number, event.target.value)}
                  />
                </span>
              </li>
            );
          })}
        </ol>
      </div>
    </div>
  );
}
