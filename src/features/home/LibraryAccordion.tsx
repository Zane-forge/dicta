import { useEffect, useState } from "react";
import { GlassPopover } from "../../components/GlassPopover";
import { copy, fillTemplate } from "../../copy";
import { ChevronIcon } from "./icons";
import type { PracticePieceEntry } from "./PracticePieceRow";
import { SectionBucketRow } from "./SectionBucketRow";
import { groupLibrary, type BookGroup, type HomeCard } from "./sectionState";
import styles from "./LibraryAccordion.module.css";

export function LibraryAccordion({
  books,
  defaultExpandedBookId,
  defaultExpandedTest,
  onOpenCard,
}: {
  books: readonly BookGroup[];
  defaultExpandedBookId: string | null;
  defaultExpandedTest?: number | null;
  onOpenCard: (card: HomeCard, entry?: PracticePieceEntry) => void;
}) {
  const [expandedBookId, setExpandedBookId] = useState<string | null>(defaultExpandedBookId);
  const [expandedTest, setExpandedTest] = useState<number | null>(defaultExpandedTest ?? null);

  useEffect(() => {
    setExpandedBookId(defaultExpandedBookId);
    setExpandedTest(defaultExpandedTest ?? null);
  }, [defaultExpandedBookId, defaultExpandedTest]);

  if (books.length === 0) {
    return (
      <div className={styles.host}>
        <p className={styles.empty}>{copy.libraryEmpty}</p>
      </div>
    );
  }

  function toggleBook(bookId: string) {
    setExpandedBookId((current) => {
      if (current === bookId) return null;
      setExpandedTest(null);
      return bookId;
    });
  }

  function toggleTest(test: number) {
    setExpandedTest((current) => (current === test ? null : test));
  }

  return (
    <div className={styles.host}>
      <div className={styles.list}>
        {books.map((book) => {
          const open = expandedBookId === book.id;
          const tests = groupLibrary(book.cards);
          return (
            <GlassPopover key={book.id} padding="sm">
              <div className={styles.book}>
                <button
                  type="button"
                  className={styles.header}
                  aria-expanded={open}
                  data-neu-press=""
                  onClick={() => toggleBook(book.id)}
                >
                  <span className={`${styles.chevron} ${open ? styles.chevronOpen : ""}`} aria-hidden>
                    <ChevronIcon />
                  </span>
                  <span className={styles.title}>{book.title}</span>
                  <span className={styles.count}>
                    {fillTemplate(copy.bookProgressCount, { done: book.done, total: book.total })}
                  </span>
                  <span className={styles.percent}>{book.percent}%</span>
                </button>

                <div className={`${styles.panel} ${open ? styles.panelOpen : ""}`}>
                  <div className={styles.panelInner}>
                    <div className={styles.sections} role="group" aria-label={book.title}>
                      {tests.map((group) => (
                        <SectionBucketRow
                          key={`${book.id}-t${group.test}`}
                          bookId={book.id}
                          group={group}
                          expanded={expandedTest === group.test}
                          onToggle={() => toggleTest(group.test)}
                          onOpenCard={onOpenCard}
                        />
                      ))}
                    </div>
                  </div>
                </div>
              </div>
            </GlassPopover>
          );
        })}
      </div>
    </div>
  );
}
