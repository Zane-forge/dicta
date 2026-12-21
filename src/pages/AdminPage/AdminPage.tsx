import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import {
  adoptAdminFeedback,
  dismissAdminFeedback,
  fetchAdminFeedback,
  fetchAdminFeedbackImage,
  readStoredAdminToken,
  writeStoredAdminToken,
  type AdminFeedbackCategoryFilter,
  type AdminFeedbackItem,
  type AdminFeedbackStatusFilter,
  type AdminFeedbackSummary,
} from "../../lib/admin/api";
import { ApiError, type FeedbackCategory } from "../../lib/auth/types";
import styles from "./AdminPage.module.css";

type AdminModule = "feedback";

const STATUS_OPTIONS: readonly { value: AdminFeedbackStatusFilter; label: string }[] = [
  { value: "all", label: "全部状态" },
  { value: "pending", label: "待处理" },
  { value: "adopted", label: "已判定有效" },
  { value: "dismissed", label: "已忽略" },
];

const CATEGORY_OPTIONS: readonly { value: AdminFeedbackCategoryFilter; label: string }[] = [
  { value: "all", label: "全部分类" },
  { value: "feature", label: "功能建议" },
  { value: "content", label: "题目勘误" },
  { value: "experience", label: "体验问题" },
];

const CATEGORY_LABELS: Record<FeedbackCategory, string> = {
  feature: "功能建议",
  content: "题目勘误",
  experience: "体验问题",
};

const EMPTY_SUMMARY: AdminFeedbackSummary = {
  total: 0,
  pending: 0,
  adopted: 0,
  dismissed: 0,
  today: 0,
};

