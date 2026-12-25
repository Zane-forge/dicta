import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { useOptionalAuthSync } from "../../components/AuthSyncProvider";
import { Button } from "../../components/Button";
import { GlassPopover } from "../../components/GlassPopover";
import { GlassTabs } from "../../components/GlassTabs";
import { Toaster, type ToastNotice } from "../../components/Toaster";
import { copy } from "../../copy";
import {
  hasSavedPaperQuestion,
  loadNotebookLinks,
  saveNotebookLinks,
  setSavedPaperQuestion,
  type NotebookLinksStore,
} from "../../lib/notebook";
import { examOfBookId } from "../../lib/exam";
import { paperAudioUrl, type PaperGroupDetail } from "../../lib/papers/content";
import {
  buildIeltsSentenceMap,
  clearIeltsReviewContentCache,
  findIeltsQuestionByNumber,
  loadIeltsReviewLesson,
  toCompatReviewPair,
  type IeltsReviewLesson,
  type IeltsReviewQuestion,
} from "../../lib/papers/ieltsReviewContent";
import {
  clearReviewContentCache,
  resolveReview,
  ReviewLoadError,
  type ReviewContext,
} from "../../lib/papers/reviewContent";
import { IeltsQuestionPanel } from "../ieltsReview/IeltsQuestionPanel";
import { formatLocalIso, type PaperAttemptRecord } from "../../lib/papers/storage";
import { getLearningStorage } from "../../lib/sync/scopedStorage";
import { useLearningSettings } from "../settings/LearningSettingsProvider";
import { CetAssistantPanel } from "./CetAssistantPanel";
import { CetQuestionPanel } from "./CetQuestionPanel";
import { CetTranscriptPanel } from "./CetTranscriptPanel";
import { getAssistantMeta, lookupOfflineAnswer } from "./helpers";
import { reportReviewAiFeedback, ReviewAiHttpError, streamReviewAiAsk } from "./reviewAiApi";
import type {
  ChatReplyProvider,
  ChatTurn,
  DrawerMode,
  GuidedPromptType,
  PendingQuote,
  TranscriptReference,
} from "./types";
import { usePassageAudioPlayer } from "./usePassageAudioPlayer";
import s from "./CetReview.module.css";

type LoadState =
  | { status: "loading" }
  | {
      status: "ready";
      context: ReviewContext;
      ielts?: { lesson: IeltsReviewLesson; question: IeltsReviewQuestion };
    }
  | { status: "not_found" }
  | { status: "error"; code: "corrupt" | "network"; message: string };

