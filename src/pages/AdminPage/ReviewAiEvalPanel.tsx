import { useCallback, useEffect, useRef, useState } from "react";
import {
  fetchAdminReviewAiFeedback,
  type AdminReviewAiFeedbackActionFilter,
  type AdminReviewAiFeedbackItem,
  type AdminReviewAiFeedbackSourceFilter,
  type AdminReviewAiFeedbackSummary,
  type AdminReviewAiReplyKind,
} from "../../lib/admin/api";
import { ApiError } from "../../lib/auth/types";
import styles from "./AdminPage.module.css";

const ACTION_OPTIONS: readonly { value: AdminReviewAiFeedbackActionFilter; label: string }[] = [
  { value: "all", label: "全部操作" },
  { value: "like", label: "点赞" },
  { value: "dislike", label: "点踩" },
  { value: "copy", label: "复制" },
];

const SOURCE_OPTIONS: readonly { value: AdminReviewAiFeedbackSourceFilter; label: string }[] = [
  { value: "all", label: "全部来源" },
  { value: "ai", label: "大模型实时生成" },
  { value: "preset", label: "预制讲解 / 离线" },
];

const EMPTY_SUMMARY: AdminReviewAiFeedbackSummary = {
  likes: 0,
  dislikes: 0,
  copies: 0,
  totalVotes: 0,
  likeRate: null,
  aiCount: 0,
  presetCount: 0,
};

