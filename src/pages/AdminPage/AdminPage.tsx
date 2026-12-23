import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import {
  adoptAdminFeedback,
  dismissAdminFeedback,
  fetchAdminDailyCost,
  fetchAdminFeedback,
  fetchAdminFeedbackImage,
  readStoredAdminToken,
  writeStoredAdminToken,
  type AdminDailyCostResponse,
  type AdminFeedbackCategoryFilter,
  type AdminFeedbackItem,
  type AdminFeedbackStatusFilter,
  type AdminFeedbackSummary,
} from "../../lib/admin/api";
import { ApiError, type FeedbackCategory } from "../../lib/auth/types";
import { DailyReviewPanel } from "./DailyReviewPanel";
import { ReviewAiEvalPanel } from "./ReviewAiEvalPanel";
import styles from "./AdminPage.module.css";

type AdminModule = "feedback" | "daily-review" | "daily-cost" | "ai-eval";

function readInitialAdminQuery(): { tab: AdminModule; day?: string } {
  try {
    const hash = window.location.hash || "";
    const qIdx = hash.indexOf("?");
    const searchStr = qIdx >= 0 ? hash.slice(qIdx + 1) : window.location.search.slice(1);
    const params = new URLSearchParams(searchStr);
    const rawTab = params.get("tab");
    const day = params.get("day") ?? undefined;
    if (
      rawTab === "daily-review" ||
      rawTab === "daily-cost" ||
      rawTab === "feedback" ||
      rawTab === "ai-eval"
    ) {
      return { tab: rawTab, day };
    }
    return { tab: "feedback", day };
  } catch {
    return { tab: "feedback" };
  }
}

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

function formatNumber(n: number): string {
  return n.toLocaleString("zh-CN");
}

function formatCny(n: number): string {
  return `¥${n.toFixed(4)}`;
}

