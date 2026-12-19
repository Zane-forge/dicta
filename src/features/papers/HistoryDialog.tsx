import { Button } from "../../components/Button";
import { GlassPopover } from "../../components/GlassPopover";
import { ScrollArea } from "../../components/ScrollArea";
import { copy } from "../../copy";
import { PracticeHistoryList, type PracticeHistoryItem } from "../home/PracticeHistory";
import styles from "./HistoryDialog.module.css";

export function HistoryDialog({
  records,
  onOpen,
  onClose,
}: {
  records: readonly PracticeHistoryItem[];
  onOpen: (id: string) => void;
  onClose: () => void;
}) {
  return (
    <div className={styles.backdrop}>
      <div className={styles.stage}>
        <GlassPopover padding="none" layout="dialog" role="dialog" aria-modal aria-label={copy.paperHistoryAllTitle}>
          <div className={styles.pane}>
            <h2 className={styles.title}>{copy.paperHistoryAllTitle}</h2>
            <ScrollArea className={styles.list}>
              <PracticeHistoryList records={records} onOpen={onOpen} />
            </ScrollArea>
            <div className={styles.footer}>
              <Button variant="frost" size="large" onClick={onClose}>
                {copy.paperClose}
              </Button>
            </div>
          </div>
        </GlassPopover>
      </div>
    </div>
  );
}
