import { useCallback, useEffect, useMemo, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { useOptionalAuthSync } from "../../components/AuthSyncProvider";
import { Button } from "../../components/Button";
import { FullScreenLayout } from "../../components/FullScreenLayout";
import { copy } from "../../copy";
import { PaperPracticeSession } from "../../features/papers/PaperPracticeSession";
import {
  DAILY_TOPIC_ENGLISH_NAMES,
  dailyDetailToPaperGroup,
  fetchDailyMaterialDetail,
  type DailyMaterialDetail,
  type DailyTopicId,
} from "../../lib/daily/api";
import styles from "../PapersPage/PaperStatus.module.css";

type LoadState =
  | { status: "loading" }
  | { status: "error" }
  | { status: "ready"; material: DailyMaterialDetail };

export function DailyPracticePage() {
  const { day, exam, topic } = useParams();
  const navigate = useNavigate();
  const scopeKey = useOptionalAuthSync()?.scopeKey ?? "guest";
  const [state, setState] = useState<LoadState>({ status: "loading" });
  const [attemptNo, setAttemptNo] = useState(0);

  const retry = useCallback(() => {
    setAttemptNo((n) => n + 1);
  }, []);

  useEffect(() => {
    if (!day || !exam || !topic) {
      setState({ status: "error" });
      return;
    }
    const controller = new AbortController();
    setState({ status: "loading" });
    void fetchDailyMaterialDetail(day, exam, topic, controller.signal)
      .then((material) => {
        setState({ status: "ready", material });
      })
      .catch((err) => {
        if (err instanceof DOMException && err.name === "AbortError") return;
        setState({ status: "error" });
      });
    return () => controller.abort();
  }, [day, exam, topic, attemptNo]);

  const detail = useMemo(
    () => (state.status === "ready" ? dailyDetailToPaperGroup(state.material) : null),
    [state],
  );

  const heading =
    state.status === "ready"
      ? `${copy.dailyFeaturedTitle} · ${DAILY_TOPIC_ENGLISH_NAMES[state.material.topic as DailyTopicId] ?? state.material.topic}`
      : copy.dailyFeaturedTitle;

  return (
    <FullScreenLayout fill>
      {state.status === "ready" && detail && day && exam && topic ? (
        <PaperPracticeSession
          key={`${scopeKey}:${detail.id}`}
          detail={detail}
          headingOverride={heading}
          backPath="/"
          reviewPathForAttempt={(attemptId) => `/daily/${day}/${exam}/${topic}/review/${attemptId}`}
        />
      ) : (
        <div className={styles.status}>
          {state.status === "error" ? (
            <>
              <p className={styles.message}>{copy.paperDetailLoadFailed}</p>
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