export function CetReviewWorkspace({
  detail,
  attempt,
  initialQuestionNumber,
  wrongOnly = false,
  onBackToSummary,
  onFallbackLegacy,
  backSummaryLabel = "返回成绩单",
  onAskFreeQuestion,
}: {
  detail: PaperGroupDetail;
  attempt: PaperAttemptRecord;
  initialQuestionNumber: number;
  wrongOnly?: boolean;
  onBackToSummary: () => void;
  onFallbackLegacy?: () => void;
  backSummaryLabel?: string;
  onAskFreeQuestion?: ChatReplyProvider;
}) {
  const navigate = useNavigate();
  const location = useLocation();
  const auth = useOptionalAuthSync();
  const isLoggedIn = Boolean(auth?.user);
  const { preferences, savePreferences } = useLearningSettings();

  const [questionNumber, setQuestionNumber] = useState(initialQuestionNumber);
  const [reloadToken, setReloadToken] = useState(0);
  const [loadState, setLoadState] = useState<LoadState>({ status: "loading" });

  const [language, setLanguage] = useState<"en" | "both">("en");
  const [mobileTab, setMobileTab] = useState<"question" | "text">("question");
  const [drawerMode, setDrawerMode] = useState<DrawerMode | null>(() =>
    typeof window !== "undefined" && window.matchMedia("(min-width: 1151px)").matches ? "chat" : null,
  );
  const [target, setTarget] = useState<{ lessonId: string; index: number; token: number } | null>(null);

  const [chatsByKey, setChatsByKey] = useState<Record<string, ChatTurn[]>>({});
  const [pendingKey, setPendingKey] = useState<string | null>(null);
  const [pendingQuote, setPendingQuote] = useState<PendingQuote | null>(null);
  const [links, setLinks] = useState<NotebookLinksStore>(() => loadNotebookLinks(getLearningStorage()));
  const [notice, setNotice] = useState<ToastNotice | null>(null);

  const composerRef = useRef<HTMLInputElement | null>(null);
  const lastTriggerRef = useRef<HTMLElement | null>(null);
  const turnSeqRef = useRef(0);
  const feedbackSessionRef = useRef(
    `s${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`,
  );
  const freeQueryAbortRef = useRef<AbortController | null>(null);

  const assistant = useMemo(
    () => getAssistantMeta(preferences.assistantCharacter),
    [preferences.assistantCharacter],
  );

  const attemptByNumber = useMemo(
    () => new Map(attempt.items.map((item) => [item.number, item])),
    [attempt.items],
  );

  // 响应外部 initialQuestionNumber 变化（如 ?q= 切换）
  useEffect(() => {
    setQuestionNumber(initialQuestionNumber);
  }, [initialQuestionNumber]);

  const isIelts = useMemo(
    () => examOfBookId(detail.bookId, detail.exam) === "ielts",
    [detail.bookId, detail.exam],
  );

  // 按需加载并解析当前 groupId + questionNumber，带竞态保护
  useEffect(() => {
    const controller = new AbortController();
    let active = true;
    setLoadState((prev) => {
      if (prev.status !== "ready" || prev.context.lesson.groupId !== detail.id) {
        return { status: "loading" };
      }
      if (prev.ielts) {
        const hit = findIeltsQuestionByNumber(prev.ielts.lesson, questionNumber);
        if (hit) {
          const { compatLesson, compatQuestion } = toCompatReviewPair(prev.ielts.lesson, hit);
          return {
            status: "ready",
            context: {
              ...prev.context,
              lesson: compatLesson,
              question: compatQuestion,
            },
            ielts: { lesson: prev.ielts.lesson, question: hit },
          };
        }
        return { status: "loading" };
      }
      return prev.context.lesson.questions.some((q) => q.number === questionNumber)
        ? prev
        : { status: "loading" };
    });

    const loader = isIelts
      ? loadIeltsReviewLesson(detail.id, controller.signal).then((ieltsLesson) => {
          const ieltsQuestion =
            findIeltsQuestionByNumber(ieltsLesson, questionNumber) ?? ieltsLesson.questions[0];
          if (!ieltsQuestion) return null;
          const { compatLesson, compatQuestion } = toCompatReviewPair(ieltsLesson, ieltsQuestion);
          const allNumbers = ieltsLesson.questions.flatMap((q) => q.numbers);
          const ctx: ReviewContext = {
            lesson: compatLesson,
            question: compatQuestion,
            sentenceByIndex: buildIeltsSentenceMap(ieltsLesson),
            lessonsInGroup: [{ id: ieltsLesson.id, questionNumbers: allNumbers }],
          };
          return { context: ctx, ielts: { lesson: ieltsLesson, question: ieltsQuestion } };
        })
      : resolveReview(detail.id, questionNumber, controller.signal).then((ctx) =>
          ctx ? { context: ctx, ielts: undefined } : null,
        );

    void loader
      .then((res) => {
        if (!active) return;
        if (!res) {
          setLoadState({ status: "not_found" });
          return;
        }
        setLoadState({ status: "ready", context: res.context, ielts: res.ielts });
        const firstEvidence = res.context.question.evidence.find((idx) =>
          res.context.sentenceByIndex.has(idx),
        );
        if (firstEvidence !== undefined) {
          setTarget({ lessonId: res.context.lesson.id, index: firstEvidence, token: Date.now() });
        }
      })
      .catch((err: unknown) => {
        if (!active || controller.signal.aborted) return;
        if (err instanceof ReviewLoadError) {
          if (err.code === "not_found") {
            setLoadState({ status: "not_found" });
          } else if (err.code === "corrupt") {
            setLoadState({ status: "error", code: "corrupt", message: "本篇解析文件校验未通过，可切换回原版复盘继续查看。" });
          } else {
            setLoadState({ status: "error", code: "network", message: "解析内容加载失败，请检查网络后重试。" });
          }
        } else {
          setLoadState({ status: "error", code: "network", message: "解析内容加载失败，请重试。" });
        }
      });

    return () => {
      active = false;
      controller.abort();
    };
  }, [detail.id, isIelts, questionNumber, reloadToken]);

  const readyContext = loadState.status === "ready" ? loadState.context : null;
  const audioSrc = readyContext ? paperAudioUrl(readyContext.lesson.audio) : "";
  const passageStart = readyContext?.lesson.passageAudio.start ?? 0;
  const passageEnd = readyContext?.lesson.passageAudio.end ?? 0;
  const emptySentences = useMemo(() => [], []);
  const player = usePassageAudioPlayer(
    audioSrc,
    passageStart,
    passageEnd,
    readyContext ? readyContext.lesson.sentences : emptySentences,
  );

  // Esc 关闭右栏并恢复焦点
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape" && drawerMode !== null) {
        setDrawerMode(null);
        requestAnimationFrame(() => lastTriggerRef.current?.focus());
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [drawerMode]);

  useEffect(() => {
    return () => {
      freeQueryAbortRef.current?.abort();
    };
  }, []);

  const currentChatKey = readyContext
    ? `${readyContext.lesson.id}:${readyContext.question.number}`
    : "";
  const currentTurns = currentChatKey ? (chatsByKey[currentChatKey] ?? []) : [];

  const handleSelectQuestion = useCallback(
    (nextNumber: number) => {
      if (nextNumber === questionNumber) return;
      player.stop();
      player.setFollow(true);
      freeQueryAbortRef.current?.abort();
      setPendingKey(null);
      setPendingQuote(null);
      setQuestionNumber(nextNumber);
      if (drawerMode && drawerMode !== "chat") {
        setDrawerMode("chat");
      }
    },
    [drawerMode, player, questionNumber],
  );

  const handleJumpSentence = useCallback(
    (sentenceIndex: number) => {
      if (!readyContext || !readyContext.sentenceByIndex.has(sentenceIndex)) return;
      if (window.matchMedia("(max-width: 1150px)").matches) {
        setDrawerMode(null);
      }
      setMobileTab("text");
      setTarget({ lessonId: readyContext.lesson.id, index: sentenceIndex, token: Date.now() });
    },
    [readyContext],
  );

  const openDrawer = useCallback((next: DrawerMode) => {
    if (document.activeElement instanceof HTMLElement) {
      lastTriggerRef.current = document.activeElement;
    }
    setDrawerMode(next);
    if (next === "chat" && !window.matchMedia("(pointer: coarse)").matches) {
      requestAnimationFrame(() => composerRef.current?.focus());
    }
  }, []);

  const closeDrawer = useCallback(() => {
    setDrawerMode(null);
    requestAnimationFrame(() => lastTriggerRef.current?.focus());
  }, []);

  const handleToggleAssistant = useCallback(() => {
    const next = preferences.assistantCharacter === "juanjuan" ? "bobo" : "juanjuan";
    savePreferences({ assistantCharacter: next }, { silent: true });
  }, [preferences.assistantCharacter, savePreferences]);

  const handleTriggerGuided = useCallback(
    (type: GuidedPromptType) => {
      if (!readyContext) return;
      const { lesson, question } = readyContext;
      const qa = type === "passage" ? lesson.guidedQA[0] : question.guidedQA[0];
      if (!qa) return;
      const chatKey = `${lesson.id}:${question.number}`;
      const turn: ChatTurn = {
        id: `t-${++turnSeqRef.current}`,
        lessonId: lesson.id,
        questionNumber: question.number,
        question: qa.question,
        answer: qa.answer,
        refs: qa.refs,
        kind: type === "passage" ? "guided_passage" : "guided_question",
        isPassageLevel: type === "passage",
        streamDone: false,
      };
      setChatsByKey((prev) => ({
        ...prev,
        [chatKey]: [...(prev[chatKey] ?? []), turn],
      }));
    },
    [readyContext],
  );

  const handleQuoteToChat = useCallback(
    (quote: PendingQuote) => {
      setPendingQuote(quote);
      openDrawer("chat");
      if (!window.matchMedia("(pointer: coarse)").matches) {
        requestAnimationFrame(() => composerRef.current?.focus());
      }
    },
    [openDrawer],
  );

  const handleSubmitFreeQuery = useCallback(
    (query: string) => {
      if (!readyContext) return;
      const trimmed = query.trim();
      if (!trimmed) return;
      const { lesson, question, sentenceByIndex } = readyContext;
      const chatKey = `${lesson.id}:${question.number}`;
      const activeQuote =
        pendingQuote && pendingQuote.lessonId === lesson.id
          ? { sentenceIndex: pendingQuote.sentenceIndex, text: pendingQuote.text }
          : undefined;

      // 优先允许测试/外部自定义 provider 接管
      if (onAskFreeQuestion) {
        freeQueryAbortRef.current?.abort();
        const controller = new AbortController();
        freeQueryAbortRef.current = controller;
        setPendingKey(chatKey);
        setPendingQuote(null);

        void onAskFreeQuestion({
          query: trimmed,
          lesson,
          question,
          sentenceByIndex,
          assistant: assistant.id,
          signal: controller.signal,
        })
          .then((result) => {
            if (controller.signal.aborted) return;
            const turn: ChatTurn = {
              id: `t-${++turnSeqRef.current}`,
              lessonId: lesson.id,
              questionNumber: question.number,
              question: trimmed,
              answer: result.answer,
              refs: result.refs,
              kind: result.kind,
              quote: activeQuote,
              streamDone: false,
            };
            setChatsByKey((prev) => ({
              ...prev,
              [chatKey]: [...(prev[chatKey] ?? []), turn],
            }));
          })
          .catch(() => {
            if (controller.signal.aborted) return;
            const fallback = lookupOfflineAnswer(trimmed, lesson, question, sentenceByIndex);
            const turn: ChatTurn = {
              id: `t-${++turnSeqRef.current}`,
              lessonId: lesson.id,
              questionNumber: question.number,
              question: trimmed,
              answer: fallback.answer,
              refs: fallback.refs,
              kind: "offline_search",
              quote: activeQuote,
              streamDone: false,
            };
            setChatsByKey((prev) => ({
              ...prev,
              [chatKey]: [...(prev[chatKey] ?? []), turn],
            }));
          })
          .finally(() => {
            if (!controller.signal.aborted) {
              setPendingKey((cur) => (cur === chatKey ? null : cur));
            }
          });
        return;
      }

      // 未登录时引导登录，不调用大模型接口
      if (!isLoggedIn) {
        setNotice({
          tone: "error",
          message: `请先登录后再向${assistant.name}自由追问`,
          token: Date.now(),
        });
        auth?.openAuthModal();
        return;
      }

      freeQueryAbortRef.current?.abort();
      const controller = new AbortController();
      freeQueryAbortRef.current = controller;
      setPendingKey(chatKey);
      setPendingQuote(null);

      const history = (chatsByKey[chatKey] ?? [])
        .filter((item) => item.answer.trim().length > 0 && item.kind !== "blocked")
        .slice(-3)
        .flatMap((item) => [
          { role: "user" as const, content: item.question },
          { role: "assistant" as const, content: item.answer },
        ]);

      const turnId = `t-${++turnSeqRef.current}`;
      const initialTurn: ChatTurn = {
        id: turnId,
        lessonId: lesson.id,
        questionNumber: question.number,
        question: trimmed,
        answer: "",
        refs: activeQuote ? [activeQuote.sentenceIndex] : [],
        kind: "remote_ai",
        quote: activeQuote,
        streaming: true,
        streamDone: false,
      };
      setChatsByKey((prev) => ({
        ...prev,
        [chatKey]: [...(prev[chatKey] ?? []), initialTurn],
      }));

      const patchTurn = (updater: (item: ChatTurn) => ChatTurn) => {
        setChatsByKey((prev) => {
          const list = prev[chatKey];
          if (!list) return prev;
          return {
            ...prev,
            [chatKey]: list.map((item) => (item.id === turnId ? updater(item) : item)),
          };
        });
      };

      void streamReviewAiAsk(
        {
          lessonId: lesson.id,
          questionNumber: question.number,
          assistant: assistant.id,
          query: trimmed,
          quote: activeQuote,
          history,
        },
        {
          onDelta: (chunk) => {
            if (controller.signal.aborted) return;
            patchTurn((item) => ({ ...item, answer: item.answer + chunk }));
          },
          onBlocked: (message) => {
            if (controller.signal.aborted) return;
            patchTurn((item) => ({
              ...item,
              kind: "blocked",
              answer: message,
              refs: [],
              streaming: false,
            }));
          },
          onDone: ({ refs }) => {
            if (controller.signal.aborted) return;
            patchTurn((item) => ({
              ...item,
              refs: refs.length > 0 ? refs : item.refs,
              streaming: false,
            }));
          },
          onError: (_code, message) => {
            if (controller.signal.aborted) return;
            patchTurn((item) => ({
              ...item,
              answer: item.answer ? `${item.answer}\n（${message}）` : message,
              streaming: false,
            }));
          },
        },
        controller.signal,
      )
        .catch((err: unknown) => {
          if (controller.signal.aborted) return;
          if (err instanceof ReviewAiHttpError && err.status === 401) {
            setChatsByKey((prev) => ({
              ...prev,
              [chatKey]: (prev[chatKey] ?? []).filter((item) => item.id !== turnId),
            }));
            setNotice({
              tone: "error",
              message: `登录状态已过期，请重新登录后向${assistant.name}提问`,
              token: Date.now(),
            });
            auth?.openAuthModal();
            return;
          }
          if (err instanceof ReviewAiHttpError && err.status === 429) {
            patchTurn((item) => ({
              ...item,
              kind: "blocked",
              answer: err.message,
              refs: [],
              streaming: false,
            }));
            return;
          }
          // 503（未配置 Key）或网络异常：降级为本篇离线查找
          const fallback = lookupOfflineAnswer(trimmed, lesson, question, sentenceByIndex);
          patchTurn((item) => ({
            ...item,
            kind: "offline_search",
            answer: fallback.answer,
            refs: fallback.refs.length > 0 ? fallback.refs : item.refs,
            streaming: false,
          }));
          if (err instanceof ReviewAiHttpError && err.status === 503) {
            setNotice({
              tone: "success",
              message: "AI 服务暂未配置，已为你切换为本篇离线查找",
              token: Date.now(),
            });
          }
        })
        .finally(() => {
          if (!controller.signal.aborted) {
            setPendingKey((cur) => (cur === chatKey ? null : cur));
          }
        });
    },
    [assistant.id, assistant.name, auth, chatsByKey, isLoggedIn, onAskFreeQuestion, pendingQuote, readyContext],
  );

  const handleResetChat = useCallback(() => {
    if (!currentChatKey) return;
    freeQueryAbortRef.current?.abort();
    setPendingKey((cur) => (cur === currentChatKey ? null : cur));
    setChatsByKey((prev) => ({ ...prev, [currentChatKey]: [] }));
  }, [currentChatKey]);

  const handleTurnStreamDone = useCallback((chatKey: string, turnId: string) => {
    setChatsByKey((prev) => {
      const list = prev[chatKey];
      if (!list) return prev;
      let changed = false;
      const next = list.map((item) => {
        if (item.id === turnId && !item.streamDone) {
          changed = true;
          return { ...item, streamDone: true };
        }
        return item;
      });
      return changed ? { ...prev, [chatKey]: next } : prev;
    });
  }, []);

  const handleCopyTurn = useCallback(
    (turn: ChatTurn) => {
      if (turn.kind === "blocked") return;
      void reportReviewAiFeedback({
        action: "copy",
        turnKey: `${feedbackSessionRef.current}:${turn.id}`,
        lessonId: turn.lessonId,
        questionNumber: turn.questionNumber,
        assistant: assistant.id,
        replyKind: turn.kind,
        quoteText: turn.quote?.text,
        userQuery: turn.question,
        assistantAnswer: turn.answer,
      });
    },
    [assistant.id],
  );

  const handleVoteTurn = useCallback(
    (chatKey: string, turn: ChatTurn, vote: "like" | "dislike") => {
      if (turn.kind === "blocked") return;
      const nextVote: "like" | "dislike" | undefined = turn.feedback === vote ? undefined : vote;
      setChatsByKey((prev) => {
        const list = prev[chatKey];
        if (!list) return prev;
        return {
          ...prev,
          [chatKey]: list.map((item) =>
            item.id === turn.id ? { ...item, feedback: nextVote } : item,
          ),
        };
      });
      void reportReviewAiFeedback({
        action: nextVote ?? "clear",
        turnKey: `${feedbackSessionRef.current}:${turn.id}`,
        lessonId: turn.lessonId,
        questionNumber: turn.questionNumber,
        assistant: assistant.id,
        replyKind: turn.kind,
        quoteText: turn.quote?.text,
        userQuery: turn.question,
        assistantAnswer: turn.answer,
      });
    },
    [assistant.id],
  );

  const handleExplainSentence = useCallback(
    (ref: TranscriptReference) => {
      openDrawer(ref);
    },
    [openDrawer],
  );

  const handleRetry = useCallback(() => {
    clearReviewContentCache(true);
    clearIeltsReviewContentCache();
    setReloadToken((n) => n + 1);
  }, []);

  const readyIelts = loadState.status === "ready" ? loadState.ielts : undefined;

  const notebookCallbacks = useMemo(() => {
    if (!readyContext) return undefined;
    const { lesson, question, sentenceByIndex } = readyContext;
    const numbers = readyIelts ? readyIelts.question.numbers : [question.number];
    const questionSaved = hasSavedPaperQuestion(links, detail.id, numbers);
    const firstEvidence = question.evidence.find((idx) => sentenceByIndex.has(idx));

    const onToggleQuestion = () => {
      const storage = getLearningStorage();
      const next = setSavedPaperQuestion(
        loadNotebookLinks(storage),
        {
          groupId: detail.id,
          bookId: detail.bookId,
          bookNumber: detail.bookNumber,
          test: detail.test,
          part: detail.part,
          questionNumbers: numbers,
          createdAt: formatLocalIso(new Date()),
        },
        !questionSaved,
      );
      if (!saveNotebookLinks(next, storage)) {
        setNotice({ tone: "error", message: copy.notebookWriteFailed, token: Date.now() });
        return;
      }
      setLinks(next);
      setNotice({
        tone: "success",
        message: questionSaved ? copy.notebookRemoved : copy.notebookAdded,
        token: Date.now(),
      });
    };

    const onGoIntensive =
      firstEvidence !== undefined
        ? () => {
            player.stop();
            navigate(`/practice/${detail.bookId}/${lesson.section}?sentence=${firstEvidence}`, {
              state: {
                returnTo: `${location.pathname}?q=${question.number}`,
                returnLabel: copy.practiceReturnToPaper,
              },
            });
          }
        : undefined;

    return { questionSaved, onToggleQuestion, onGoIntensive };
  }, [detail, links, location.pathname, navigate, player, readyContext]);

  const bilingual = language === "both";

  return (
    <main className={s.shell}>
      <header className={s.top}>
        <Button
          variant="nav"
          size="compact"
          onClick={() => {
            player.stop();
            onBackToSummary();
          }}
        >
          {`← ${backSummaryLabel}`}
        </Button>

        {readyContext ? (
          <div className={s.edition}>
            <strong>{readyContext.lesson.edition}</strong>
            <small>{readyContext.lesson.sectionName}</small>
          </div>
        ) : (
          <div className={s.edition}>
            <strong>四六级听力复盘</strong>
            <small>第 {questionNumber} 题</small>
          </div>
        )}

        <div className={s.language}>
          <GlassTabs
            label="原文语言"
            size="sm"
            value={language}
            onChange={(val) => {
              setLanguage(val as "en" | "both");
              if (readyContext) {
                const targetIdx =
                  player.currentSentenceIndex ??
                  readyContext.question.evidence.find((idx) => readyContext.sentenceByIndex.has(idx));
                if (targetIdx !== undefined) {
                  setTarget({ lessonId: readyContext.lesson.id, index: targetIdx, token: Date.now() });
                }
              }
            }}
            options={[
              { value: "en", label: "英文" },
              { value: "both", label: "双语" },
            ]}
          />
        </div>

        <button
          type="button"
          className={s.assistantEntry}
          aria-pressed={drawerMode !== null}
          onClick={() => {
            if (drawerMode !== null) {
              closeDrawer();
            } else {
              openDrawer("chat");
            }
          }}
        >
          <img className={s.entryBuddy} alt="" src={assistant.avatar} />
          <span>{assistant.askLabel}</span>
        </button>
      </header>

      {loadState.status === "loading" ? (
        <div className={s.stateCard}>
          <GlassPopover padding="lg">
            <p className={s.stateTitle}>正在加载第 {questionNumber} 题解析…</p>
          </GlassPopover>
        </div>
      ) : loadState.status === "not_found" ? (
        <div className={s.stateCard}>
          <GlassPopover padding="lg">
            <p className={s.stateTitle}>该题暂未收录新版逐题精讲</p>
            <p className={s.stateDesc}>你可以继续使用原版成绩与复盘视图查看答案和音频。</p>
            <div className={s.stateActions}>
              <Button variant="local" onClick={onFallbackLegacy ?? onBackToSummary}>
                回到原版复盘
              </Button>
            </div>
          </GlassPopover>
        </div>
      ) : loadState.status === "error" ? (
        <div className={s.stateCard}>
          <GlassPopover padding="lg">
            <p className={s.stateTitle}>
              {loadState.code === "corrupt" ? "解析数据暂时异常" : "解析内容加载失败"}
            </p>
            <p className={s.stateDesc}>{loadState.message}</p>
            <div className={s.stateActions}>
              <Button variant="local" onClick={handleRetry}>
                重新加载
              </Button>
              <Button variant="nav" onClick={onFallbackLegacy ?? onBackToSummary}>
                返回原版复盘
              </Button>
            </div>
          </GlassPopover>
        </div>
      ) : (
        <>
          <div className={s.mobileSwitch}>
            <GlassTabs
              size="sm"
              fullWidth
              label="复盘区域"
              value={mobileTab}
              onChange={(val) => {
                const next = val as "question" | "text";
                setMobileTab(next);
                if (next === "text") {
                  const idx =
                    player.currentSentenceIndex ??
                    loadState.context.question.evidence.find((i) =>
                      loadState.context.sentenceByIndex.has(i),
                    );
                  if (idx !== undefined) {
                    setTarget({ lessonId: loadState.context.lesson.id, index: idx, token: Date.now() });
                  }
                }
              }}
              options={[
                { value: "question", label: "逐题解析" },
                { value: "text", label: "完整原文" },
              ]}
            />
          </div>

          <div className={s.workspace} data-panel={drawerMode !== null}>
            <section className={s.pane} data-hidden={mobileTab !== "question"}>
              <GlassPopover padding="none" fill>
                {loadState.ielts ? (
                  <IeltsQuestionPanel
                    lesson={loadState.ielts.lesson}
                    question={loadState.ielts.question}
                    compatQuestion={loadState.context.question}
                    sentenceByIndex={loadState.context.sentenceByIndex}
                    attemptByNumber={attemptByNumber}
                    wrongOnly={wrongOnly}
                    bilingual={bilingual}
                    player={player}
                    assistant={assistant}
                    notebook={notebookCallbacks}
                    onSelectQuestion={handleSelectQuestion}
                    onJumpSentence={handleJumpSentence}
                    onAskAssistant={() => openDrawer("chat")}
                  />
                ) : (
                  <CetQuestionPanel
                    lesson={loadState.context.lesson}
                    question={loadState.context.question}
                    lessonsInGroup={loadState.context.lessonsInGroup}
                    sentenceByIndex={loadState.context.sentenceByIndex}
                    attemptByNumber={attemptByNumber}
                    wrongOnly={wrongOnly}
                    bilingual={bilingual}
                    player={player}
                    assistant={assistant}
                    notebook={notebookCallbacks}
                    onSelectQuestion={handleSelectQuestion}
                    onJumpSentence={handleJumpSentence}
                    onAskAssistant={() => openDrawer("chat")}
                  />
                )}
              </GlassPopover>
            </section>

            <section className={s.pane} data-hidden={mobileTab !== "text"}>
              <GlassPopover padding="none" fill>
                <CetTranscriptPanel
                  lesson={loadState.context.lesson}
                  question={loadState.context.question}
                  sentenceByIndex={loadState.context.sentenceByIndex}
                  bilingual={bilingual}
                  player={player}
                  assistant={assistant}
                  target={target}
                  onJumpSentence={handleJumpSentence}
                  onExplainSentence={handleExplainSentence}
                  onQuoteToChat={handleQuoteToChat}
                  onOpenOverview={() => openDrawer("overview")}
                />
              </GlassPopover>
            </section>

            {drawerMode !== null ? (
              <>
                <button
                  type="button"
                  aria-label="关闭听力搭子面板"
                  className={s.backdrop}
                  onClick={closeDrawer}
                />
                <aside className={s.aside} data-chat={drawerMode === "chat"}>
                  <GlassPopover padding="none" fill>
                    <CetAssistantPanel
                      lesson={loadState.context.lesson}
                      question={loadState.context.question}
                      sentenceByIndex={loadState.context.sentenceByIndex}
                      mode={drawerMode}
                      assistant={assistant}
                      turns={currentTurns}
                      pending={pendingKey === currentChatKey}
                      pendingQuote={pendingQuote}
                      isLoggedIn={isLoggedIn}
                      player={player}
                      composerRef={composerRef}
                      onToggleAssistant={handleToggleAssistant}
                      onChangeMode={setDrawerMode}
                      onClose={closeDrawer}
                      onTriggerGuided={handleTriggerGuided}
                      onSubmitFreeQuery={handleSubmitFreeQuery}
                      onClearPendingQuote={() => setPendingQuote(null)}
                      onRequestLogin={auth ? () => auth.openAuthModal() : undefined}
                      onResetChat={handleResetChat}
                      onTurnStreamDone={(turnId) => handleTurnStreamDone(currentChatKey, turnId)}
                      onCopyTurn={handleCopyTurn}
                      onVoteTurn={(turn, vote) => handleVoteTurn(currentChatKey, turn, vote)}
                      onJumpSentence={handleJumpSentence}
                    />
                  </GlassPopover>
                </aside>
              </>
            ) : null}
          </div>
        </>
      )}

      <Toaster notice={notice} onClose={() => setNotice(null)} />
    </main>
  );
}
