import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useOptionalAuthSync } from "../../components/AuthSyncProvider";
import { useExam } from "../../components/ExamProvider";
import { Modal } from "../../components/Modal";
import { Toaster, type ToastNotice } from "../../components/Toaster";
import { SHADOWING_STORAGE_KEY } from "../../config";
import { copy, fillTemplate } from "../../copy";
import { readPaperActivityStore } from "../../lib/papers/storage";
import {
  formatPaperSetLabel,
  getLearningPreferences,
  isPaperReserved,
  isPaperSetHeard,
  removePaperReservation,
  updateLearningPreferences,
  type LearningPreferences,
  type LearningPreferencesPatch,
  type LearningSettingsTab,
} from "../../lib/preferences";
import { parseShadowingStore } from "../../lib/shadowing";
import { loadProgress } from "../../lib/storage";
import { getLearningStorage } from "../../lib/sync/scopedStorage";
import { LearningSettingsModal } from "./LearningSettingsModal";

interface PendingGuard {
  paperSetId: string;
  label: string;
  heard: boolean;
  onProceed: () => void;
  onCancel?: () => void;
}

export interface LearningSettingsContextValue {
  preferences: LearningPreferences;
  openLearningSettings: (tab?: LearningSettingsTab) => void;
  closeLearningSettings: () => void;
  savePreferences: (
    patch: LearningPreferencesPatch,
    options?: { silent?: boolean },
  ) => boolean;
  releasePaperReservation: (paperSetId: string) => boolean;
  isSetReserved: (paperSetId: string | null | undefined) => boolean;
  guardPaperSet: (
    paperSetId: string | null | undefined,
    onProceed: () => void,
    options?: { bookTitle?: string; onCancel?: () => void },
  ) => void;
}

const LearningSettingsContext = createContext<LearningSettingsContextValue | null>(null);

function checkHeardNow(paperSetId: string): boolean {
  const storage = getLearningStorage();
  const progress = loadProgress(storage).store;
  const paperActivity = readPaperActivityStore(storage);
  let shadowing;
  try {
    const rawShadow = storage.getItem(SHADOWING_STORAGE_KEY);
    if (rawShadow) {
      shadowing = parseShadowingStore(JSON.parse(rawShadow) as unknown) ?? undefined;
    }
  } catch {
    shadowing = undefined;
  }
  return isPaperSetHeard(paperSetId, progress, paperActivity, { shadowing });
}

