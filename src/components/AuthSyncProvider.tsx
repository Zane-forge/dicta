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
import { ACTIVE_ACCOUNT_HINT_KEY } from "../config";
import { copy, fillTemplate } from "../copy";
import type { LegalDocKind } from "../features/auth/legalCopy";
import { fetchMe, logoutAllSessions, logoutSession, updateAccountProfile, uploadAccountAvatar } from "../lib/auth/api";
import type { AuthSessionMeta, UserProfile } from "../lib/auth/types";
import {
  captureRawScopeEntries,
  computeSnapshotFingerprint,
  getImportedGuestHash,
  isAccountDirty,
  readScopeSnapshot,
  scopedStorageKey,
  setActiveScope,
  setImportedGuestHash,
  subscribeLearningChanges,
  type CapturedRawEntries,
} from "../lib/sync/scopedStorage";
import { SYNC_STORAGE_KEYS, summarizeLearningData, type GuestImportSummary, type LearningSnapshot } from "../lib/sync/snapshot";
import { LearningSyncEngine, type SyncStateSnapshot } from "../lib/sync/syncEngine";
import { Toaster, type ToastNotice } from "./Toaster";

export type AuthDialogState =
  | null
  | { kind: "auth" }
  | { kind: "legal"; doc: LegalDocKind; returnToAuth?: boolean }
  | { kind: "profile" }
  | { kind: "security" }
  | { kind: "points" }
  | {
      kind: "guestImport";
      summary: GuestImportSummary;
      fingerprint: string;
      snapshot: LearningSnapshot;
      capturedRaw: CapturedRawEntries;
    }
  | { kind: "conflicts" };

interface AuthSyncContextValue {
  authReady: boolean;
  user: UserProfile | null;
  sessionMeta: AuthSessionMeta | null;
  scopeKey: string;
  dataVersion: number;
  syncState: SyncStateSnapshot;
  activeDialog: AuthDialogState;
  reconcileWithServerSession: () => Promise<void>;
  openAuthModal: () => void;
  openLegalModal: (doc: LegalDocKind, returnToAuth?: boolean) => void;
  openProfileModal: () => void;
  openSecurityModal: () => void;
  openPointsModal: () => void;
  openConflictsModal: () => void;
  closeDialog: () => void;
  completeLogin: (user: UserProfile, isNewUser: boolean, registrationPointsGranted?: number) => Promise<void>;
  syncPointsBalance: (balance: number) => void;
  updateProfile: (patch: { nickname?: string; avatarId?: string }) => Promise<UserProfile>;
  uploadAvatar: (blob: Blob, options?: { silent?: boolean }) => Promise<UserProfile>;
  logout: () => Promise<void>;
  logoutOthers: () => Promise<number>;
  syncNow: () => Promise<boolean>;
  confirmGuestImport: () => Promise<void>;
  skipGuestImport: () => void;
  resolveConflict: (conflictId: string, choice: "local" | "remote") => void;
  showNotice: (tone: ToastNotice["tone"], message: string) => void;
}

const DEFAULT_SYNC_STATE: SyncStateSnapshot = {
  status: "idle",
  lastSyncedAt: null,
  lastError: null,
  conflicts: [],
};

const AuthSyncContext = createContext<AuthSyncContextValue | null>(null);

function broadcastAccountHint(scope: string) {
  try {
    if (typeof window !== "undefined" && window.localStorage) {
      window.localStorage.setItem(ACTIVE_ACCOUNT_HINT_KEY, scope);
    }
  } catch {
    // 忽略跨标签广播失败
  }
}