function formatBytes(bytes: number): string {
  if (bytes <= 0) return "0 KB";
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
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

  const initialQuery = readInitialAdminQuery();
  const [activeModule, setActiveModule] = useState<AdminModule>(initialQuery.tab);
  const [dailyReviewRefresh, setDailyReviewRefresh] = useState(0);
  const [aiEvalRefresh, setAiEvalRefresh] = useState(0);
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

  const [dailyCost, setDailyCost] = useState<AdminDailyCostResponse | null>(null);
  const [costLoading, setCostLoading] = useState(false);
  const [costError, setCostError] = useState<string | null>(null);
  const costAbortRef = useRef<AbortController | null>(null);
  const costSeqRef = useRef(0);

  const [previewId, setPreviewId] = useState<string | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const previewUrlRef = useRef<string | null>(null);

  const logout = useCallback((message?: string) => {
    listAbortRef.current?.abort();
    listAbortRef.current = null;
    costAbortRef.current?.abort();
    costAbortRef.current = null;
    writeStoredAdminToken("");
    setToken("");
    setItems([]);
    setSummary(EMPTY_SUMMARY);
    setNextCursor(null);
    setError(null);
    setDailyCost(null);
    setCostError(null);
    setAuthError(message ?? null);
  }, []);

  const loadDailyCost = useCallback(
    async (activeToken: string) => {
      costAbortRef.current?.abort();
      const controller = new AbortController();
      costAbortRef.current = controller;
      const reqSeq = ++costSeqRef.current;

      setCostLoading(true);
      setCostError(null);
      try {
        const res = await fetchAdminDailyCost(activeToken, 30, controller.signal);
        if (reqSeq !== costSeqRef.current) return;
        setDailyCost(res);
      } catch (err) {
        if (err instanceof DOMException && err.name === "AbortError") return;
        if (reqSeq !== costSeqRef.current) return;
        if (err instanceof ApiError && (err.status === 401 || err.status === 404)) {
          logout(getAuthErrorMessage(err));
          return;
        }
        setCostError(getAuthErrorMessage(err));
      } finally {
        if (reqSeq === costSeqRef.current) {
          setCostLoading(false);
        }
      }
    },
    [logout],
  );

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
    if (!token || activeModule !== "feedback") return;
    void loadList(token, { append: false });
    return () => {
      listAbortRef.current?.abort();
    };
  }, [token, activeModule, loadList]);

  useEffect(() => {
    if (!token || activeModule !== "daily-cost") return;
    void loadDailyCost(token);
    return () => {
      costAbortRef.current?.abort();
    };
  }, [token, activeModule, loadDailyCost]);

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
              <button
                type="button"
                className={`${styles.moduleTab} ${activeModule === "daily-review" ? styles.moduleTabActive : ""}`}
                onClick={() => setActiveModule("daily-review")}
              >
                每日素材审核
              </button>
              <button
                type="button"
                className={`${styles.moduleTab} ${activeModule === "daily-cost" ? styles.moduleTabActive : ""}`}
                onClick={() => setActiveModule("daily-cost")}
              >
                AI 成本看板
              </button>
              <button
                type="button"
                className={`${styles.moduleTab} ${activeModule === "ai-eval" ? styles.moduleTabActive : ""}`}
                onClick={() => setActiveModule("ai-eval")}
              >
                搭子回答评测
              </button>
            </nav>
          </div>
          <div className={styles.headerActions}>
            <button
              type="button"
              className={styles.btn}
              disabled={activeModule === "feedback" ? loading : activeModule === "daily-cost" ? costLoading : false}
              onClick={() => {
                if (activeModule === "feedback") {
                  void loadList(token, { append: false });
                } else if (activeModule === "daily-review") {
                  setDailyReviewRefresh((n) => n + 1);
                } else if (activeModule === "ai-eval") {
                  setAiEvalRefresh((n) => n + 1);
                } else {
                  void loadDailyCost(token);
                }
              }}
            >
              {(activeModule === "feedback" ? loading : activeModule === "daily-cost" ? costLoading : false)
                ? "刷新中…"
                : "刷新"}
            </button>
            <button type="button" className={styles.btn} onClick={() => logout()}>
              退出
            </button>
          </div>
        </header>

        {activeModule === "daily-review" ? (
          <DailyReviewPanel
            token={token}
            initialDay={initialQuery.day}
            refreshSignal={dailyReviewRefresh}
            onUnauthorized={(msg) => logout(msg)}
          />
        ) : activeModule === "ai-eval" ? (
          <ReviewAiEvalPanel
            token={token}
            refreshSignal={aiEvalRefresh}
            onUnauthorized={(msg) => logout(msg)}
          />
        ) : activeModule === "daily-cost" ? (
          <>
            <section className={styles.summaryGrid} aria-label="每日精选成本概览">
              <div className={styles.summaryCard}>
                <span className={styles.summaryLabel}>
                  累计预估花费{dailyCost?.totals.hasUnpriced ? "（已定价部分）" : ""}
                </span>
                <span className={styles.summaryValue}>
                  {dailyCost ? formatCny(dailyCost.totals.pricedOffPeakCny) : "—"}
                </span>
                <span className={styles.summarySub}>
                  {dailyCost
                    ? `空闲半价 · 高峰 ${formatCny(dailyCost.totals.pricedPeakCny)}`
                    : "最近 30 天"}
                </span>
              </div>
              <div className={styles.summaryCard}>
                <span className={styles.summaryLabel}>累计调用次数</span>
                <span className={styles.summaryValue}>
                  {dailyCost ? formatNumber(dailyCost.totals.calls) : "—"}
                </span>
                <span className={styles.summarySub}>
                  {dailyCost ? `覆盖 ${dailyCost.totals.days} 天` : "按北京时间统计"}
                </span>
              </div>
              <div className={styles.summaryCard}>
                <span className={styles.summaryLabel}>缓存命中率</span>
                <span className={`${styles.summaryValue} ${styles.summaryAdopted}`}>
                  {dailyCost ? `${dailyCost.totals.cacheHitRate.toFixed(1)}%` : "—"}
                </span>
                <span className={styles.summarySub}>
                  {dailyCost
                    ? `命中 ${formatNumber(dailyCost.totals.cacheHitTokens)} / ${formatNumber(dailyCost.totals.inputTokens)}`
                    : "DeepSeek 自动前缀缓存"}
                </span>
              </div>
              <div className={styles.summaryCard}>
                <span className={styles.summaryLabel}>总输出 Token</span>
                <span className={styles.summaryValue}>
                  {dailyCost ? formatNumber(dailyCost.totals.outputTokens) : "—"}
                </span>
                <span className={styles.summarySub}>
                  {dailyCost ? `总输入 ${formatNumber(dailyCost.totals.inputTokens)}` : "写稿 + 出题 + 审稿"}
                </span>
              </div>
            </section>

            {costError ? (
              <p className={styles.errorBanner} role="alert">
                {costError}
              </p>
            ) : null}

            {dailyCost?.totals.skippedLines ? (
              <p className={styles.costNotice}>
                注：累计跳过 {dailyCost.totals.skippedLines} 条残缺或格式异常的调用日志记录。
              </p>
            ) : null}

            {dailyCost?.configuredServices && dailyCost.configuredServices.length > 0 ? (
              <section className={styles.costTableWrap} aria-label="全站计费服务配置状态">
                <table className={styles.costTable}>
                  <thead>
                    <tr>
                      <th>计费模块</th>
                      <th>环境变量</th>
                      <th>当前模型 / 通道</th>
                      <th>状态</th>
                      <th>计费说明</th>
                    </tr>
                  </thead>
                  <tbody>
                    {dailyCost.configuredServices.map((svc) => (
                      <tr key={svc.id}>
                        <td><strong>{svc.title}</strong></td>
                        <td className={styles.monoCell}>{svc.envKey}</td>
                        <td className={styles.monoCell}>
                          <span className={styles.contextTag}>{svc.model}</span>
                        </td>
                        <td>
                          <span
                            className={`${styles.badge} ${
                              svc.configured ? styles.badgeAdopted : styles.badgeDismissed
                            }`}
                          >
                            {svc.configured ? "已配置" : "未配置"}
                          </span>
                        </td>
                        <td className={styles.cellSub}>{svc.pricingNote}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </section>
            ) : null}

            {dailyCost?.realtimeModules && dailyCost.realtimeModules.length > 0 ? (
              <section className={styles.costTableWrap} aria-label="实时用户消耗统计">
                <table className={styles.costTable}>
                  <thead>
                    <tr>
                      <th>实时消耗模块（近 30 天）</th>
                      <th>有效调用 / 拦截省下</th>
                      <th>用量明细</th>
                      <th>预估花费（参考）</th>
                      <th>模型</th>
                    </tr>
                  </thead>
                  <tbody>
                    {dailyCost.realtimeModules.map((mod) => (
                      <tr key={mod.module}>
                        <td>
                          <strong>{mod.title}</strong>
                          <div className={styles.cellSub}>{mod.unitLabel}</div>
                        </td>
                        <td className={styles.monoCell}>
                          {formatNumber(mod.calls)} 次
                          {mod.blocked > 0 ? (
                            <span className={styles.cellSub}>（拦截 {formatNumber(mod.blocked)} 次）</span>
                          ) : null}
                        </td>
                        <td className={styles.monoCell}>
                          {mod.inputTokens > 0 || mod.outputTokens > 0 ? (
                            <>
                              入 {formatNumber(mod.inputTokens)}（{mod.cacheHitRate.toFixed(1)}%） / 出 {formatNumber(mod.outputTokens)}
                            </>
                          ) : mod.audioBytes > 0 ? (
                            `音频 ${formatBytes(mod.audioBytes)}`
                          ) : mod.images > 0 ? (
                            `图片 ${formatNumber(mod.images)} 张`
                          ) : mod.smsCount > 0 ? (
                            `短信 ${formatNumber(mod.smsCount)} 条`
                          ) : (
                            "—"
                          )}
                        </td>
                        <td className={styles.monoCell}>
                          {mod.pricedOffPeakCny > 0 ? (
                            <>
                              <strong>{formatCny(mod.pricedOffPeakCny)}</strong>
                              {mod.hasUnpriced ? <span className={styles.cellSub}>（部分未定价）</span> : null}
                            </>
                          ) : mod.calls > 0 ? (
                            <span className={styles.cellSub}>按云账单结算</span>
                          ) : (
                            "—"
                          )}
                        </td>
                        <td>
                          <div className={styles.modelList}>
                            {mod.models.length > 0 ? (
                              mod.models.map((m) => (
                                <span key={m} className={styles.contextTag}>
                                  {m}
                                </span>
                              ))
                            ) : (
                              <span className={styles.cellSub}>暂无调用</span>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </section>
            ) : null}

            {dailyCost?.batches && dailyCost.batches.length > 0 ? (
              <section className={styles.costTableWrap} aria-label="专项批量生产成本">
                <table className={styles.costTable}>
                  <thead>
                    <tr>
                      <th>专项生产项目</th>
                      <th>日期</th>
                      <th>产出规模</th>
                      <th>模型 / 调用</th>
                      <th>输入 Token（命中率）</th>
                      <th>输出 Token</th>
                      <th>预估花费（空闲 / 高峰）</th>
                    </tr>
                  </thead>
                  <tbody>
                    {dailyCost.batches.map((b) => (
                      <tr key={b.id}>
                        <td>
                          <strong>{b.title}</strong>
                          {b.note ? <div className={styles.cellSub}>{b.note}</div> : null}
                        </td>
                        <td className={styles.monoCell}>{b.date}</td>
                        <td>{b.scope}</td>
                        <td className={styles.monoCell}>
                          <span className={styles.contextTag}>
                            {b.model} · {formatNumber(b.calls)}次
                          </span>
                        </td>
                        <td className={styles.monoCell}>
                          {formatNumber(b.inputTokens)}
                          <span className={styles.cellSub}>（{b.cacheHitRate.toFixed(1)}%）</span>
                        </td>
                        <td className={styles.monoCell}>{formatNumber(b.outputTokens)}</td>
                        <td className={styles.monoCell}>
                          {b.actualCny !== null ? (
                            <>
                              <strong>{formatCny(b.actualCny)}</strong>
                              <span className={styles.cellSub}>（实付）</span>
                            </>
                          ) : b.offPeakCny !== null && b.peakCny !== null ? (
                            <>
                              <strong>{formatCny(b.offPeakCny)}</strong>
                              <span className={styles.cellSub}> / {formatCny(b.peakCny)}</span>
                            </>
                          ) : (
                            "—"
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </section>
            ) : null}

            {costLoading && !dailyCost ? (
              <div className={styles.empty}>正在加载每日精选成本…</div>
            ) : !dailyCost || dailyCost.days.length === 0 ? (
              <div className={styles.empty}>暂无每日精选调用记录（运行每日生成脚本后会自动统计在这里）</div>
            ) : (
              <section className={styles.costTableWrap} aria-label="按日成本明细">
                <table className={styles.costTable}>
                  <thead>
                    <tr>
                      <th>日期</th>
                      <th>完成 / 通过</th>
                      <th>调用次数</th>
                      <th>输入 Token（命中率）</th>
                      <th>输出 Token</th>
                      <th>预估花费（空闲 / 高峰）</th>
                      <th>模型明细</th>
                    </tr>
                  </thead>
                  <tbody>
                    {dailyCost.days.map((row) => (
                      <tr key={row.day}>
                        <td className={styles.monoCell}>{row.day}</td>
                        <td className={styles.monoCell}>
                          {row.completedSlots} / {row.approvedSlots}
                        </td>
                        <td className={styles.monoCell}>{formatNumber(row.calls)}</td>
                        <td className={styles.monoCell}>
                          {formatNumber(row.inputTokens)}
                          <span className={styles.cellSub}>（{row.cacheHitRate.toFixed(1)}%）</span>
                        </td>
                        <td className={styles.monoCell}>{formatNumber(row.outputTokens)}</td>
                        <td className={styles.monoCell}>
                          {row.offPeakCny !== null && row.peakCny !== null ? (
                            <>
                              <strong>{formatCny(row.offPeakCny)}</strong>
                              <span className={styles.cellSub}> / {formatCny(row.peakCny)}</span>
                            </>
                          ) : (
                            <>
                              <strong>{formatCny(row.pricedOffPeakCny)}</strong>
                              <span className={styles.cellSub}>（含未定价模型）</span>
                            </>
                          )}
                        </td>
                        <td>
                          <div className={styles.modelList}>
                            {row.models.map((m) => (
                              <span key={m.key} className={styles.contextTag}>
                                {m.key} · {m.calls}次
                                {m.offPeakCny === null ? " · 未定价" : ""}
                              </span>
                            ))}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </section>
            )}
          </>
        ) : (
          <>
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
          </>
        )}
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
