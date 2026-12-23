import { useLocation, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { useOptionalAuthSync } from "../../components/AuthSyncProvider";
import { Button } from "../../components/Button";
import { FullScreenLayout } from "../../components/FullScreenLayout";
import { DEFAULT_BOOK_ID } from "../../config";
import { copy } from "../../copy";
import { PracticeSession } from "../../features/practice/PracticeSession";
import type { PracticeMode } from "../../features/practice/session";
import { useSectionSource } from "../../features/practice/useSectionSource";
import { ReservedRouteGuard } from "../../features/settings/ReservedRouteGuard";
import { epochOf, loadNotebook } from "../../lib/notebook";
import { paperSetIdFromSection } from "../../lib/preferences";
import { getLearningStorage } from "../../lib/sync/scopedStorage";
import styles from "./PracticePage.module.css";

export function PracticePage() {
  const { bookId: routeBookId, sectionId } = useParams();
  const bookId = routeBookId ?? DEFAULT_BOOK_ID;
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const location = useLocation();
  const backTarget = (location.state as { returnTo?: string; backTo?: string } | null)?.returnTo
    ?? (location.state as { backTo?: string } | null)?.backTo
    ?? "/";
  const requested = params.get("mode");
  const mode: PracticeMode = requested === "retry" || requested === "blind" ? requested : "normal";
  const sentenceParam = params.get("sentence");
  const parsedSentence = sentenceParam !== null && /^\d+$/.test(sentenceParam) ? Number(sentenceParam) : null;
  const auth = useOptionalAuthSync();
  const scopeKey = auth?.scopeKey ?? "guest";
  const sectionEpoch = sectionId
    ? epochOf(loadNotebook(getLearningStorage()), bookId, sectionId)
    : 0;
  const source = useSectionSource(bookId, sectionId, `${scopeKey}:${sectionEpoch}`);

  const paperSetId = sectionId ? paperSetIdFromSection(bookId, sectionId) : null;

  return (
    <FullScreenLayout fill>
      <ReservedRouteGuard
        paperSetId={paperSetId}
        bookTitle={source.status === "ready" ? source.bookTitle : undefined}
        fallbackPath={backTarget}
      >
        {source.status === "ready" ? (
          <PracticeSession
            key={`${scopeKey}:${sectionEpoch}:${source.bookId}:${source.section.id}:${mode}:${parsedSentence ?? "auto"}`}
            bookId={source.bookId}
            bookTitle={source.bookTitle}
            section={source.section}
            store={source.store}
            notice={source.notice}
            mode={mode}
            initialSentenceIndex={parsedSentence}
          />
        ) : (
          <div className={styles.status}>
            {source.status === "error" ? (
              <>
                <p className={styles.message}>{copy.contentLoadFailed}</p>
                <Button variant="nav" onClick={() => navigate(backTarget)}>
                  {copy.backHome}
                </Button>
              </>
            ) : null}
          </div>
        )}
      </ReservedRouteGuard>
    </FullScreenLayout>
  );
}
