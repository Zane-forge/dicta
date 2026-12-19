import { Button } from "../../components/Button";
import { pageLabel } from "../../lib/papers/labels";
import { ChevronIcon } from "../home/icons";
import styles from "./PaperCatalog.module.css";

export function PaperPager({
  page,
  pages,
  previousLabel,
  nextLabel,
  onPage,
}: {
  page: number;
  pages: number;
  previousLabel: string;
  nextLabel: string;
  onPage: (page: number) => void;
}) {
  const atStart = page <= 1;
  const atEnd = pages <= 0 || page >= pages;
  return (
    <div className={styles.pager}>
      <Button variant="nav" size="compact" aria-label={previousLabel} disabled={atStart} onClick={() => onPage(page - 1)}>
        <span className={styles.back}>
          <ChevronIcon />
        </span>
      </Button>
      <span className={styles.page} aria-live="polite">
        {pageLabel(page, pages)}
      </span>
      <Button variant="nav" size="compact" aria-label={nextLabel} disabled={atEnd} onClick={() => onPage(page + 1)}>
        <ChevronIcon />
      </Button>
    </div>
  );
}
