import { useLocation, useNavigate, useParams } from "react-router-dom";
import { useOptionalAuthSync } from "../../components/AuthSyncProvider";
import { Button } from "../../components/Button";
import { FullScreenLayout } from "../../components/FullScreenLayout";
import { DEFAULT_BOOK_ID } from "../../config";
import { copy } from "../../copy";
import { useSectionSource } from "../../features/practice/useSectionSource";
import { ReservedRouteGuard } from "../../features/settings/ReservedRouteGuard";
import { ShadowingSession } from "../../features/shadowing/ShadowingSession";
import { paperSetIdFromSection } from "../../lib/preferences";
import styles from "../PracticePage/PracticePage.module.css";

export function ShadowingPage() {
  const { bookId: routeBookId, sectionId } = useParams();
  const bookId = routeBookId ?? DEFAULT_BOOK_ID;
  const navigate = useNavigate();
  const location = useLocation();
  const backTarget = (location.state as { backTo?: string } | null)?.backTo ?? "/";
  const auth = useOptionalAuthSync();
  const scopeKey = auth?.scopeKey ?? "guest";
  const source = useSectionSource(bookId, sectionId, scopeKey);

  const paperSetId = sectionId ? paperSetIdFromSection(bookId, sectionId) : null;

  return (
    <FullScreenLayout fill>
      <ReservedRouteGuard
        paperSetId={paperSetId}
        bookTitle={source.status === "ready" ? source.bookTitle : undefined}
        fallbackPath={backTarget}
      >
        {source.status === "ready" ? (
          <ShadowingSession
            key={`${scopeKey}:${source.bookId}:${source.section.id}`}
            bookId={source.bookId}
            bookTitle={source.bookTitle}
            section={source.section}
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
