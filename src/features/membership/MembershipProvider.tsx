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
import { useAuthSync } from "../../components/AuthSyncProvider";
import { Modal } from "../../components/Modal";
import { membershipCopy } from "../../copy";
import { ApiError } from "../../lib/auth/types";
import {
  createUnconfiguredMembershipState,
  DEFAULT_RECOMMENDED_PLAN_ID,
  fetchMembershipState,
  getActiveDevScenario,
  getDevPointsBalance,
  isDevSimSupported,
  simRecordCetTrialPaperSet,
  simRecordShadowingUse,
  type MembershipPlanId,
  type MembershipState,
  type PaywallReason,
  type RedeemTrialResult,
} from "../../lib/membership";
import { PracticePaywallModal } from "./PracticePaywallModal";
import { RedeemTrialModal } from "./RedeemTrialModal";

export type PendingPostLoginAction =
  | { kind: "redeem" }
  | { kind: "checkout"; planId: MembershipPlanId; orderKind: "standard" | "week_upgrade" }
  | {
      kind: "paywall";
      reason: PaywallReason;
      used: number;
      planId: MembershipPlanId;
      onUnlocked?: () => void;
    };

interface ActivePaywallState {
  reason: PaywallReason;
  used: number;
  planId: MembershipPlanId;
  onUnlocked?: () => void;
}

interface MemberExhaustedState {
  used: number;
  limit: number;
  resetAt: string | null;
}

interface MembershipContextValue {
  state: MembershipState;
  loading: boolean;
  loadError: string | null;
  effectivePointsBalance: number;
  pendingCheckoutRestore: { planId: MembershipPlanId; orderKind: "standard" | "week_upgrade" } | null;
  clearPendingCheckoutRestore: () => void;
  refreshMembership: () => Promise<MembershipState | null>;
  openRedeemModal: () => void;
  openPaywall: (options: {
    reason: PaywallReason;
    used: number;
    planId?: MembershipPlanId;
    onUnlocked?: () => void;
  }) => void;
  openMemberQuotaExhausted: (options: { used: number; limit: number; resetAt: string | null }) => void;
  requestLoginForCheckout: (planId: MembershipPlanId, orderKind?: "standard" | "week_upgrade") => void;
  recordShadowingConsume: () => void;
  recordCetTrialPaperSet: (paperSetKey: string) => void;
}

const MembershipContext = createContext<MembershipContextValue | null>(null);

function formatResetDate(iso: string | null): string {
  if (!iso) return "下个周期自动恢复";
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return "下个周期自动恢复";
  const d = new Date(ms);
  return `${d.getFullYear()} 年 ${d.getMonth() + 1} 月 ${d.getDate()} 日恢复`;
}