function formatTime(isoString: string): string {
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return isoString;
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function replyKindLabel(kind: AdminReviewAiReplyKind): string {
  if (kind === "remote_ai") return "大模型实时生成";
  if (kind === "guided_passage") return "预制 · 原文讲解";
  if (kind === "guided_question") return "预制 · 听题讲解";
  return "本篇离线查找";
}

function actionBadgeLabel(action: AdminReviewAiFeedbackItem["action"]): string {
  if (action === "like") return "👍 点赞";
  if (action === "dislike") return "👎 点踩";
  return "📋 复制";
}

export function ReviewAiEvalPanel({
  token,
  refreshSignal,
  onUnauthorized,
}: {
  token: string;
  refreshSignal: number;
  onUnauthorized: (msg: string) => void;
}) {
  const [actionFilter, setActionFilter] = useState<AdminReviewAiFeedbackActionFilter>("all");
  const [sourceFilter, setSourceFilter] = useState<AdminReviewAiFeedbackSourceFilter>("all");
  const [summary, setSummary] = useState<AdminReviewAiFeedbackSummary>(EMPTY_SUMMARY);
  const [items, setItems] = useState<AdminReviewAiFeedbackItem[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const seqRef = useRef(0);

  const load = useCallback(
    async (opts: { append?: boolean; offset?: number } = {}) => {
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;
      const reqSeq = ++seqRef.current;

      if (opts.append) setLoadingMore(true);
      else setLoading(true);
      setError(null);

      try {
        const res = await fetchAdminReviewAiFeedback(
          token,
          {
            action: actionFilter,
            source: sourceFilter,
            limit: 40,
            offset: opts.append ? (opts.offset ?? 0) : 0,
          },
          controller.signal,
        );
        if (reqSeq !== seqRef.current) return;
        setSummary(res.summary);
        setItems((prev) => (opts.append ? [...prev, ...res.items] : res.items));
        setHasMore(res.hasMore);
      } catch (err) {
        if (err instanceof DOMException && err.name === "AbortError") return;
        if (reqSeq !== seqRef.current) return;
        if (err instanceof ApiError && (err.status === 401 || err.status === 404)) {
          onUnauthorized(err.status === 401 ? "管理口令不正确，请重新输入" : err.message);
          return;
        }
        setError(err instanceof ApiError ? err.message : "加载评测数据失败，请重试");
      } finally {
        if (reqSeq === seqRef.current) {
          setLoading(false);
          setLoadingMore(false);
        }
      }
    },
    [token, actionFilter, sourceFilter, onUnauthorized],
  );

  useEffect(() => {
    void load({ append: false });
    return () => {
      abortRef.current?.abort();
    };
  }, [load, refreshSignal]);

  return (
    <>
      <section className={styles.summaryGrid} aria-label="搭子回答评测概览">
        <div className={styles.summaryCard}>
          <span className={styles.summaryLabel}>累计点赞</span>
          <span className={`${styles.summaryValue} ${styles.summaryAdopted}`}>{summary.likes}</span>
          <span className={styles.summarySub}>大模型 {summary.aiCount} 条 · 预制 {summary.presetCount} 条</span>
        </div>
        <div className={styles.summaryCard}>
          <span className={styles.summaryLabel}>累计点踩</span>
          <span className={`${styles.summaryValue} ${summary.dislikes > 0 ? styles.summaryPending : ""}`}>
            {summary.dislikes}
          </span>
          <span className={styles.summarySub}>重点复盘优化样本</span>
        </div>
        <div className={styles.summaryCard}>
          <span className={styles.summaryLabel}>好评率</span>
          <span className={styles.summaryValue}>
            {summary.likeRate !== null ? `${summary.likeRate.toFixed(1)}%` : "—"}
          </span>
          <span className={styles.summarySub}>基于 {summary.totalVotes} 条赞/踩有效反馈</span>
        </div>
        <div className={styles.summaryCard}>
          <span className={styles.summaryLabel}>累计复制</span>
          <span className={styles.summaryValue}>{summary.copies}</span>
          <span className={styles.summarySub}>用户主动复制采纳次数</span>
        </div>
      </section>

      <section className={styles.filters} aria-label="筛选条件">
        <div className={styles.filterGroup}>
          {ACTION_OPTIONS.map((opt) => (
            <button
              key={opt.value}
              type="button"
              className={`${styles.chip} ${actionFilter === opt.value ? styles.chipActive : ""}`}
              onClick={() => setActionFilter(opt.value)}
            >
              {opt.label}
            </button>
          ))}
        </div>
        <div className={styles.filterGroup}>
          {SOURCE_OPTIONS.map((opt) => (
            <button
              key={opt.value}
              type="button"
              className={`${styles.chip} ${sourceFilter === opt.value ? styles.chipActive : ""}`}
              onClick={() => setSourceFilter(opt.value)}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </section>

      {error ? (
        <p className={styles.errorBanner} role="alert">
          {error}
        </p>
      ) : null}

      {loading && items.length === 0 ? (
        <div className={styles.empty}>正在加载搭子回答评测记录…</div>
      ) : items.length === 0 ? (
        <div className={styles.empty}>当前筛选条件下暂无复制、点赞或点踩记录</div>
      ) : (
        <section className={styles.list} aria-label="关联对话评测列表">
          {items.map((item) => (
            <article key={item.id} className={styles.card}>
              <div className={styles.cardTop}>
                <div className={styles.badges}>
                  <span
                    className={`${styles.badge} ${
                      item.action === "like"
                        ? styles.badgeAdopted
                        : item.action === "dislike"
                          ? styles.badgePending
                          : styles.badgeCategory
                    }`}
                  >
                    {actionBadgeLabel(item.action)}
                  </span>
                  <span
                    className={`${styles.badge} ${
                      item.replyKind === "remote_ai" ? styles.badgeCategory : styles.badgeDismissed
                    }`}
                  >
                    {replyKindLabel(item.replyKind)}
                  </span>
                  <span className={styles.contextTag}>
                    {item.assistant === "bobo" ? "波波" : "卷卷"} · {item.lessonId} · 第 {item.questionNumber} 题
                  </span>
                </div>
                <div className={styles.metaRight}>
                  <span>
                    {item.user ? `${item.user.nickname}（${item.user.phoneMasked}）` : "游客"}
                  </span>
                  <span>{formatTime(item.updatedAt)}</span>
                </div>
              </div>

              {item.quoteText ? (
                <div className={styles.contextRow}>
                  <span className={styles.contextTag}>划词引用：{item.quoteText}</span>
                </div>
              ) : null}

              <p className={styles.content}>
                <strong>用户提问：</strong>
                {item.userQuery}
              </p>
              <p className={styles.content}>
                <strong>{item.assistant === "bobo" ? "波波回答：" : "卷卷回答："}</strong>
                {item.assistantAnswer}
              </p>
            </article>
          ))}
        </section>
      )}

      {hasMore ? (
        <div className={styles.loadMoreWrap}>
          <button
            type="button"
            className={styles.btn}
            disabled={loading || loadingMore}
            onClick={() => void load({ append: true, offset: items.length })}
          >
            {loadingMore ? "加载中…" : "加载更多"}
          </button>
        </div>
      ) : null}
    </>
  );
}
