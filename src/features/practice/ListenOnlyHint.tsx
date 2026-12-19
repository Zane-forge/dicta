import { Button } from "../../components/Button";
import { copy } from "../../copy";
import styles from "./ListenOnlyHint.module.css";

export function ListenOnlyHint({ onReveal }: { onReveal: () => void }) {
  return (
    <div className={styles.hint}>
      <p className={styles.dots}>{copy.listenOnlyPlaceholder}</p>
      <Button variant="local" onClick={onReveal}>
        {copy.revealText}
      </Button>
    </div>
  );
}
