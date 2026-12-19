import { ScrollArea } from "../../components/ScrollArea";
import { copy, fillTemplate } from "../../copy";
import type { PaperCompletionBlock, PaperGroupDetail } from "../../lib/papers/content";
import { questionRangeLabel } from "../../lib/papers/labels";
import { PaperChoiceBlockView } from "./PaperChoiceBlock";
import { PaperMapBlockView } from "./PaperMapBlock";
import { PaperMatchingBlockView } from "./PaperMatchingBlock";
import styles from "./PaperSheet.module.css";

function CompletionBlockView({
  groupId,
  block,
  answers,
  onChange,
}: {
  groupId: string;
  block: PaperCompletionBlock;
  answers: Record<string, string>;
  onChange: (questionNumber: number, value: string) => void;
}) {
  return (
    <div className={styles.sections}>
      {block.sections.map((section, sectionIndex) => (
        <section key={`${groupId}-${block.firstQuestion}-sec-${sectionIndex}`} className={styles.group}>
          {section.heading ? <h3 className={styles.heading}>{section.heading}</h3> : null}
          <ol className={styles.list}>
            {section.questions.map((question) => {
              const value = answers[String(question.number)] ?? "";
              return (
                <li key={question.number} className={styles.row}>
                  <span className={styles.num}>{question.number}</span>
                  <p className={styles.prompt}>
                    {question.before}
                    <span className={styles.slot}>
                      <span className={styles.mirror} aria-hidden>
                        {value || " "}
                      </span>
                      <input
                        type="text"
                        className={styles.field}
                        value={value}
                        autoComplete="off"
                        autoCorrect="off"
                        autoCapitalize="off"
                        spellCheck={false}
                        aria-label={fillTemplate(copy.paperBlankAria, { number: question.number })}
                        onChange={(event) => onChange(question.number, event.target.value)}
                      />
                    </span>
                    {question.after}
                  </p>
                </li>
              );
            })}
          </ol>
        </section>
      ))}
    </div>
  );
}

export function PaperSheet({
  detail,
  answers,
  onCompletionChange,
  onChoiceChange,
}: {
  detail: PaperGroupDetail;
  answers: Record<string, string>;
  onCompletionChange: (questionNumber: number, value: string) => void;
  onChoiceChange: (numbers: readonly number[], selected: readonly string[]) => void;
}) {
  return (
    <div className={styles.sheet}>
      <ScrollArea className={styles.scroll} resetKey={detail.id}>
        <div className={styles.blocks}>
          {detail.blocks.map((block, index) => (
            <section key={`${detail.id}-block-${index}`} className={styles.block}>
              <div className={styles.instruction}>
                <span className={styles.instructionLabel}>
                  {questionRangeLabel(block.firstQuestion, block.lastQuestion)}
                </span>
                <span className={styles.instructionText}>{block.instruction}</span>
              </div>
              {block.kind === "completion" ? (
                <CompletionBlockView
                  groupId={detail.id}
                  block={block}
                  answers={answers}
                  onChange={onCompletionChange}
                />
              ) : block.kind === "choice" ? (
                <PaperChoiceBlockView block={block} answers={answers} onChoiceChange={onChoiceChange} />
              ) : block.kind === "matching" ? (
                <PaperMatchingBlockView block={block} answers={answers} onSelect={onCompletionChange} />
              ) : (
                <PaperMapBlockView block={block} answers={answers} onSelect={onCompletionChange} />
              )}
            </section>
          ))}
        </div>
      </ScrollArea>
    </div>
  );
}
