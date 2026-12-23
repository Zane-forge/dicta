import { useLocation, useNavigate, useParams } from "react-router-dom";
import { useOptionalAuthSync } from "../../components/AuthSyncProvider";
import { Button } from "../../components/Button";
import { FullScreenLayout } from "../../components/FullScreenLayout";
import { DEFAULT_BOOK_ID } from "../../config";
import { copy } from "../../copy";
import { useSectionSource } from "../../features/practice/useSectionSource";
import { ResultScreen } from "../../features/result/ResultScreen";
import styles from "./ResultPage.module.css";

export function ResultPage() {
  const { bookId: routeBookId, sectionId } = useParams();
  const bookId = routeBookId ?? DEFAULT_BOOK_ID;
  const navigate = useNavigate();
  const location = useLocation();
  const backTarget = (location.state as { backTo?: string } | null)?.backTo ?? "/";
  const auth = useOptionalAuthSync();
  const syncKey = `${auth?.scopeKey ?? "guest"}:${auth?.dataVersion ?? 0}`;
  const source = useSectionSource(bookId, sectionId, syncKey);

  return (
    <FullScreenLayout fill>
      {source.status === "ready" ? (
        <ResultScreen
          bookId={source.bookId}
          bookTitle={source.bookTitle}
          section={source.section}
          store={source.store}
          notice={source.notice}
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
    </FullScreenLayout>
  );
}
