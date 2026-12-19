import { CalendarDate } from "../../components/CalendarDate";
import { copy, fillTemplate } from "../../copy";
import { motionMs } from "../../lib/motion";
import { useCallback, useEffect, useRef, useState } from "react";
import { useAuthSync } from "../../components/AuthSyncProvider";
import { Button } from "../../components/Button";
import { GlassPopover } from "../../components/GlassPopover";
import { requestDailyCheckIn } from "../../lib/auth/api";
import { ApiError } from "../../lib/auth/types";
import type { NextMilestoneInfo, PointAwardItem } from "../../lib/points/rules";
import { PointsBadge } from "../points/PointsBadge";
import styles from "./DailyRadio.module.css";

type Phase = "loading" | "ready" | "tuning" | "success" | "checked" | "error";
const SUCCESS_NOTICE_MS = 2200;
const statusText: Record<Exclude<Phase, "checked" | "error">, string> = {
  loading: "读取中", ready: "今日待打卡", tuning: "正在调频",
  success: "打卡成功",
};

function formatAwardDetails(awards: readonly PointAwardItem[]): string {
  return awards.map((item) => fillTemplate(copy.pointsAwardItem, { label: item.label, points: item.points })).join("、");
}

export function DailyRadio() {
  const { user } = useAuthSync();
  return <RadioPanel key={user?.id ?? "guest"} userId={user?.id} fallbackPoints={user?.pointsBalance ?? 0} />;
}