export function MembershipProvider({ children }: { children: ReactNode }) {
  const { user, openAuthModal, syncPointsBalance, showNotice } = useAuthSync();
  const userId = user?.id ?? null;

  const [state, setState] = useState<MembershipState>(() => createUnconfiguredMembershipState());
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [simPointsBalance, setSimPointsBalance] = useState<number | null>(null);

  const [redeemOpen, setRedeemOpen] = useState(false);
  const [paywall, setPaywall] = useState<ActivePaywallState | null>(null);
  const [memberExhausted, setMemberExhausted] = useState<MemberExhaustedState | null>(null);
  const [pendingCheckoutRestore, setPendingCheckoutRestore] = useState<{
    planId: MembershipPlanId;
    orderKind: "standard" | "week_upgrade";
  } | null>(null);

  const pendingActionRef = useRef<PendingPostLoginAction | null>(null);
  const prevUserIdRef = useRef<string | null>(userId);
  const lastFocusedBeforeModalRef = useRef<HTMLElement | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const restoreFocus = useCallback(() => {
    const target = lastFocusedBeforeModalRef.current;
    lastFocusedBeforeModalRef.current = null;
    if (target && document.contains(target)) {
      window.requestAnimationFrame(() => target.focus({ preventScroll: true }));
    }
  }, []);

  const refreshMembership = useCallback(async (): Promise<MembershipState | null> => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setLoading(true);
    setLoadError(null);
    try {
      const next = await fetchMembershipState({
        expectedUserId: userId ?? undefined,
        signal: controller.signal,
      });
      if (controller.signal.aborted) return null;
      setState(next);
      if (next.isSimulated) {
        const override = getDevPointsBalance();
        setSimPointsBalance(override);
      } else {
        setSimPointsBalance(null);
      }
      return next;
    } catch (err) {
      if (controller.signal.aborted) return null;
      const msg = err instanceof ApiError ? err.message : membershipCopy.loadErrorNotice;
      setLoadError(msg);
      const fallback = createUnconfiguredMembershipState();
      if (isDevSimSupported() && getActiveDevScenario() !== "off") {
        fallback.isSimulated = true;
      }
      setState(fallback);
      return null;
    } finally {
      if (!controller.signal.aborted) {
        setLoading(false);
      }
    }
  }, [userId]);

  useEffect(() => {
    const prevUserId = prevUserIdRef.current;
    prevUserIdRef.current = userId;

    // 账号切换或退出登录时，重置弹窗和未完成的跨账号意图
    if (prevUserId !== null && prevUserId !== userId) {
      pendingActionRef.current = null;
      setRedeemOpen(false);
      setPaywall(null);
      setMemberExhausted(null);
      setPendingCheckoutRestore(null);
    }

    let alive = true;
    void refreshMembership().then((next) => {
      if (!alive || !userId || prevUserId !== null) return;
      const pending = pendingActionRef.current;
      if (!pending) return;
      pendingActionRef.current = null;

      // 登录后重新读取权益后恢复原操作，绝不自动扣款
      if (pending.kind === "redeem") {
        if (next && next.status !== "active") {
          setRedeemOpen(true);
        }
      } else if (pending.kind === "checkout") {
        setPendingCheckoutRestore({ planId: pending.planId, orderKind: pending.orderKind });
      } else if (pending.kind === "paywall") {
        if (next && next.status === "active") {
          pending.onUnlocked?.();
        } else if (next) {
          setPaywall({
            reason: pending.reason,
            used: pending.used,
            planId: pending.planId,
            onUnlocked: pending.onUnlocked,
          });
        }
      }
    });

    return () => {
      alive = false;
      abortRef.current?.abort();
    };
  }, [refreshMembership, userId]);

  const effectivePointsBalance =
    state.isSimulated && simPointsBalance !== null ? simPointsBalance : (user?.pointsBalance ?? 0);

  const openRedeemModal = useCallback(() => {
    if (document.activeElement instanceof HTMLElement) {
      lastFocusedBeforeModalRef.current = document.activeElement;
    }
    if (!userId && !state.isSimulated) {
      pendingActionRef.current = { kind: "redeem" };
      showNotice("success", membershipCopy.loginToContinueNotice);
      openAuthModal();
      return;
    }
    setRedeemOpen(true);
  }, [openAuthModal, showNotice, state.isSimulated, userId]);

  const openPaywall = useCallback(
    (options: {
      reason: PaywallReason;
      used: number;
      planId?: MembershipPlanId;
      onUnlocked?: () => void;
    }) => {
      if (paywall) return; // 防止重复弹层
      if (document.activeElement instanceof HTMLElement) {
        lastFocusedBeforeModalRef.current = document.activeElement;
      }
      setPaywall({
        reason: options.reason,
        used: options.used,
        planId: options.planId ?? DEFAULT_RECOMMENDED_PLAN_ID,
        onUnlocked: options.onUnlocked,
      });
    },
    [paywall],
  );

  const openMemberQuotaExhausted = useCallback(
    (options: { used: number; limit: number; resetAt: string | null }) => {
      if (document.activeElement instanceof HTMLElement) {
        lastFocusedBeforeModalRef.current = document.activeElement;
      }
      setMemberExhausted(options);
    },
    [],
  );

  const requestLoginForCheckout = useCallback(
    (planId: MembershipPlanId, orderKind: "standard" | "week_upgrade" = "standard") => {
      pendingActionRef.current = { kind: "checkout", planId, orderKind };
      showNotice("success", membershipCopy.loginToContinueNotice);
      openAuthModal();
    },
    [openAuthModal, showNotice],
  );

  const handlePaywallRequireLogin = useCallback(
    (selectedPlanId: MembershipPlanId) => {
      if (!paywall) return;
      pendingActionRef.current = {
        kind: "paywall",
        reason: paywall.reason,
        used: paywall.used,
        planId: selectedPlanId,
        onUnlocked: paywall.onUnlocked,
      };
      setPaywall(null);
      showNotice("success", membershipCopy.loginToContinueNotice);
      openAuthModal();
    },
    [openAuthModal, paywall, showNotice],
  );

  const handleRedeemSuccess = useCallback(
    (result: RedeemTrialResult) => {
      setRedeemOpen(false);
      setState(result.membership);
      if (result.isSimulated) {
        setSimPointsBalance(result.pointsBalanceAfter);
      } else {
        syncPointsBalance(result.pointsBalanceAfter);
      }
      showNotice("success", membershipCopy.redeemSuccessToast);
      restoreFocus();
    },
    [restoreFocus, showNotice, syncPointsBalance],
  );

  const recordShadowingConsume = useCallback(() => {
    const next = simRecordShadowingUse();
    if (next) setState(next);
  }, []);

  const recordCetTrialPaperSet = useCallback((paperSetKey: string) => {
    const next = simRecordCetTrialPaperSet(paperSetKey);
    if (next) setState(next);
  }, []);

  const value = useMemo<MembershipContextValue>(
    () => ({
      state,
      loading,
      loadError,
      effectivePointsBalance,
      pendingCheckoutRestore,
      clearPendingCheckoutRestore: () => setPendingCheckoutRestore(null),
      refreshMembership,
      openRedeemModal,
      openPaywall,
      openMemberQuotaExhausted,
      requestLoginForCheckout,
      recordShadowingConsume,
      recordCetTrialPaperSet,
    }),
    [
      effectivePointsBalance,
      loadError,
      loading,
      openMemberQuotaExhausted,
      openPaywall,
      openRedeemModal,
      pendingCheckoutRestore,
      recordCetTrialPaperSet,
      recordShadowingConsume,
      refreshMembership,
      requestLoginForCheckout,
      state,
    ],
  );

  return (
    <MembershipContext.Provider value={value}>
      {children}

      {redeemOpen ? (
        <RedeemTrialModal
          state={state}
          pointsBalance={effectivePointsBalance}
          expectedUserId={userId ?? undefined}
          onSuccess={handleRedeemSuccess}
          onClose={() => {
            setRedeemOpen(false);
            restoreFocus();
          }}
        />
      ) : null}

      {paywall ? (
        <PracticePaywallModal
          reason={paywall.reason}
          used={paywall.used}
          initialPlanId={paywall.planId}
          state={state}
          expectedUserId={userId ?? undefined}
          isLoggedIn={Boolean(userId) || state.isSimulated}
          onRequireLogin={handlePaywallRequireLogin}
          onPaidRefresh={async () => {
            await refreshMembership();
          }}
          onUnlocked={paywall.onUnlocked}
          onClose={() => {
            setPaywall(null);
            restoreFocus();
          }}
        />
      ) : null}

      {memberExhausted ? (
        <Modal
          mode="alert"
          title={membershipCopy.memberQuotaExhaustedTitle}
          description={`本期跟读评分已用 ${memberExhausted.used} / ${memberExhausted.limit} 句，预计 ${formatResetDate(memberExhausted.resetAt)}。仍可继续精听与录音回放。`}
          dismissLabel={membershipCopy.memberQuotaExhaustedAction}
          onClose={() => {
            setMemberExhausted(null);
            restoreFocus();
          }}
        />
      ) : null}
    </MembershipContext.Provider>
  );
}

export function useMembership(): MembershipContextValue {
  const ctx = useContext(MembershipContext);
  if (!ctx) throw new Error("useMembership must be used inside MembershipProvider");
  return ctx;
}

export function useOptionalMembership(): MembershipContextValue | null {
  return useContext(MembershipContext);
}
