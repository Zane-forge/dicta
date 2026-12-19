import { useMemo } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { useOptionalAuthSync } from "../../components/AuthSyncProvider";
import { Button } from "../../components/Button";
import { FullScreenLayout } from "../../components/FullScreenLayout";
import { copy } from "../../copy";
import { PaperReviewSession } from "../../features/papers/PaperReviewSession";
import { usePaperDetail } from "../../features/papers/usePaperDetail";
import { findPaperAttempt, readPaperActivityStore } from "../../lib/papers/storage";
import { getLearningStorage } from "../../lib/sync/scopedStorage";
import styles from "./PaperStatus.module.css";

export function PaperReviewPage() {
  const { groupId, attemptId } = useParams();
  const navigate = useNavigate();
  const auth = useOptionalAuthSync();
  const scopeKey = auth?.scopeKey ?? "guest";
  const dataVersion = auth?.dataVersion ?? 0;
  const { state, retry } = usePaperDetail(groupId);

  const attempt = useMemo(() => {
    if (!groupId) return null;
    return findPaperAttempt(readPaperActivityStore(getLearningStorage()), groupId, attemptId);
  }, [groupId, attemptId, scopeKey, dataVersion]);

  return (
    <FullScreenLayout fill>
      {state.status === "ready" ? (
        attempt ? (
          <PaperReviewSession key={`${scopeKey}:${state.detail.id}:${attempt.id}`} detail={state.detail} attempt={attempt} />
        ) : (
          <div className={styles.status}>
            <p className={styles.message}>{copy.paperAttemptMissing}</p>
            <div className={styles.buttons}>
              <Button variant="local" onClick={() => navigate(`/papers/${state.detail.id}`)}>
                {copy.paperStartThisGroup}
              </Button>
              <Button variant="nav" onClick={() => navigate("/papers")}>
                {copy.paperBackToCatalog}
              </Button>
            </div>
          </div>
        )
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
