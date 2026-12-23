import { useCallback, useEffect, useRef, useState } from "react";
import { membershipCopy } from "../../copy";
import { ApiError } from "../../lib/auth/types";
import {
  createMembershipOrder,
  queryMembershipOrder,
  type MembershipOrder,
  type MembershipPlanId,
  type PaymentChannel,
} from "../../lib/membership";

export type PaymentPhase =
  | "idle"
  | "submitting"
  | "checking"
  | "unknown"
  | "cancelled"
  | "failed"
  | "expired"
  | "paid";

function makeKey(planId: MembershipPlanId, orderKind: "standard" | "week_upgrade") {
  return `ord_${orderKind}_${planId}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

export function useOrderPayment({
  planId,
  orderKind = "standard",
  channel,
  expectedUserId,
  onPaid,
}: {
  planId: MembershipPlanId;
  orderKind?: "standard" | "week_upgrade";
  channel: PaymentChannel;
  expectedUserId?: string;
  onPaid: (order: MembershipOrder) => Promise<void> | void;
}) {
  const [phase, setPhase] = useState<PaymentPhase>("idle");
  const [order, setOrder] = useState<MembershipOrder | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const busyRef = useRef(false);
  const idempotencyKeyRef = useRef<string>(makeKey(planId, orderKind));

  // 当卡种、订单类型或支付方式变更且当前不在已支付/未知待核对/提交中态时，重置错误提示与幂等键
  useEffect(() => {
    if (phase === "paid" || phase === "unknown" || phase === "submitting" || phase === "checking") return;
    idempotencyKeyRef.current = makeKey(planId, orderKind);
    setOrder(null);
    setFeedback(null);
    if (phase !== "idle") setPhase("idle");
  }, [planId, orderKind, channel]); // eslint-disable-line react-hooks/exhaustive-deps

  const handleOrderResult = useCallback(
    async (result: MembershipOrder) => {
      setOrder(result);
      switch (result.status) {
        case "paid":
          setPhase("paid");
          setFeedback(null);
          await onPaid(result);
          break;
        case "cancelled":
          setPhase("cancelled");
          setFeedback(result.failureMessage || membershipCopy.cancelPayNotice);
          idempotencyKeyRef.current = makeKey(planId, orderKind);
          break;
        case "expired":
          setPhase("expired");
          setFeedback(result.failureMessage || membershipCopy.timeoutPayNotice);
          idempotencyKeyRef.current = makeKey(planId, orderKind);
          break;
        case "failed":
          setPhase("failed");
          setFeedback(result.failureMessage || "支付未完成，请重试。");
          idempotencyKeyRef.current = makeKey(planId, orderKind);
          break;
        case "unknown":
        case "pending":
          setPhase("unknown");
          setFeedback(result.failureMessage || membershipCopy.unknownOrderNotice);
          break;
      }
    },
    [onPaid, orderKind, planId],
  );

  const submit = useCallback(async () => {
    if (busyRef.current) return;
    // 状态未知时禁止直接重复下单，先查原单
    if (phase === "unknown" && order) {
      busyRef.current = true;
      setPhase("checking");
      setFeedback(null);
      try {
        const queried = await queryMembershipOrder(order.orderId, {
          expectedUserId,
        });
        await handleOrderResult(queried);
      } catch (err) {
        setPhase("unknown");
        setFeedback(err instanceof ApiError ? err.message : membershipCopy.unknownOrderNotice);
      } finally {
        busyRef.current = false;
      }
      return;
    }

    busyRef.current = true;
    setPhase("submitting");
    setFeedback(null);
    try {
      const created = await createMembershipOrder({
        planId,
        channel,
        orderKind,
        idempotencyKey: idempotencyKeyRef.current,
        expectedUserId,
      });
      await handleOrderResult(created);
    } catch (err) {
      setPhase("failed");
      setFeedback(err instanceof ApiError ? err.message : "下单失败，请稍后重试。");
      // 仅在服务端明确拒绝（非网络超时/断网）时才更换幂等键，避免响应丢失时重试导致重复下单
      if (err instanceof ApiError && err.status >= 400 && err.status < 500) {
        idempotencyKeyRef.current = makeKey(planId, orderKind);
      }
    } finally {
      busyRef.current = false;
    }
  }, [channel, expectedUserId, handleOrderResult, order, orderKind, phase, planId]);

  const reset = useCallback(() => {
    if (busyRef.current) return;
    idempotencyKeyRef.current = makeKey(planId, orderKind);
    setOrder(null);
    setFeedback(null);
    setPhase("idle");
  }, [orderKind, planId]);

  return {
    phase,
    order,
    feedback,
    busy: phase === "submitting" || phase === "checking",
    submit,
    reset,
  };
}
