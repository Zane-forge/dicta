import { Button } from "../../components/Button";
import { GlassPopover } from "../../components/GlassPopover";
import { ProgressBar } from "../../components/ProgressBar";
import { copy, fillTemplate, historyPieceHeading } from "../../copy";
import { PlayIcon } from "./icons";
import styles from "./ContinueBar.module.css";

export function ContinueBar({
  bookTitle,
  pieceTitle,
  test,
  section,
  current,
  total,
  onContinue,
  title,
  detail,
  progressCaption,
  actionLabel = copy.continuePractice,
  heading = copy.continuePractice,
  ariaLabel = copy.continuePractice,
  progressLabel = copy.continuePractice,
}: {
  bookTitle: string;
  pieceTitle?: string;
  test: number;
  section: number;
  current: number;
  total: number;
  onContinue: () => void;
  /** 传入后不再用篇名或 Section 编号回退。首页不传，行为不变。 */
  title?: string;
  detail?: string;
  progressCaption?: string;
  actionLabel?: string;
  heading?: string | null;
  ariaLabel?: string;
  progressLabel?: string;
}) {
  const headingText = title ?? historyPieceHeading(test, section, pieceTitle);
  const detailText = detail ?? fillTemplate(copy.lastPracticedTo, { current, total });
  return (
    <section className={styles.wrap} aria-label={ariaLabel}>
      <GlassPopover padding="md" tone="active">
        <div className={styles.card}>
          {heading ? <h2 className={styles.heading}>{heading}</h2> : null}
          <div className={styles.row}>
            <Button
              variant="nav"
              className={styles.play}
              icon={<PlayIcon />}
              aria-label={ariaLabel}
              onClick={onContinue}
            />
            <div className={styles.meta}>
              <p className={styles.book}>{bookTitle}</p>
              <p className={styles.title}>{headingText}</p>
              {progressCaption ? (
                <p className={`${styles.sub} ${styles.subSplit}`}>
                  <span>{detailText}</span>
                  <span className={styles.caption}>{progressCaption}</span>
                </p>
              ) : (
                <p className={styles.sub}>{detailText}</p>
              )}
              <ProgressBar value={current} max={total} label={progressLabel} />
            </div>
            <Button variant="nav" aria-label={ariaLabel} onClick={onContinue}>
              {actionLabel}
            </Button>
          </div>
        </div>
      </GlassPopover>
    </section>
  );
}
