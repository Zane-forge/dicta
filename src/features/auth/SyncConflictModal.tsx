import { useAuthSync } from "../../components/AuthSyncProvider";
import { Button } from "../../components/Button";
import { DialogFrame } from "../../components/Modal";
import { ScrollArea } from "../../components/ScrollArea";
import { copy, fillTemplate } from "../../copy";
import styles from "./AuthDialog.module.css";

export function SyncConflictModal() {
  const { syncState, resolveConflict, closeDialog } = useAuthSync();
  const conflicts = syncState.conflicts;

  return (
    <DialogFrame
      title={copy.syncConflictTitle}
      description={copy.syncConflictDescription}
      size="legal"
      layout="standalone"
      plain
      footer={
        <div className={styles.slot}>
          <Button variant="frost" size="large" plain onClick={closeDialog}>
            {copy.closeLabel}
          </Button>
        </div>
      }
    >
      <ScrollArea className={styles.legalScroll} resetKey={String(conflicts.length)}>
        <div className={styles.legalBody}>
          {conflicts.map((item) => {
            const title =
              item.kind === "dictation_section"
                ? fillTemplate(copy.syncSectionDictation, { key: item.key })
                : fillTemplate(copy.syncSectionPaper, { key: item.key });
            return (
              <div key={item.id} className={styles.conflictCard}>
                <p className={styles.conflictTitle}>{title}</p>
                <div className={styles.conflictChoices}>
                  <div className={styles.conflictOption}>
                    <span>{`${copy.syncConflictLocalLabel}：${item.localSummary}`}</span>
                    <Button variant="local" size="compact" plain onClick={() => resolveConflict(item.id, "local")}>
                      {copy.syncConflictUseLocal}
                    </Button>
                  </div>
                  <div className={styles.conflictOption}>
                    <span>{`${copy.syncConflictRemoteLabel}：${item.remoteSummary}`}</span>
                    <Button variant="local" size="compact" plain onClick={() => resolveConflict(item.id, "remote")}>
                      {copy.syncConflictUseRemote}
                    </Button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </ScrollArea>
    </DialogFrame>
  );
}
