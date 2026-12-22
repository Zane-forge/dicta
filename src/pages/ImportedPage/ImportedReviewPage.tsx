import { useCallback, useEffect, useMemo, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { useOptionalAuthSync } from "../../components/AuthSyncProvider";
import { Button } from "../../components/Button";
import { FullScreenLayout } from "../../components/FullScreenLayout";
import { copy } from "../../copy";
import { PaperReviewSession } from "../../features/papers/PaperReviewSession";
import {
  fetchImportedMaterialDetail,
  importedDetailToPaperGroup,
  importedGroupId,
  importExamLabel,
  type ImportedMaterialDetail,
} from "../../lib/imports/api";
import { findPaperAttempt, readPaperActivityStore } from "../../lib/papers/storage";
import { getLearningStorage } from "../../lib/sync/scopedStorage";
import styles from "../PapersPage/PaperStatus.module.css";

type LoadState =
  | { status: "loading" }
  | { status: "error" }
  | { status: "ready"; material: ImportedMaterialDetail };

export function ImportedReviewPage() {
  const { materialId, attemptId } = useParams();
  const navigate = useNavigate();
  const auth = useOptionalAuthSync();
  const scopeKey = auth?.scopeKey ?? "guest";
  const expectedUserId = auth?.user?.id;
  const dataVersion = auth?.dataVersion ?? 0;
  const [state, setState] = useState<LoadState>({ status: "loading" });
  const [retryCount, setRetryCount] = useState(0);

  const retry = useCallback(() => setRetryCount((n) => n + 1), []);

  useEffect(() => {
    if (!materialId) {
      setState({ status: "error" });
      return;
    }
    const controller = new AbortController();
    setState({ status: "loading" });
    void fetchImportedMaterialDetail(materialId, expectedUserId, controller.signal)
      .then((material) => setState({ status: "ready", material }))
      .catch((err) => {
        if (err instanceof DOMException && err.name === "AbortError") return;
        setState({ status: "error" });
      });
    return () => controller.abort();
  }, [materialId, expectedUserId, retryCount]);

  const groupId = materialId ? importedGroupId(materialId) : "";
  const attempt = useMemo(() => {
    void scopeKey;
    void dataVersion;
    if (!groupId) return null;
    const store = readPaperActivityStore(getLearningStorage());
    return findPaperAttempt(store, groupId, attemptId);
  }, [attemptId, dataVersion, groupId, scopeKey]);

  const detail = useMemo(
    () => (state.status === "ready" ? importedDetailToPaperGroup(state.material) : null),
    [state],
  );

  const heading =
    state.status === "ready"
      ? `${copy.importPracticeHeading} · ${importExamLabel(state.material.exam)}`
      : copy.importPracticeHeading;

  const practicePath = materialId ? `/imported/${materialId}` : "/";

  return (
    <FullScreenLayout fill>
      {state.status === "ready" && detail && attempt ? (
        <PaperReviewSession
          key={`${scopeKey}:${attempt.id}`}
          detail={detail}
          attempt={attempt}
          headingOverride={heading}
          backPath="/"
          backLabel={copy.backHome}
          redoPath={practicePath}
          showNextGroup={false}
        />
      ) : (
        <div className={styles.status}>
          {state.status === "error" ? (
            <>
              <p className={styles.message}>{copy.importMaterialLoadFailed}</p>
              <div className={styles.buttons}>
                <Button variant="local" onClick={retry}>
                  {copy.retry}
                </Button>
                <Button variant="nav" onClick={() => navigate("/")}>
                  {copy.backHome}
                </Button>
              </div>
            </>
          ) : state.status === "ready" && !attempt ? (
            <>
              <p className={styles.message}>{copy.importReviewMissing}</p>
              <div className={styles.buttons}>
                <Button variant="action" onClick={() => navigate(practicePath)}>
                  {copy.paperStartThisGroup}
                </Button>
                <Button variant="nav" onClick={() => navigate("/")}>
                  {copy.backHome}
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