export function LearningSettingsProvider({ children }: { children: ReactNode }) {
  const { exam } = useExam();
  const auth = useOptionalAuthSync();
  const scopeKey = auth?.scopeKey ?? "guest";
  const dataVersion = auth?.dataVersion ?? 0;

  const [preferences, setPreferences] = useState<LearningPreferences>(() =>
    getLearningPreferences(getLearningStorage()),
  );
  const [modalTab, setModalTab] = useState<LearningSettingsTab | null>(null);
  const [pendingGuard, setPendingGuard] = useState<PendingGuard | null>(null);
  const [localToast, setLocalToast] = useState<ToastNotice | null>(null);
  const toastToken = useRef(0);

  useEffect(() => {
    void scopeKey;
    void dataVersion;
    setPreferences(getLearningPreferences(getLearningStorage()));
  }, [scopeKey, dataVersion]);

  const notify = useCallback(
    (tone: ToastNotice["tone"], message: string) => {
      if (auth) {
        auth.showNotice(tone, message);
        return;
      }
      toastToken.current += 1;
      setLocalToast({ tone, message, token: toastToken.current });
    },
    [auth],
  );

  const openLearningSettings = useCallback((tab: LearningSettingsTab = "preferences") => {
    setPreferences(getLearningPreferences(getLearningStorage()));
    setModalTab(tab);
  }, []);

  const closeLearningSettings = useCallback(() => {
    setModalTab(null);
  }, []);

  const savePreferences = useCallback(
    (patch: LearningPreferencesPatch, options?: { silent?: boolean }): boolean => {
      const result = updateLearningPreferences(patch, getLearningStorage());
      if (!result.ok) {
        notify("error", copy.settingsSaveFailedToast);
        return false;
      }
      setPreferences(result.preferences);
      if (!options?.silent) {
        notify("success", copy.settingsSavedToast);
      }
      return true;
    },
    [notify],
  );

  const releasePaperReservation = useCallback(
    (paperSetId: string): boolean => {
      const result = removePaperReservation(paperSetId, getLearningStorage());
      if (!result.ok) {
        notify("error", copy.settingsSaveFailedToast);
        return false;
      }
      setPreferences(result.preferences);
      return true;
    },
    [notify],
  );

  const isSetReserved = useCallback(
    (paperSetId: string | null | undefined) => isPaperReserved(paperSetId, preferences),
    [preferences],
  );

  const guardPaperSet = useCallback(
    (
      paperSetId: string | null | undefined,
      onProceed: () => void,
      options?: { bookTitle?: string; onCancel?: () => void },
    ) => {
      if (!paperSetId || !isPaperReserved(paperSetId, preferences)) {
        onProceed();
        return;
      }
      const label = formatPaperSetLabel(paperSetId, options?.bookTitle);
      const heard = checkHeardNow(paperSetId);
      setPendingGuard({
        paperSetId,
        label,
        heard,
        onProceed,
        onCancel: options?.onCancel,
      });
    },
    [preferences],
  );

  const value = useMemo<LearningSettingsContextValue>(
    () => ({
      preferences,
      openLearningSettings,
      closeLearningSettings,
      savePreferences,
      releasePaperReservation,
      isSetReserved,
      guardPaperSet,
    }),
    [
      preferences,
      openLearningSettings,
      closeLearningSettings,
      savePreferences,
      releasePaperReservation,
      isSetReserved,
      guardPaperSet,
    ],
  );

  return (
    <LearningSettingsContext.Provider value={value}>
      {children}
      {modalTab !== null ? (
        <LearningSettingsModal
          exam={exam}
          initialTab={modalTab}
          initialPreferences={preferences}
          onSave={(next) =>
            savePreferences({
              ieltsExamDate: next.ieltsExamDate,
              planningMode: next.planningMode,
              interestTopics: next.interestTopics,
              assistantFrequency: next.assistantFrequency,
              assistantCharacter: next.assistantCharacter,
              reservedPaperIds: next.reservedPaperIds,
            })
          }
          onClose={closeLearningSettings}
        />
      ) : null}
      {pendingGuard !== null ? (
        <Modal
          mode="confirm"
          primaryButton="cancel"
          title={copy.reserveGuardTitle}
          description={fillTemplate(
            pendingGuard.heard ? copy.reserveGuardHeardBody : copy.reserveGuardUnheardBody,
            { label: pendingGuard.label },
          )}
          cancelLabel={copy.reserveGuardKeep}
          confirmLabel={copy.reserveGuardReleaseAndStart}
          onClose={() => {
            const cancel = pendingGuard.onCancel;
            setPendingGuard(null);
            cancel?.();
          }}
          onConfirm={() => {
            const { paperSetId, onProceed } = pendingGuard;
            const ok = releasePaperReservation(paperSetId);
            if (!ok) return;
            setPendingGuard(null);
            onProceed();
          }}
        />
      ) : null}
      {!auth ? <Toaster notice={localToast} onClose={() => setLocalToast(null)} /> : null}
    </LearningSettingsContext.Provider>
  );
}

export function useLearningSettings(): LearningSettingsContextValue {
  const ctx = useContext(LearningSettingsContext);
  if (!ctx) {
    throw new Error("useLearningSettings must be used inside LearningSettingsProvider");
  }
  return ctx;
}

export function useOptionalLearningSettings(): LearningSettingsContextValue | null {
  return useContext(LearningSettingsContext);
}
