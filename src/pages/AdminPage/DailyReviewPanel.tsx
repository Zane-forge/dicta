import { useCallback, useEffect, useMemo, useState } from "react";
import {
  approveAdminDailyEdition,
  fetchAdminDailyEditionDetail,
  fetchAdminDailyEditions,
  type AdminDailyAiReviewItem,
  type AdminDailyEditionDetail,
  type AdminDailyEditionSummary,
  type AdminDailyMaterialDetail,
} from "../../lib/admin/api";
import { ApiError } from "../../lib/auth/types";
import styles from "./DailyReviewPanel.module.css";

const EXAM_TABS: readonly { id: "cet4" | "cet6" | "ielts"; label: string }[] = [
  { id: "cet4", label: "四级 CET-4" },
  { id: "cet6", label: "六级 CET-6" },
  { id: "ielts", label: "雅思 IELTS" },
];

const EXAM_LABELS: Record<"cet4" | "cet6" | "ielts", string> = {
  cet4: "四级",
  cet6: "六级",
  ielts: "雅思",
};

const TOPIC_LABELS: Record<AdminDailyMaterialDetail["topic"], string> = {
  campus: "Campus & Life",
  tech: "Tech & Society",
  culture: "Culture & Humanities",
  nature: "Nature & Health",
};

const OPTION_KEYS = ["A", "B", "C", "D"] as const;

