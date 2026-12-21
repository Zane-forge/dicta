import { useNavigate, useParams } from "react-router-dom";
import { useOptionalAuthSync } from "../../components/AuthSyncProvider";
import { Button } from "../../components/Button";
import { FullScreenLayout } from "../../components/FullScreenLayout";
import { copy } from "../../copy";
import { PaperPracticeSession } from "../../features/papers/PaperPracticeSession";
import { usePaperDetail } from "../../features/papers/usePaperDetail";
import { ReservedRouteGuard } from "../../features/settings/ReservedRouteGuard";
import { getPaperSetId, paperSetIdFromGroupId } from "../../lib/preferences";
import styles from "./PaperStatus.module.css";

export function PaperPracticePage() {
  const { groupId } = useParams();
  const navigate = useNavigate();
  const scopeKey = useOptionalAuthSync()?.scopeKey ?? "guest";
  const { state, retry } = usePaperDetail(groupId);

  const paperSetId =
    state.status === "ready"
      ? getPaperSetId(state.detail.bookId, state.detail.test)
      : groupId
        ? paperSetIdFromGroupId(groupId)
        : null;

  return (
    <FullScreenLayout fill>
      <ReservedRouteGuard paperSetId={paperSetId} fallbackPath="/papers">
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
      </ReservedRouteGuard>
    </FullScreenLayout>
  );
}
