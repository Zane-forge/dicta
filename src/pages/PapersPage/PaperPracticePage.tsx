import { useNavigate, useParams } from "react-router-dom";
import { useOptionalAuthSync } from "../../components/AuthSyncProvider";
import { Button } from "../../components/Button";
import { FullScreenLayout } from "../../components/FullScreenLayout";
import { copy } from "../../copy";
import { PaperPracticeSession } from "../../features/papers/PaperPracticeSession";
import { usePaperDetail } from "../../features/papers/usePaperDetail";
import styles from "./PaperStatus.module.css";

export function PaperPracticePage() {
  const { groupId } = useParams();
  const navigate = useNavigate();
  const scopeKey = useOptionalAuthSync()?.scopeKey ?? "guest";
  const { state, retry } = usePaperDetail(groupId);

  return (
    <FullScreenLayout fill>
      {state.status === "ready" ? (
        <PaperPracticeSession key={`${scopeKey}:${state.detail.id}`} detail={state.detail} />
      ) : (
        <div className={styles.status}>
          {state.status === "error" ? (
            <>
              <p className={styles.message}>{copy.paperDetailLoadFailed}</p>
              <div className={styles.buttons}>
                <Button variant="local" onClick={retry}>
                  {copy.retry}
                </Button>
                <Button variant="nav" onClick={() => navigate("/papers")}>
                  {copy.paperBackToCatalog}
                </Button>
              </div>
            </>
          ) : (
            <p className={styles.message}>{copy.paperLoading}</p>
          )}
        </div>
      )}
    </FullScreenLayout>
  );
}