function formatDuration(sec: number): string {
  const whole = Math.max(0, Math.round(sec));
  const m = Math.floor(whole / 60);
  const s = whole % 60;
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

export function DailyReviewPanel({
  token,
  initialDay,
  refreshSignal,
  onUnauthorized,
}: {
  token: string;
  initialDay?: string;
  refreshSignal: number;
  onUnauthorized: (msg: string) => void;
}) {
  const [editions, setEditions] = useState<AdminDailyEditionSummary[]>([]);
  const [selectedDay, setSelectedDay] = useState<string>(initialDay ?? "");
  const [activeExam, setActiveExam] = useState<"cet4" | "cet6" | "ielts">("cet4");
  const [detail, setDetail] = useState<AdminDailyEditionDetail | null>(null);
  const [loading, setLoading] = useState(false);
  const [approving, setApproving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [expandedKey, setExpandedKey] = useState<string | null>(null);

  const loadEditions = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetchAdminDailyEditions(token, 14);
      setEditions(res.editions);
      setSelectedDay((prev) => {
        if (prev && res.editions.some((e) => e.day === prev)) return prev;
        if (initialDay && res.editions.some((e) => e.day === initialDay)) return initialDay;
        return res.editions[0]?.day ?? "";
      });
    } catch (err) {
      if (err instanceof ApiError && (err.status === 401 || err.status === 404)) {
        onUnauthorized(err.message);
        return;
      }
      setError(err instanceof Error ? err.message : "加载每日素材列表失败");
    } finally {
      setLoading(false);
    }
  }, [initialDay, onUnauthorized, token]);

  useEffect(() => {
    void loadEditions();
  }, [loadEditions, refreshSignal]);

  const loadDetail = useCallback(
    async (day: string) => {
      if (!day) {
        setDetail(null);
        return;
      }
      setLoading(true);
      setError(null);
      try {
        const res = await fetchAdminDailyEditionDetail(token, day);
        setDetail(res);
      } catch (err) {
        if (err instanceof ApiError && (err.status === 401 || err.status === 404)) {
          onUnauthorized(err.message);
          return;
        }
        setError(err instanceof Error ? err.message : "加载每日素材详情失败");
      } finally {
        setLoading(false);
      }
    },
    [onUnauthorized, token],
  );

  useEffect(() => {
    void loadDetail(selectedDay);
  }, [loadDetail, selectedDay, refreshSignal]);

  const handleApprove = async () => {
    if (!selectedDay || approving) return;
    setApproving(true);
    setError(null);
    setNotice(null);
    try {
      const res = await approveAdminDailyEdition(token, selectedDay);
      setNotice(
        res.alreadyApproved
          ? `${selectedDay} 此前已审批通过`
          : `已审批通过 ${selectedDay}（共 ${res.approvedCount} 篇），次日自动上线发布`,
      );
      await Promise.all([loadEditions(), loadDetail(selectedDay)]);
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        onUnauthorized(err.message);
        return;
      }
      setError(err instanceof Error ? err.message : "审批失败，请稍后重试");
    } finally {
      setApproving(false);
    }
  };

  const aiByKey = useMemo(() => {
    const map = new Map<string, AdminDailyAiReviewItem>();
    for (const item of detail?.aiReview?.items ?? []) {
      map.set(`${item.exam}-${item.topic}`, item);
    }
    return map;
  }, [detail]);

  const failedAiItems = useMemo(
    () => (detail?.aiReview?.items ?? []).filter((item) => item.verdict === "fail"),
    [detail],
  );

  const visibleItems = useMemo(
    () => (detail?.items ?? []).filter((item) => item.exam === activeExam),
    [activeExam, detail],
  );

  if (loading && editions.length === 0) {
    return <div className={styles.empty}>正在加载每日精选素材…</div>;
  }

  if (editions.length === 0) {
    return <div className={styles.empty}>暂无已生成的每日精选素材</div>;
  }

  return (
    <section className={styles.panel} aria-label="每日素材审核">
      <div className={styles.toolbar}>
        <div className={styles.dayPicker}>
          <label className={styles.label} htmlFor="daily-review-day">
            审核日期
          </label>
          <select
            id="daily-review-day"
            className={styles.select}
            value={selectedDay}
            onChange={(e) => {
              setSelectedDay(e.target.value);
              setNotice(null);
            }}
          >
            {editions.map((ed) => (
              <option key={ed.day} value={ed.day}>
                {ed.day}（{ed.completedSlots}/{ed.expectedSlots} 篇 ·{" "}
                {ed.approved
                  ? ed.approval?.approvedBy === "deepseek"
                    ? "AI 复核通过"
                    : "已人工通过"
                  : ed.aiReview?.overallVerdict === "fail"
                    ? `AI 拦截 ${ed.aiReview.failCount} 篇`
                    : "待审核"}
                ）
              </option>
            ))}
          </select>
        </div>

        <div className={styles.actions}>
          {detail?.approved ? (
            <span className={styles.badgeApproved}>
              ✅ 已通过（{detail.approval?.approvedBy === "deepseek" ? "DeepSeek 自动复核" : "人工审批"}）
            </span>
          ) : (
            <button
              type="button"
              className={styles.approveBtn}
              disabled={approving || !detail || detail.completedSlots < detail.expectedSlots}
              onClick={() => void handleApprove()}
            >
              {approving
                ? "审批中…"
                : detail && detail.completedSlots < detail.expectedSlots
                  ? `待补齐（${detail.completedSlots}/${detail.expectedSlots}）`
                  : `整批审批通过并发布（${detail?.completedSlots ?? 0} 篇）`}
            </button>
          )}
        </div>
      </div>

      {notice ? <p className={styles.noticeBanner}>{notice}</p> : null}
      {error ? (
        <p className={styles.errorBanner} role="alert">
          {error}
        </p>
      ) : null}

      {detail?.aiReview ? (
        <div
          className={`${styles.aiBanner} ${
            detail.aiReview.overallVerdict === "pass" ? styles.aiBannerPass : styles.aiBannerFail
          }`}
        >
          <div className={styles.aiBannerHead}>
            <strong>
              23:30 DeepSeek 复核结论：
              {detail.aiReview.overallVerdict === "pass" ? "通过" : `发现 ${failedAiItems.length} 篇未通过（已拦截）`}
            </strong>
            <span className={styles.aiBannerMeta}>
              模型：{detail.aiReview.model}
              {detail.aiReview.repairAttempted
                ? ` · 已自动补救 1 轮（${detail.aiReview.repairedSlots?.length ?? 0} 篇）`
                : ""}
            </span>
          </div>
          {detail.aiReview.summary ? <p className={styles.aiBannerSummary}>{detail.aiReview.summary}</p> : null}

          {failedAiItems.length > 0 ? (
            <ul className={styles.aiFailList}>
              {failedAiItems.map((fi) => {
                const key = `${fi.exam}-${fi.topic}`;
                const reasonText = [fi.note, ...fi.issues].filter(Boolean).join("；") || "未提供具体原因";
                return (
                  <li key={key} className={styles.aiFailRow}>
                    <button
                      type="button"
                      className={styles.aiFailJump}
                      onClick={() => {
                        setActiveExam(fi.exam);
                        setExpandedKey(key);
                      }}
                    >
                      [{EXAM_LABELS[fi.exam]} · {TOPIC_LABELS[fi.topic]}] {fi.title}
                    </button>
                    <span className={styles.aiFailReason}>：{reasonText}</span>
                  </li>
                );
              })}
            </ul>
          ) : null}
        </div>
      ) : null}

      <div className={styles.examTabs} role="tablist" aria-label="考种筛选">
        {EXAM_TABS.map((tab) => {
          const count = (detail?.items ?? []).filter((i) => i.exam === tab.id).length;
          const failCount = failedAiItems.filter((i) => i.exam === tab.id).length;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={activeExam === tab.id}
              className={`${styles.examTab} ${activeExam === tab.id ? styles.examTabActive : ""}`}
              onClick={() => setActiveExam(tab.id)}
            >
              {tab.label}（{count}
              {failCount > 0 ? ` · ${failCount} 未通过` : ""}）
            </button>
          );
        })}
      </div>

      <div className={styles.cards}>
        {visibleItems.map((item) => {
          const key = `${item.exam}-${item.topic}`;
          const expanded = expandedKey === key;
          const aiItem = aiByKey.get(key);
          return (
            <article key={key} className={styles.card}>
              <div className={styles.cardHead}>
                <div className={styles.cardTitleGroup}>
                  <span className={styles.topicTag}>{TOPIC_LABELS[item.topic]}</span>
                  <h3 className={styles.cardTitle}>{item.title}</h3>
                  <span className={styles.metaText}>
                    {formatDuration(item.durationSec)} · {item.questions.length} 道题
                    {item.difficulty ? ` · ${item.difficulty}` : ""}
                  </span>
                </div>
                <div className={styles.cardRight}>
                  {aiItem ? (
                    <span
                      className={
                        aiItem.verdict === "fail"
                          ? styles.aiTagFail
                          : aiItem.verdict === "warn"
                            ? styles.aiTagWarn
                            : styles.aiTagPass
                      }
                    >
                      AI: {aiItem.verdict === "fail" ? "未通过" : aiItem.verdict === "warn" ? "提示" : "通过"}
                    </span>
                  ) : null}
                  <button
                    type="button"
                    className={styles.expandBtn}
                    onClick={() => setExpandedKey(expanded ? null : key)}
                  >
                    {expanded ? "收起原文与题目" : "查看原文与题目"}
                  </button>
                </div>
              </div>

              {aiItem && (aiItem.verdict !== "pass" || aiItem.issues.length > 0 || aiItem.note) ? (
                <div
                  className={`${styles.aiReasonBox} ${
                    aiItem.verdict === "fail"
                      ? styles.aiReasonFail
                      : aiItem.verdict === "warn"
                        ? styles.aiReasonWarn
                        : styles.aiReasonPass
                  }`}
                >
                  <div className={styles.aiReasonTitle}>
                    {aiItem.verdict === "fail"
                      ? "不通过原因"
                      : aiItem.verdict === "warn"
                        ? "AI 提示"
                        : "AI 复核说明"}
                    {aiItem.note ? `：${aiItem.note}` : ""}
                  </div>
                  {aiItem.issues.length > 0 ? (
                    <ul className={styles.aiReasonIssues}>
                      {aiItem.issues.map((issue, idx) => (
                        <li key={idx}>{issue}</li>
                      ))}
                    </ul>
                  ) : null}
                </div>
              ) : null}

              <audio className={styles.audio} controls preload="none" src={item.audioUrl} />

              {expanded ? (
                <div className={styles.expanded}>
                  <div className={styles.block}>
                    <h4>题目与解析</h4>
                    <ol className={styles.questionList}>
                      {item.questions.map((q, idx) => (
                        <li key={idx} className={styles.questionItem}>
                          <p className={styles.stem}>
                            <strong>Q{idx + 1}.</strong> {q.stem}
                          </p>
                          <ul className={styles.optionList}>
                            {q.options.map((opt, optIdx) => {
                              const isAnswer = optIdx === q.answer;
                              return (
                                <li
                                  key={optIdx}
                                  className={isAnswer ? styles.optionCorrect : styles.optionItem}
                                >
                                  {OPTION_KEYS[optIdx] ?? String.fromCharCode(65 + optIdx)}. {opt}
                                  {isAnswer ? " ✓" : ""}
                                </li>
                              );
                            })}
                          </ul>
                          {q.explanation ? (
                            <p className={styles.explanation}>解析：{q.explanation}</p>
                          ) : null}
                        </li>
                      ))}
                    </ol>
                  </div>

                  <div className={styles.block}>
                    <h4>听力原文（共 {item.sentences.length} 句）</h4>
                    <p className={styles.transcript}>
                      {item.sentences.map((s) => s.text).join(" ")}
                    </p>
                  </div>
                </div>
              ) : null}
            </article>
          );
        })}
      </div>
    </section>
  );
}
