import { useEffect, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { useAuthSync } from "../../components/AuthSyncProvider";
import { FullScreenLayout } from "../../components/FullScreenLayout";
import { ScrollArea } from "../../components/ScrollArea";
import { useMembership } from "../../features/membership/MembershipProvider";
import { OrderCheckoutView } from "../../features/membership/OrderCheckoutView";
import { PlanCompareView } from "../../features/membership/PlanCompareView";
import { DEFAULT_RECOMMENDED_PLAN_ID, type MembershipPlanId } from "../../lib/membership";
import styles from "./MembershipPage.module.css";

type MembershipStep = "compare" | "checkout";

export function MembershipPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const { user } = useAuthSync();
  const {
    state,
    loadError,
    pendingCheckoutRestore,
    clearPendingCheckoutRestore,
    refreshMembership,
    requestLoginForCheckout,
  } = useMembership();

  const backTo = (location.state as { backTo?: string } | null)?.backTo || "/";
  const [planId, setPlanId] = useState<MembershipPlanId>(DEFAULT_RECOMMENDED_PLAN_ID);
  const [orderKind, setOrderKind] = useState<"standard" | "week_upgrade">("standard");
  const [step, setStep] = useState<MembershipStep>("compare");

  // 游客点击支付触发登录后，恢复原所选卡种与确认订单视图（不自动扣款）
  useEffect(() => {
    if (!pendingCheckoutRestore) return;
    setPlanId(pendingCheckoutRestore.planId);
    setOrderKind(pendingCheckoutRestore.orderKind);
    setStep("checkout");
    clearPendingCheckoutRestore();
  }, [clearPendingCheckoutRestore, pendingCheckoutRestore]);

  function handleExit() {
    navigate(backTo);
  }

  return (
    <FullScreenLayout fill>
      <ScrollArea className={styles.scroll} resetKey={step}>
        {step === "checkout" ? (
          <OrderCheckoutView
            planId={planId}
            orderKind={orderKind}
            state={state}
            expectedUserId={user?.id}
            isLoggedIn={Boolean(user) || state.isSimulated}
            onRequireLogin={() => requestLoginForCheckout(planId, orderKind)}
            onBack={() => setStep("compare")}
            onCompleted={handleExit}
            onPaidRefresh={async () => {
              await refreshMembership();
            }}
          />
        ) : (
          <PlanCompareView
            planId={planId}
            state={state}
            loadError={loadError}
            onSelectPlan={setPlanId}
            onStartCheckout={(selected) => {
              setPlanId(selected);
              setOrderKind("standard");
              setStep("checkout");
            }}
            onStartWeekUpgrade={() => {
              setPlanId("month");
              setOrderKind("week_upgrade");
              setStep("checkout");
            }}
            onRetryLoad={() => void refreshMembership()}
            onClose={handleExit}
          />
        )}
      </ScrollArea>
    </FullScreenLayout>
  );
}
