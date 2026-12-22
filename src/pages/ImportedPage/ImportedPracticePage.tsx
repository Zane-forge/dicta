import { useCallback, useEffect, useMemo, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { useOptionalAuthSync } from "../../components/AuthSyncProvider";
import { Button } from "../../components/Button";
import { FullScreenLayout } from "../../components/FullScreenLayout";
import { copy } from "../../copy";
import { PaperPracticeSession } from "../../features/papers/PaperPracticeSession";
import {
  fetchImportedMaterialDetail,
  importedDetailToPaperGroup,
  importExamLabel,
  type ImportedMaterialDetail,
} from "../../lib/imports/api";
import styles from "../PapersPage/PaperStatus.module.css";

type LoadState =
  | { status: "loading" }
  | { status: "error" }
  | { status: "ready"; material: ImportedMaterialDetail };

export function ImportedPracticePage() {
  const { materialId } = useParams();
  const navigate = useNavigate();
  const auth = useOptionalAuthSync();
  const scopeKey = auth?.scopeKey ?? "guest";
  const expectedUserId = auth?.user?.id;
  const [state, setState] = useState<LoadState>({ status: "loading" });
  const [attemptNo, setAttemptNo] = useState(0);

  const retry = useCallback(() => {
    setAttemptNo((n) => n + 1);
  }, []);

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
  }, [materialId, expectedUserId, attemptNo]);

  const detail = useMemo(
    () => (state.status === "ready" ? importedDetailToPaperGroup(state.material) : null),
    [state],
  );

  const heading =
    state.status === "ready"
      ? `${copy.importPracticeHeading} · ${importExamLabel(state.material.exam)}`
      : copy.importPracticeHeading;

  return (
    <FullScreenLayout fill>
      {state.status === "ready" && detail && materialId ? (
        <PaperPracticeSession
          key={`${scopeKey}:${detail.id}`}
          detail={detail}
          headingOverride={heading}
          backPath="/"
          reviewPathForAttempt={(attemptId) => `/imported/${materialId}/review/${attemptId}`}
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
          ) : (
            <p className={styles.message}>{copy.paperLoading}</p>
          )}
        </div>
      )}
    </FullScreenLayout>
  );
}