function formatTime(isoString: string): string {
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return isoString;
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function getAuthErrorMessage(err: unknown): string {
  if (err instanceof ApiError) {
    if (err.status === 401) return "管理口令不正确，请重新输入";
    if (err.status === 404) return "服务端尚未配置管理口令（FEEDBACK_ADMIN_TOKEN）";
    return err.message;
  }
  return "加载失败，请稍后重试";
}

export function AdminPage() {
  const [token, setToken] = useState<string>(() => readStoredAdminToken());
  const [tokenInput, setTokenInput] = useState("");
  const [authError, setAuthError] = useState<string | null>(null);
  const [checkingAuth, setCheckingAuth] = useState(false);

  const [activeModule, setActiveModule] = useState<AdminModule>("feedback");
  const [statusFilter, setStatusFilter] = useState<AdminFeedbackStatusFilter>("all");
  const [categoryFilter, setCategoryFilter] = useState<AdminFeedbackCategoryFilter>("all");

  const [summary, setSummary] = useState<AdminFeedbackSummary>(EMPTY_SUMMARY);
  const [adoptBonusPoints, setAdoptBonusPoints] = useState<number>(100);
  const [items, setItems] = useState<AdminFeedbackItem[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const listAbortRef = useRef<AbortController | null>(null);
  const listSeqRef = useRef(0);

  const [previewId, setPreviewId] = useState<string | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const previewUrlRef = useRef<string | null>(null);

  const logout = useCallback((message?: string) => {
    listAbortRef.current?.abort();
    listAbortRef.current = null;
    writeStoredAdminToken("");
    setToken("");
    setItems([]);
    setSummary(EMPTY_SUMMARY);
    setNextCursor(null);
    setError(null);
    setAuthError(message ?? null);
  }, []);

  const loadList = useCallback(
    async (
      activeToken: string,
      opts: { append?: boolean; cursor?: string | null } = {},
    ) => {
      listAbortRef.current?.abort();
      const controller = new AbortController();
      listAbortRef.current = controller;
      const reqSeq = ++listSeqRef.current;

      if (opts.append) {
        setLoadingMore(true);
      } else {
        setLoading(true);
      }
      setError(null);

      try {
        const res = await fetchAdminFeedback(
          activeToken,
          {
            status: statusFilter,
            category: categoryFilter,
            limit: 50,
            cursor: opts.append ? opts.cursor : null,
          },
          controller.signal,
        );
        if (reqSeq !== listSeqRef.current) return;
        setSummary(res.summary);
        setAdoptBonusPoints(res.adoptBonusPoints);
        setItems((prev) => (opts.append ? [...prev, ...res.items] : res.items));
        setNextCursor(res.nextCursor);
      } catch (err) {
        if (err instanceof DOMException && err.name === "AbortError") return;
        if (reqSeq !== listSeqRef.current) return;
        if (err instanceof ApiError && (err.status === 401 || err.status === 404)) {
          logout(getAuthErrorMessage(err));
          return;
        }
        setError(getAuthErrorMessage(err));
      } finally {
        if (reqSeq === listSeqRef.current) {
          setLoading(false);
          setLoadingMore(false);
        }
      }
    },
    [statusFilter, categoryFilter, logout],
  );

  useEffect(() => {
    if (!token) return;
    void loadList(token, { append: false });
    return () => {
      listAbortRef.current?.abort();
    };
  }, [token, loadList]);

  useEffect(() => {
    if (!previewId || !token) return;
    const controller = new AbortController();
    setPreviewLoading(true);
    setPreviewError(null);
    setPreviewUrl(null);

    void fetchAdminFeedbackImage(token, previewId, controller.signal)
      .then((blob) => {
        const url = URL.createObjectURL(blob);
        if (previewUrlRef.current) URL.revokeObjectURL(previewUrlRef.current);
        previewUrlRef.current = url;
        setPreviewUrl(url);
      })
      .catch((err) => {
        if (err instanceof DOMException && err.name === "AbortError") return;
        if (err instanceof ApiError && err.status === 401) {
          setPreviewId(null);
          logout(getAuthErrorMessage(err));
          return;
        }
        setPreviewError(getAuthErrorMessage(err));
      })
      .finally(() => {
        setPreviewLoading(false);
      });

    return () => {
      controller.abort();
      if (previewUrlRef.current) {
        URL.revokeObjectURL(previewUrlRef.current);
        previewUrlRef.current = null;
      }
    };
  }, [previewId, token, logout]);

  useEffect(() => {
    if (!previewId) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setPreviewId(null);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [previewId]);

  const handleLogin = async (e: FormEvent) => {
    e.preventDefault();
    const trimmed = tokenInput.trim();
    if (!trimmed) {
      setAuthError("请输入管理口令");
      return;
    }
    setCheckingAuth(true);
    setAuthError(null);
    try {
      const res = await fetchAdminFeedback(trimmed, { limit: 1 });
      writeStoredAdminToken(trimmed);
      setToken(trimmed);
      setTokenInput("");
      setSummary(res.summary);
    } catch (err) {
      setAuthError(getAuthErrorMessage(err));
    } finally {
      setCheckingAuth(false);
    }
  };

  const handleAdopt = async (item: AdminFeedbackItem) => {
    if (!token || busyId) return;
    setBusyId(item.id);
    setError(null);
    try {
      const res = await adoptAdminFeedback(token, item.id);
      setItems((prev) =>
        prev
          .map((row) =>
            row.id === item.id
              ? {
                  ...row,
                  status: "adopted" as const,
                  pointsAwarded: res.pointsAwarded,
                  reviewedAt: new Date().toISOString(),
                }
              : row,
          )
          .filter((row) => statusFilter === "all" || row.status === statusFilter),
      );
      if (item.status === "pending") {
        setSummary((prev) => ({
          ...prev,
          pending: Math.max(0, prev.pending - 1),
          adopted: prev.adopted + 1,
        }));
      }
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        logout(getAuthErrorMessage(err));
        return;
      }
      if (err instanceof ApiError && err.status === 409) {
        void loadList(token, { append: false });
      }
      setError(getAuthErrorMessage(err));
    } finally {
      setBusyId(null);
    }
  };

  const handleDismiss = async (item: AdminFeedbackItem) => {
    if (!token || busyId) return;
    setBusyId(item.id);
    setError(null);
    try {
      const res = await dismissAdminFeedback(token, item.id);
      setItems((prev) =>
        prev
          .map((row) =>
            row.id === item.id
              ? { ...row, status: "dismissed" as const, reviewedAt: res.reviewedAt }
              : row,
          )
          .filter((row) => statusFilter === "all" || row.status === statusFilter),
      );
      if (item.status === "pending") {
        setSummary((prev) => ({
          ...prev,
          pending: Math.max(0, prev.pending - 1),
          dismissed: prev.dismissed + 1,
        }));
      }
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        logout(getAuthErrorMessage(err));
        return;
      }
      if (err instanceof ApiError && err.status === 409) {
        void loadList(token, { append: false });
      }
      setError(getAuthErrorMessage(err));
    } finally {
      setBusyId(null);
    }
  };

  if (!token) {
    return (
      <div className={styles.page}>
        <div className={styles.gateWrap}>
          <div className={styles.gateCard}>
            <div className={styles.gateHeader}>
              <h1 className={styles.gateTitle}>Dicta · 管理台</h1>
              <p className={styles.gateSubtitle}>请输入管理口令查看用户反馈与核心数据</p>
            </div>
            <form className={styles.gateForm} onSubmit={(e) => void handleLogin(e)}>
              <input
                type="password"
                className={styles.input}
                placeholder="管理口令"
                aria-label="管理口令"
                autoComplete="current-password"
                value={tokenInput}
                onChange={(e) => setTokenInput(e.target.value)}
                disabled={checkingAuth}
              />
              {authError ? (
                <p className={styles.errorBanner} role="alert">
                  {authError}
                </p>
              ) : null}
              <button
                type="submit"
                className={`${styles.btn} ${styles.btnPrimary} ${styles.btnFull}`}
                disabled={checkingAuth}
              >
                {checkingAuth ? "验证中…" : "进入管理台"}
              </button>
            </form>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className={styles.page}>
      <div className={styles.shell}>
        <header className={styles.header}>
          <div className={styles.headerLeft}>
            <h1 className={styles.brand}>Dicta · 管理台</h1>
            <nav className={styles.moduleTabs} aria-label="管理模块">
              <button
                type="button"
                className={`${styles.moduleTab} ${activeModule === "feedback" ? styles.moduleTabActive : ""}`}
                onClick={() => setActiveModule("feedback")}
              >
                用户反馈
              </button>
            </nav>
          </div>
          <div className={styles.headerActions}>
            <button
              type="button"
              className={styles.btn}
              disabled={loading}
              onClick={() => void loadList(token, { append: false })}
            >
              {loading ? "刷新中…" : "刷新"}
            </button>
            <button type="button" className={styles.btn} onClick={() => logout()}>
              退出
            </button>
          </div>
        </header>

        <section className={styles.summaryGrid} aria-label="核心统计">
          <div className={styles.summaryCard}>
            <span className={styles.summaryLabel}>待处理</span>
            <span className={`${styles.summaryValue} ${summary.pending > 0 ? styles.summaryPending : ""}`}>
              {summary.pending}
            </span>
          </div>
          <div className={styles.summaryCard}>
            <span className={styles.summaryLabel}>今日新增</span>
            <span className={styles.summaryValue}>{summary.today}</span>
          </div>
          <div className={styles.summaryCard}>
            <span className={styles.summaryLabel}>已判定有效</span>
            <span className={`${styles.summaryValue} ${styles.summaryAdopted}`}>{summary.adopted}</span>
          </div>
          <div className={styles.summaryCard}>
            <span className={styles.summaryLabel}>反馈总数</span>
            <span className={styles.summaryValue}>{summary.total}</span>
          </div>
        </section>

        <section className={styles.filters} aria-label="筛选条件">
          <div className={styles.filterGroup}>
            {STATUS_OPTIONS.map((opt) => (
              <button
                key={opt.value}
                type="button"
                className={`${styles.chip} ${statusFilter === opt.value ? styles.chipActive : ""}`}
                onClick={() => {
                  setNextCursor(null);
                  setStatusFilter(opt.value);
                }}
              >
                {opt.label}
              </button>
            ))}
          </div>
          <div className={styles.filterGroup}>
            {CATEGORY_OPTIONS.map((opt) => (
              <button
                key={opt.value}
                type="button"
                className={`${styles.chip} ${categoryFilter === opt.value ? styles.chipActive : ""}`}
                onClick={() => {
                  setNextCursor(null);
                  setCategoryFilter(opt.value);
                }}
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
          <div className={styles.empty}>正在加载反馈…</div>
        ) : items.length === 0 ? (
          <div className={styles.empty}>当前筛选条件下暂无反馈</div>
        ) : (
          <section className={styles.list} aria-label="反馈列表">
            {items.map((item) => {
              const isBusy = busyId === item.id;
              return (
                <article key={item.id} className={styles.card}>
                  <div className={styles.cardTop}>
                    <div className={styles.badges}>
                      <span className={`${styles.badge} ${styles.badgeCategory}`}>
                        {CATEGORY_LABELS[item.category] ?? item.category}
                      </span>
                      {item.status === "pending" ? (
                        <span className={`${styles.badge} ${styles.badgePending}`}>待处理</span>
                      ) : item.status === "adopted" ? (
                        <span className={`${styles.badge} ${styles.badgeAdopted}`}>
                          已判定有效{item.pointsAwarded > 0 ? ` · +${item.pointsAwarded} 积分` : ""}
                        </span>
                      ) : (
                        <span className={`${styles.badge} ${styles.badgeDismissed}`}>已忽略</span>
                      )}
                    </div>
                    <div className={styles.metaRight}>
                      <span>
                        {item.user ? `${item.user.nickname}（${item.user.phoneMasked}）` : "游客"}
                      </span>
                      <span>{formatTime(item.createdAt)}</span>
                    </div>
                  </div>

                  <p className={styles.content}>{item.content}</p>

                  {(item.pagePath || item.exam || item.visualMode || item.appearance) ? (
                    <div className={styles.contextRow}>
                      {item.pagePath ? <span className={styles.contextTag}>{item.pagePath}</span> : null}
                      {item.exam ? <span className={styles.contextTag}>{item.exam}</span> : null}
                      {item.visualMode ? <span className={styles.contextTag}>{item.visualMode}</span> : null}
                      {item.appearance ? <span className={styles.contextTag}>{item.appearance}</span> : null}
                    </div>
                  ) : null}

                  <div className={styles.cardFooter}>
                    {item.hasImage ? (
                      <button
                        type="button"
                        className={styles.btn}
                        onClick={() => setPreviewId(item.id)}
                      >
                        查看截图
                      </button>
                    ) : (
                      <span />
                    )}

                    {item.status === "pending" ? (
                      <div className={styles.cardActions}>
                        <button
                          type="button"
                          className={styles.btn}
                          disabled={isBusy}
                          onClick={() => void handleDismiss(item)}
                        >
                          忽略
                        </button>
                        <button
                          type="button"
                          className={`${styles.btn} ${styles.btnAdopt}`}
                          disabled={isBusy}
                          onClick={() => void handleAdopt(item)}
                        >
                          {item.user && adoptBonusPoints > 0 ? `判定有效（+${adoptBonusPoints}积分）` : "判定有效"}
                        </button>
                      </div>
                    ) : null}
                  </div>
                </article>
              );
            })}
          </section>
        )}

        {nextCursor ? (
          <div className={styles.loadMoreWrap}>
            <button
              type="button"
              className={styles.btn}
              disabled={loading || loadingMore}
              onClick={() => void loadList(token, { append: true, cursor: nextCursor })}
            >
              {loadingMore ? "加载中…" : "加载更多"}
            </button>
          </div>
        ) : null}
      </div>

      {previewId ? (
        <div
          className={styles.modalBackdrop}
          role="dialog"
          aria-modal="true"
          aria-label="反馈截图预览"
          onClick={() => setPreviewId(null)}
        >
          <div className={styles.modalDialog} onClick={(e) => e.stopPropagation()}>
            <div className={styles.modalHeader}>
              <span>反馈截图</span>
              <button type="button" className={styles.btn} onClick={() => setPreviewId(null)}>
                关闭
              </button>
            </div>
            <div className={styles.modalBody}>
              {previewLoading ? (
                <span>正在加载截图…</span>
              ) : previewError ? (
                <p className={styles.errorBanner}>{previewError}</p>
              ) : previewUrl ? (
                <img className={styles.modalImage} src={previewUrl} alt="用户反馈截图" />
              ) : null}
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