function RadioPanel({ userId, fallbackPoints }: { userId?: string; fallbackPoints: number }) {
  const { openAuthModal, openPointsModal, syncPointsBalance, showNotice, reconcileWithServerSession } = useAuthSync();
  const [phase, setPhase] = useState<Phase>(userId ? "loading" : "ready");
  const [errorText, setErrorText] = useState("");
  const [totalDays, setTotalDays] = useState(0);
  const [currentStreak, setCurrentStreak] = useState(0);
  const [nextMilestone, setNextMilestone] = useState<NextMilestoneInfo | null>(null);
  const [lastAwarded, setLastAwarded] = useState(0);
  const [day, setDay] = useState("");
  const [refreshAt, setRefreshAt] = useState(0);
  const pending = useRef<AbortController | null>(null);
  const writing = useRef(false);
  const retryMethod = useRef<"GET" | "POST">("GET");

  const update = useCallback(async (method: "GET" | "POST") => {
    if (!userId || writing.current) return;
    pending.current?.abort();
    const request = new AbortController();
    pending.current = request;
    writing.current = method === "POST";
    retryMethod.current = method;
    if (writing.current) setPhase("tuning");
    try {
      const delay = writing.current && !window.matchMedia("(prefers-reduced-motion: reduce)").matches ? motionMs("--radio-travel") : 0;
      const [result] = await Promise.all([
        requestDailyCheckIn(method, userId, AbortSignal.any([request.signal, AbortSignal.timeout(10000)])),
        new Promise<void>(resolve => window.setTimeout(resolve, delay)),
      ]);
      if (request.signal.aborted) return;
      setDay(result.day);
      setTotalDays(result.totalDays);
      setCurrentStreak(result.currentStreak);
      setNextMilestone(result.nextMilestone);
      syncPointsBalance(result.pointsBalance);
      setRefreshAt(Date.now() + result.refreshAfterMs);
      if (result.created && result.awardedPoints > 0) {
        setLastAwarded(result.awardedPoints);
        if (result.awards.some((item) => item.reason === "streak_milestone")) {
          showNotice(
            "success",
            fillTemplate(copy.pointsAwardedToast, {
              points: result.awardedPoints,
              detail: formatAwardDetails(result.awards),
            }),
          );
        }
      }
      setPhase(result.created ? "success" : result.checked ? "checked" : "ready");
    } catch (error) {
      if (request.signal.aborted) return;
      const message = error instanceof ApiError && error.status > 0
        ? error.message
        : "连接失败，请重试";
      setErrorText(message);
      setPhase("error");
      if (error instanceof ApiError && (error.status === 401 || error.code === "ACCOUNT_MISMATCH")) {
        void reconcileWithServerSession();
      }
    } finally {
      if (pending.current === request) {
        pending.current = null;
        writing.current = false;
      }
    }
  }, [userId, reconcileWithServerSession, showNotice, syncPointsBalance]);

  useEffect(() => {
    void update("GET");
    const refresh = () => { if (!document.hidden) void update("GET"); };
    document.addEventListener("visibilitychange", refresh);
    window.addEventListener("online", refresh);
    return () => {
      pending.current?.abort();
      document.removeEventListener("visibilitychange", refresh);
      window.removeEventListener("online", refresh);
    };
  }, [update]);

  useEffect(() => {
    if (!refreshAt) return;
    const timer = window.setTimeout(() => {
      if (!writing.current) setPhase("loading");
      void update("GET");
    }, Math.max(0, refreshAt - Date.now()));
    return () => window.clearTimeout(timer);
  }, [refreshAt, update]);

  useEffect(() => {
    if (phase !== "success") return;
    const timer = window.setTimeout(() => setPhase("checked"), SUCCESS_NOTICE_MS);
    return () => window.clearTimeout(timer);
  }, [phase]);

  const checked = phase === "checked" || phase === "success";
  const buttonText = !userId ? "登录打卡" : checked ? "✓ 已打卡" : phase === "error" ? copy.retry : "今日打卡";
  const streakSummary = fillTemplate(copy.pointsStreakSummary, { streak: currentStreak });
  const nextHint = nextMilestone
    ? fillTemplate(copy.pointsNextMilestoneHint, {
        days: nextMilestone.daysRemaining,
        points: nextMilestone.bonusPoints,
      })
    : "";

  function press() {
    if (!userId) return openAuthModal();
    void update(phase === "error" ? retryMethod.current : "POST");
  }

  return (
    <GlassPopover padding="md" role="region" aria-label={copy.dailyCheckIn}>
      <div className={styles.radio} data-phase={phase} data-checked={checked}>
        <div className={styles.row}>
          <h2 className={styles.title}>{copy.dailyCheckIn}</h2>
          <CalendarDate className={styles.date} day={day} separator=" / " />
        </div>
        <div className={styles.dial} aria-hidden="true">
          <div className={styles.dialTop}><b>Dicta FM</b><span>MHz</span></div>
          <div className={styles.scale}>
            {[88, 92, 96, 100, 104, 108].map(frequency => <span key={frequency}>{frequency}</span>)}
          </div>
          <i className={styles.needle} />
        </div>
        {userId ? (
          <div className={styles.pointsBar}>
            <span className={styles.streakMeta} title={day && nextHint ? `${streakSummary} · ${nextHint}` : streakSummary}>
              {day ? (nextHint ? `${streakSummary} · ${nextHint}` : streakSummary) : ""}
            </span>
            <PointsBadge points={fallbackPoints} onClick={openPointsModal} />
          </div>
        ) : null}
        <div className={styles.row}>
          <span className={styles.status} role="status">
            <i className={styles.lamp} />
            {phase === "success" && lastAwarded > 0 ? (
              <span className={styles.awardHighlight}>
                {fillTemplate(copy.pointsAwardedSummary, { points: lastAwarded })}
              </span>
            ) : phase === "checked" ? (
              <span className={styles.total}>累计打卡 <strong>{totalDays}</strong> 天</span>
            ) : phase === "error" ? errorText : statusText[phase]}
          </span>
          <Button variant={checked ? "secondary" : "primary"} size="compact" className={styles.key} onClick={press} disabled={checked || phase === "loading" || phase === "tuning"}>
            {phase === "tuning" ? "调频中…" : buttonText}
          </Button>
        </div>
      </div>
    </GlassPopover>
  );
}