export function AuthSyncProvider({ children }: { children: ReactNode }) {
  const [authReady, setAuthReady] = useState(false);
  const [user, setUser] = useState<UserProfile | null>(null);
  const [sessionMeta, setSessionMeta] = useState<AuthSessionMeta | null>(null);
  const [dataVersion, setDataVersion] = useState(0);
  const [syncState, setSyncState] = useState<SyncStateSnapshot>(DEFAULT_SYNC_STATE);
  const [activeDialog, setActiveDialog] = useState<AuthDialogState>(null);
  const [notice, setNotice] = useState<ToastNotice | null>(null);
  const [guestImporting, setGuestImporting] = useState(false);

  const userRef = useRef<UserProfile | null>(user);
  userRef.current = user;
  const conflictNotifiedRef = useRef(0);
  const syncingSessionRef = useRef(false);

  const showNotice = useCallback((tone: ToastNotice["tone"], message: string) => {
    setNotice({ tone, message, token: Date.now() });
  }, []);

  const bumpDataVersion = useCallback(() => {
    setDataVersion((v) => v + 1);
  }, []);

  const checkPendingGuestImport = useCallback((userId: string) => {
    const capturedRaw = captureRawScopeEntries("guest");
    const guestSnap = readScopeSnapshot("guest");
    const summary = summarizeLearningData(guestSnap);
    if (!summary.hasData) return;
    const fingerprint = computeSnapshotFingerprint(guestSnap);
    if (getImportedGuestHash(userId) === fingerprint) return;
    setActiveDialog({ kind: "guestImport", summary, fingerprint, snapshot: guestSnap, capturedRaw });
  }, []);

  const reconcileWithServerSession = useCallback(async () => {
    if (syncingSessionRef.current) return;
    syncingSessionRef.current = true;
    try {
      const res = await fetchMe();
      const prevUserId = userRef.current?.id ?? null;
      if (res.authenticated && res.user) {
        const nextUser = res.user;
        if (prevUserId !== nextUser.id) {
          setActiveScope(nextUser.id);
          engineRef.current?.resetForScopeChange(nextUser.id);
          setUser(nextUser);
          setSessionMeta(res.session ?? null);
          setActiveDialog(null);
          bumpDataVersion();
          setNotice({ tone: "error", message: copy.authAccountSwitched, token: Date.now() });
          await engineRef.current?.syncNow();
        }
      } else if (prevUserId !== null) {
        setActiveScope("guest");
        engineRef.current?.resetForScopeChange(null);
        setUser(null);
        setSessionMeta(null);
        setActiveDialog(null);
        bumpDataVersion();
        setNotice({ tone: "error", message: copy.authSessionExpired, token: Date.now() });
      }
    } catch {
      // 网络不可用时不强制切换当前标签状态
    } finally {
      syncingSessionRef.current = false;
    }
  }, [bumpDataVersion]);

  const engineRef = useRef<LearningSyncEngine | null>(null);
  if (!engineRef.current) {
    engineRef.current = new LearningSyncEngine({
      onStateChange: (next) => {
        setSyncState(next);
        if (next.conflicts.length > conflictNotifiedRef.current) {
          conflictNotifiedRef.current = next.conflicts.length;
          setNotice({
            tone: "error",
            message: fillTemplate(copy.syncConflictToast, { count: next.conflicts.length }),
            token: Date.now(),
          });
        } else if (next.conflicts.length === 0) {
          conflictNotifiedRef.current = 0;
        }
      },
      onDataUpdated: () => {
        setDataVersion((v) => v + 1);
      },
      onSessionExpired: () => {
        setActiveScope("guest");
        engineRef.current?.resetForScopeChange(null);
        setUser(null);
        setSessionMeta(null);
        setDataVersion((v) => v + 1);
        broadcastAccountHint("guest");
        setNotice({ tone: "error", message: copy.authSessionExpired, token: Date.now() });
      },
      onAccountMismatch: () => {
        void reconcileWithServerSession();
      },
    });
  }

  useEffect(() => {
    let alive = true;
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 2500);

    fetchMe(controller.signal)
      .then((res) => {
        window.clearTimeout(timer);
        if (!alive) return;
        if (res.authenticated && res.user) {
          const loggedInUser = res.user;
          setActiveScope(loggedInUser.id);
          engineRef.current?.resetForScopeChange(loggedInUser.id);
          setUser(loggedInUser);
          setSessionMeta(res.session ?? null);
          broadcastAccountHint(loggedInUser.id);
          setAuthReady(true);
          void engineRef.current?.syncNow().then(() => {
            if (alive && userRef.current?.id === loggedInUser.id) {
              checkPendingGuestImport(loggedInUser.id);
            }
          });
        } else {
          setActiveScope("guest");
          engineRef.current?.resetForScopeChange(null);
          setUser(null);
          setSessionMeta(null);
          broadcastAccountHint("guest");
          setAuthReady(true);
        }
      })
      .catch(() => {
        window.clearTimeout(timer);
        if (!alive) return;
        setActiveScope("guest");
        setUser(null);
        setSessionMeta(null);
        setAuthReady(true);
      });

    return () => {
      alive = false;
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [checkPendingGuestImport]);

  useEffect(() => {
    return subscribeLearningChanges(({ scope }) => {
      if (scope !== "guest" && userRef.current?.id === scope) {
        engineRef.current?.scheduleDebouncedSync();
      }
    });
  }, []);

  useEffect(() => {
    const handleStorage = (event: StorageEvent) => {
      if (event.key === ACTIVE_ACCOUNT_HINT_KEY) {
        const expectedScope = userRef.current?.id ?? "guest";
        if ((event.newValue ?? "guest") !== expectedScope) {
          void reconcileWithServerSession();
        }
        return;
      }
      if (!event.key) return;
      const scope = userRef.current?.id ?? "guest";
      const matchesLearningKey = SYNC_STORAGE_KEYS.some(
        (baseKey) => scopedStorageKey(scope, baseKey) === event.key,
      );
      if (matchesLearningKey) {
        bumpDataVersion();
      }
    };
    const handleOnline = () => {
      if (userRef.current) {
        void engineRef.current?.syncNow();
      }
    };
    const handleHidden = () => {
      if (document.visibilityState === "hidden" && userRef.current && isAccountDirty(userRef.current.id)) {
        void engineRef.current?.syncNow();
      }
    };
    const handlePageHide = () => {
      if (userRef.current && isAccountDirty(userRef.current.id)) {
        void engineRef.current?.syncNow();
      }
    };
    window.addEventListener("storage", handleStorage);
    window.addEventListener("online", handleOnline);
    document.addEventListener("visibilitychange", handleHidden);
    window.addEventListener("pagehide", handlePageHide);
    return () => {
      window.removeEventListener("storage", handleStorage);
      window.removeEventListener("online", handleOnline);
      document.removeEventListener("visibilitychange", handleHidden);
      window.removeEventListener("pagehide", handlePageHide);
    };
  }, [bumpDataVersion, reconcileWithServerSession]);

  const completeLogin = useCallback(
    async (loggedInUser: UserProfile, isNewUser: boolean, registrationPointsGranted = 0) => {
      setActiveScope(loggedInUser.id);
      engineRef.current?.resetForScopeChange(loggedInUser.id);
      setUser(loggedInUser);
      setActiveDialog(null);
      broadcastAccountHint(loggedInUser.id);
      bumpDataVersion();
      const loginMessage = isNewUser
        ? registrationPointsGranted > 0
          ? fillTemplate(copy.authNewUserPointsNotice, { points: registrationPointsGranted })
          : copy.authNewUserNotice
        : copy.authLoginSuccess;
      showNotice("success", loginMessage);
      await engineRef.current?.syncNow();
      if (userRef.current?.id === loggedInUser.id) {
        checkPendingGuestImport(loggedInUser.id);
      }
    },
    [bumpDataVersion, checkPendingGuestImport, showNotice],
  );

  const syncPointsBalance = useCallback((balance: number) => {
    setUser((prev) => (prev && prev.pointsBalance !== balance ? { ...prev, pointsBalance: balance } : prev));
  }, []);

  const commitProfileMutation = useCallback(
    async (
      run: (expectedUserId?: string) => Promise<{ user: UserProfile }>,
      options?: { silent?: boolean },
    ) => {
      const currentUserId = userRef.current?.id;
      try {
        const res = await run(currentUserId);
        setUser(res.user);
        if (!options?.silent) showNotice("success", copy.profileSaved);
        return res.user;
      } catch (err) {
        if (err instanceof Error && "code" in err && (err as { code?: string }).code === "ACCOUNT_MISMATCH") {
          void reconcileWithServerSession();
        }
        throw err;
      }
    },
    [reconcileWithServerSession, showNotice],
  );

  const updateProfile = useCallback(
    (patch: { nickname?: string; avatarId?: string }) =>
      commitProfileMutation((expectedUserId) => updateAccountProfile(patch, expectedUserId)),
    [commitProfileMutation],
  );

  const uploadAvatar = useCallback(
    (blob: Blob, options?: { silent?: boolean }) =>
      commitProfileMutation((expectedUserId) => uploadAccountAvatar(blob, expectedUserId), options),
    [commitProfileMutation],
  );

  const logout = useCallback(async () => {
    const current = userRef.current;
    if (current && isAccountDirty(current.id) && typeof navigator !== "undefined" && navigator.onLine) {
      await engineRef.current?.syncNow().catch(() => false);
    }
    try {
      await logoutSession(current?.id);
    } catch (err) {
      if (err instanceof Error && "code" in err && (err as { code?: string }).code === "ACCOUNT_MISMATCH") {
        void reconcileWithServerSession();
        return;
      }
      showNotice("error", copy.authLogoutFailed);
      return;
    }
    setActiveScope("guest");
    engineRef.current?.resetForScopeChange(null);
    setUser(null);
    setSessionMeta(null);
    setActiveDialog(null);
    broadcastAccountHint("guest");
    bumpDataVersion();
    showNotice("success", copy.authLogoutSuccess);
  }, [bumpDataVersion, reconcileWithServerSession, showNotice]);

  const logoutOthers = useCallback(async () => {
    try {
      const res = await logoutAllSessions("others", userRef.current?.id);
      showNotice(
        "success",
        res.revokedCount > 0
          ? fillTemplate(copy.securityLogoutOthersDone, { count: res.revokedCount })
          : copy.securityLogoutOthersNone,
      );
      return res.revokedCount;
    } catch (err) {
      if (err instanceof Error && "code" in err && (err as { code?: string }).code === "ACCOUNT_MISMATCH") {
        void reconcileWithServerSession();
      }
      throw err;
    }
  }, [reconcileWithServerSession, showNotice]);

  const confirmGuestImport = useCallback(async () => {
    const currentUser = userRef.current;
    if (!currentUser || guestImporting || activeDialog?.kind !== "guestImport") return;
    const { fingerprint, snapshot, capturedRaw } = activeDialog;
    setGuestImporting(true);
    try {
      const result = await engineRef.current?.importGuestSnapshot(snapshot, capturedRaw);
      if (result?.ok) {
        if (result.clearedGuest) {
          setImportedGuestHash(currentUser.id, fingerprint);
          setActiveDialog(null);
          bumpDataVersion();
          showNotice("success", copy.guestImportSuccess);
        } else {
          setActiveDialog(null);
          bumpDataVersion();
          showNotice("success", copy.guestImportNewerLeft);
          checkPendingGuestImport(currentUser.id);
        }
      } else {
        showNotice("error", copy.guestImportFailed);
      }
    } finally {
      setGuestImporting(false);
    }
  }, [activeDialog, bumpDataVersion, checkPendingGuestImport, guestImporting, showNotice]);

  const skipGuestImport = useCallback(() => {
    const currentUser = userRef.current;
    if (currentUser && activeDialog?.kind === "guestImport") {
      setImportedGuestHash(currentUser.id, activeDialog.fingerprint);
    }
    setActiveDialog(null);
  }, [activeDialog]);

  const resolveConflict = useCallback(
    (conflictId: string, choice: "local" | "remote") => {
      engineRef.current?.resolveConflict(conflictId, choice);
      bumpDataVersion();
      showNotice("success", copy.syncConflictResolved);
    },
    [bumpDataVersion, showNotice],
  );

  const value = useMemo<AuthSyncContextValue>(
    () => ({
      authReady,
      user,
      sessionMeta,
      scopeKey: user?.id ?? "guest",
      dataVersion,
      syncState,
      activeDialog,
      reconcileWithServerSession,
      openAuthModal: () => setActiveDialog({ kind: "auth" }),
      openLegalModal: (doc, returnToAuth = false) => setActiveDialog({ kind: "legal", doc, returnToAuth }),
      openProfileModal: () => setActiveDialog({ kind: "profile" }),
      openSecurityModal: () => setActiveDialog({ kind: "security" }),
      openPointsModal: () => setActiveDialog({ kind: "points" }),
      openConflictsModal: () => setActiveDialog({ kind: "conflicts" }),
      closeDialog: () => {
        setActiveDialog((prev) => (prev?.kind === "legal" && prev.returnToAuth ? { kind: "auth" } : null));
      },
      completeLogin,
      syncPointsBalance,
      updateProfile,
      uploadAvatar,
      logout,
      logoutOthers,
      syncNow: () => engineRef.current?.syncNow() ?? Promise.resolve(false),
      confirmGuestImport,
      skipGuestImport,
      resolveConflict,
      showNotice,
    }),
    [
      activeDialog,
      authReady,
      completeLogin,
      confirmGuestImport,
      dataVersion,
      logout,
      logoutOthers,
      resolveConflict,
      reconcileWithServerSession,
      sessionMeta,
      showNotice,
      skipGuestImport,
      syncPointsBalance,
      syncState,
      updateProfile,
      uploadAvatar,
      user,
    ],
  );

  return (
    <AuthSyncContext.Provider value={value}>
      {children}
      <Toaster notice={notice} onClose={() => setNotice(null)} />
    </AuthSyncContext.Provider>
  );
}

export function useAuthSync(): AuthSyncContextValue {
  const ctx = useContext(AuthSyncContext);
  if (!ctx) {
    throw new Error("useAuthSync must be used inside AuthSyncProvider");
  }
  return ctx;
}

export function useOptionalAuthSync(): AuthSyncContextValue | null {
  return useContext(AuthSyncContext);
}
