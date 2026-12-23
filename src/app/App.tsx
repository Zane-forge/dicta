import { lazy, Suspense } from "react";
import { HashRouter, Route, Routes } from "react-router-dom";
import { AuthSyncProvider, useAuthSync } from "../components/AuthSyncProvider";
import { ExamProvider } from "../components/ExamProvider";
import { FullScreenLayout } from "../components/FullScreenLayout";
import { GlassIntroToast } from "../components/GlassIntroToast";
import { VisualModeProvider } from "../components/VisualModeProvider";
import { AuthDialogs } from "../features/auth/AuthDialogs";
import { MembershipProvider } from "../features/membership/MembershipProvider";
import { LearningSettingsProvider } from "../features/settings/LearningSettingsProvider";
import { MembershipPage } from "../pages/MembershipPage/MembershipPage";
import { DialoguePracticePage } from "../pages/DialoguePracticePage/DialoguePracticePage";
import { AdminPage } from "../pages/AdminPage/AdminPage";
import { DailyPracticePage } from "../pages/DailyPage/DailyPracticePage";
import { DailyReviewPage } from "../pages/DailyPage/DailyReviewPage";
import { ImportedPracticePage } from "../pages/ImportedPage/ImportedPracticePage";
import { ImportedReviewPage } from "../pages/ImportedPage/ImportedReviewPage";
import { HomePage } from "../pages/HomePage/HomePage";
import { IntensivePage } from "../pages/IntensivePage/IntensivePage";
import { NotebookPage } from "../pages/NotebookPage/NotebookPage";
import { PaperPracticePage } from "../pages/PapersPage/PaperPracticePage";
import { PaperReviewPage } from "../pages/PapersPage/PaperReviewPage";
import { PapersPage } from "../pages/PapersPage/PapersPage";
import { PracticePage } from "../pages/PracticePage/PracticePage";
import { ResultPage } from "../pages/ResultPage/ResultPage";
import { ShadowingPage } from "../pages/ShadowingPage/ShadowingPage";
import { StatsPage } from "../pages/StatsPage/StatsPage";

const ReviewSample = lazy(() => import("../features/reviewSample/ReviewSample"));

function AppShell() {
  const { authReady, activeDialog } = useAuthSync();
  if (!authReady) {
    return <FullScreenLayout fill>{null}</FullScreenLayout>;
  }
  const hiddenByStandaloneAuth = activeDialog !== null;
  return (
    <>
      <div
        aria-hidden={hiddenByStandaloneAuth || undefined}
        style={
          hiddenByStandaloneAuth
            ? { height: "100%", visibility: "hidden", pointerEvents: "none" }
            : { height: "100%" }
        }
      >
        <HashRouter>
          <Routes>
            <Route path="/review-sample" element={<Suspense fallback={null}><ReviewSample /></Suspense>} />
            <Route path="/" element={<HomePage />} />
            <Route path="/intensive" element={<IntensivePage />} />
            <Route path="/papers" element={<PapersPage />} />
            <Route path="/papers/:groupId" element={<PaperPracticePage />} />
            <Route path="/papers/:groupId/review/:attemptId" element={<PaperReviewPage />} />
            <Route path="/papers/:groupId/review" element={<PaperReviewPage />} />
            <Route path="/daily/:day/:exam/:topic" element={<DailyPracticePage />} />
            <Route path="/daily/:day/:exam/:topic/review/:attemptId" element={<DailyReviewPage />} />
            <Route path="/daily/:day/:exam/:topic/review" element={<DailyReviewPage />} />
            <Route path="/imported/:materialId" element={<ImportedPracticePage />} />
            <Route path="/imported/:materialId/review/:attemptId" element={<ImportedReviewPage />} />
            <Route path="/imported/:materialId/review" element={<ImportedReviewPage />} />
            <Route path="/notebook" element={<NotebookPage />} />
            <Route path="/stats" element={<StatsPage />} />
            <Route path="/notebook/practice/:jobId/:partNo" element={<DialoguePracticePage />} />
            <Route path="/practice/:bookId/:sectionId" element={<PracticePage />} />
            <Route path="/practice/:sectionId" element={<PracticePage />} />
            <Route path="/shadowing/:bookId/:sectionId" element={<ShadowingPage />} />
            <Route path="/result/:bookId/:sectionId" element={<ResultPage />} />
            <Route path="/result/:sectionId" element={<ResultPage />} />
            <Route path="/membership" element={<MembershipPage />} />
            <Route path="/admin" element={<AdminPage />} />
          </Routes>
        </HashRouter>
      </div>
      <AuthDialogs />
      <GlassIntroToast />
    </>
  );
}

export function App() {
  return (
    <VisualModeProvider>
      <ExamProvider>
        <AuthSyncProvider>
          <MembershipProvider>
            <LearningSettingsProvider>
              <AppShell />
            </LearningSettingsProvider>
          </MembershipProvider>
        </AuthSyncProvider>
      </ExamProvider>
    </VisualModeProvider>
  );
}
