import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Button } from "../../components/Button";
import { ScrollArea } from "../../components/ScrollArea";
import type {
  ReviewLesson,
  ReviewQuestion,
  ReviewSentence,
} from "../../lib/papers/reviewContent";
import { CloseIcon } from "../home/icons";
import { formatClock } from "../papers/usePaperAudio";
import {
  ArrowUpIcon,
  BookIcon,
  CheckIcon,
  ChevronDownIcon,
  ClipButton,
  CopyIcon,
  LocateButton,
  PinIcon,
  ResetIcon,
  ThumbDownIcon,
  ThumbUpIcon,
  WaveIcon,
} from "./Controls";
import {
  computePrimaryRef,
  displaySentenceNumber,
  GUIDED_PASSAGE_QUESTION,
  GUIDED_QUESTION_QUESTION,
  sentenceRange,
} from "./helpers";
import type {
  AssistantMeta,
  ChatTurn,
  DrawerMode,
  GuidedPromptType,
  PendingQuote,
  TranscriptReference,
} from "./types";
import type { PassageAudioPlayer } from "./usePassageAudioPlayer";
import s from "./CetReview.module.css";

const CHAR_INTERVAL_MS = 20;

function StreamingTurnReply({
  turn,
  assistantName,
  onProgress,
  onStreamDone,
  renderEvidence,
}: {
  turn: ChatTurn;
  assistantName: string;
  onProgress: () => void;
  onStreamDone: (turnId: string) => void;
  renderEvidence: (animateFadeIn: boolean) => React.ReactNode;
}) {
  const chars = useMemo(() => Array.from(turn.answer), [turn.answer]);
  const reducedMotion =
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  const [visibleCount, setVisibleCount] = useState<number>(() => {
    if (turn.streamDone || reducedMotion) return chars.length;
    return chars.length > 0 ? 1 : 0;
  });
  const [fadeInEvidence, setFadeInEvidence] = useState(false);

  const visibleRef = useRef(visibleCount);
  visibleRef.current = visibleCount;
  const targetLenRef = useRef(chars.length);
  targetLenRef.current = chars.length;
  const streamingRef = useRef(Boolean(turn.streaming));
  streamingRef.current = Boolean(turn.streaming);
  const doneNotifiedRef = useRef(Boolean(turn.streamDone));

  const onProgressRef = useRef(onProgress);
  const onStreamDoneRef = useRef(onStreamDone);
  onProgressRef.current = onProgress;
  onStreamDoneRef.current = onStreamDone;

  useEffect(() => {
    if (turn.streamDone || reducedMotion) {
      setVisibleCount(chars.length);
      if (!turn.streamDone && !turn.streaming && !doneNotifiedRef.current) {
        doneNotifiedRef.current = true;
        onStreamDoneRef.current(turn.id);
      }
      return;
    }

    let frame = 0;
    let lastTick = performance.now();

    function step(now: number) {
      const targetLen = targetLenRef.current;
      const cur = visibleRef.current;
      if (cur < targetLen) {
        const dt = now - lastTick;
        if (dt >= CHAR_INTERVAL_MS) {
          const advance = Math.max(1, Math.floor(dt / CHAR_INTERVAL_MS));
          const nextCount = Math.min(targetLen, cur + advance);
          lastTick = now;
          visibleRef.current = nextCount;
          setVisibleCount(nextCount);
          onProgressRef.current();
        }
        frame = requestAnimationFrame(step);
        return;
      }

      if (streamingRef.current) {
        // 后端 SSE 仍在推送中，等待下一块文本到达
        lastTick = now;
        frame = requestAnimationFrame(step);
        return;
      }

      // 后端已结束且最后一个字也已打完：淡入下方证据块
      if (!doneNotifiedRef.current) {
        doneNotifiedRef.current = true;
        setFadeInEvidence(true);
        onStreamDoneRef.current(turn.id);
        requestAnimationFrame(() => onProgressRef.current());
      }
    }

    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [turn.id, turn.streamDone, turn.streaming, chars.length, reducedMotion]);

  const waitingFirstToken = Boolean(turn.streaming) && chars.length === 0;
  const isTyping = !turn.streamDone && (Boolean(turn.streaming) || visibleCount < chars.length);
  const displayText = isTyping ? chars.slice(0, visibleCount).join("") : turn.answer;
  const paragraphs = displayText
    .split(/\n+/)
    .map((p) => p.trim())
    .filter(Boolean);

  if (waitingFirstToken) {
    return (
      <div className={s.reply}>
        <div className={`${s.balloon} ${s.thinkingBubble}`} role="status" aria-live="polite">
          <span>{assistantName}正在想</span>
          <span className={s.thinkingDots} aria-hidden="true">···</span>
        </div>
      </div>
    );
  }

  return (
    <div className={s.reply}>
      {paragraphs.map((para, idx) => {
        const isLast = idx === paragraphs.length - 1;
        return (
          <div className={s.balloon} key={idx}>
            {idx === 0 && turn.kind === "offline_search" ? (
              <span className={s.offlineTag}>本篇离线查找</span>
            ) : null}
            {para}
            {isTyping && isLast ? <span className={s.typingCursor} aria-hidden="true" /> : null}
          </div>
        );
      })}
      {!isTyping ? renderEvidence(fadeInEvidence) : null}
    </div>
  );
}

export function CetAssistantPanel({
  lesson,
  question,
  sentenceByIndex,
  mode,
  assistant,
  turns,
  pending,
  pendingQuote,
  isLoggedIn,
  player,
  composerRef,
  onToggleAssistant,
  onChangeMode,
  onClose,
  onTriggerGuided,
  onSubmitFreeQuery,
  onClearPendingQuote,
  onRequestLogin,
  onResetChat,
  onTurnStreamDone,
  onCopyTurn,
  onVoteTurn,
  onJumpSentence,
}: {
  lesson: ReviewLesson;
  question: ReviewQuestion;
  sentenceByIndex: ReadonlyMap<number, ReviewSentence>;
  mode: DrawerMode;
  assistant: AssistantMeta;
  turns: readonly ChatTurn[];
  pending: boolean;
  pendingQuote: PendingQuote | null;
  isLoggedIn: boolean;
  player: PassageAudioPlayer;
  composerRef: React.RefObject<HTMLInputElement | null>;
  onToggleAssistant: () => void;
  onChangeMode: (next: DrawerMode) => void;
  onClose: () => void;
  onTriggerGuided: (type: GuidedPromptType) => void;
  onSubmitFreeQuery: (query: string) => void;
  onClearPendingQuote: () => void;
  onRequestLogin?: () => void;
  onResetChat: () => void;
  onTurnStreamDone: (turnId: string) => void;
  onCopyTurn: (turn: ChatTurn) => void;
  onVoteTurn: (turn: ChatTurn, vote: "like" | "dislike") => void;
  onJumpSentence: (sentenceIndex: number) => void;
}) {
  const [draft, setDraft] = useState("");
  const [copiedTurnId, setCopiedTurnId] = useState<string | null>(null);
  const copyTimerRef = useRef<number | null>(null);
  const feedRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
    };
  }, []);

  useLayoutEffect(() => {
    if (mode === "chat" && feedRef.current) {
      feedRef.current.scrollTop = feedRef.current.scrollHeight;
    }
  }, [turns.length, pending, mode, lesson.id, question.number]);

  const passageQA = lesson.guidedQA[0];
  const questionQA = question.guidedQA[0];
  const passageStart = lesson.passageAudio.start;

  function handleCopyClick(turn: ChatTurn) {
    if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(turn.answer).catch(() => {});
    }
    setCopiedTurnId(turn.id);
    if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
    copyTimerRef.current = window.setTimeout(() => setCopiedTurnId((cur) => (cur === turn.id ? null : cur)), 1600);
    onCopyTurn(turn);
  }

  function renderTurnActions(turn: ChatTurn, animateFadeIn: boolean) {
    if (turn.kind === "blocked" || !turn.answer.trim()) return null;
    const copied = copiedTurnId === turn.id;
    const liked = turn.feedback === "like";
    const disliked = turn.feedback === "dislike";
    return (
      <div
        className={animateFadeIn ? `${s.turnActions} ${s.refBlockFadeIn}` : s.turnActions}
        role="group"
        aria-label="回答操作与反馈"
      >
        <button
          type="button"
          className={copied ? s.turnActionBtnActive : s.turnActionBtn}
          title={copied ? "已复制" : "复制回答"}
          aria-label={copied ? "已复制" : "复制回答"}
          onClick={() => handleCopyClick(turn)}
        >
          {copied ? <CheckIcon /> : <CopyIcon />}
        </button>
        <button
          type="button"
          className={liked ? s.turnActionBtnGood : s.turnActionBtn}
          title={liked ? "取消点赞" : "有帮助（点赞）"}
          aria-label={liked ? "取消点赞" : "点赞"}
          aria-pressed={liked}
          onClick={() => onVoteTurn(turn, "like")}
        >
          <ThumbUpIcon />
        </button>
        <button
          type="button"
          className={disliked ? s.turnActionBtnBad : s.turnActionBtn}
          title={disliked ? "取消点踩" : "需改进（点踩）"}
          aria-label={disliked ? "取消点踩" : "点踩"}
          aria-pressed={disliked}
          onClick={() => onVoteTurn(turn, "dislike")}
        >
          <ThumbDownIcon />
        </button>
      </div>
    );
  }

  function renderRefSection(turn: ChatTurn, animateFadeIn: boolean) {
    const validRefs = turn.refs.filter((idx) => sentenceByIndex.has(idx));
    const actionsNode = renderTurnActions(turn, animateFadeIn);
    if (validRefs.length === 0) return actionsNode;

    const primaryIdx = computePrimaryRef(
      validRefs,
      question,
      sentenceByIndex,
      Boolean(turn.isPassageLevel),
    );
    const primarySentence = primaryIdx !== null ? sentenceByIndex.get(primaryIdx) : undefined;
    const primarySeq = primaryIdx !== null ? displaySentenceNumber(lesson, primaryIdx) : null;

    return (
      <>
        {actionsNode}
        <div className={animateFadeIn ? `${s.refBlock} ${s.refBlockFadeIn}` : s.refBlock}>
          {primarySentence && primaryIdx !== null ? (
            <button
              type="button"
              className={s.citationCard}
              onClick={() => onJumpSentence(primaryIdx)}
            >
              <span className={s.citationMeta}>
                <PinIcon />
                原文 · 第 {primarySeq} 句
              </span>
              <span className={s.citationText} lang="en">
                {primarySentence.text}
              </span>
            </button>
          ) : null}

          <div className={s.voiceRow}>
            {validRefs.map((idx) => {
              const line = sentenceByIndex.get(idx);
              if (!line) return null;
              const clipId = `chat-${turn.id}-${idx}`;
              const playing = player.active === clipId;
              const relStart = Math.max(0, line.start - passageStart);
              const seq = displaySentenceNumber(lesson, idx);
              return (
                <button
                  key={idx}
                  type="button"
                  className={s.timeChip}
                  title={line.text}
                  aria-label={`回听第 ${seq} 句`}
                  aria-pressed={playing}
                  onClick={() => player.play(clipId, { begin: line.start, end: line.end })}
                >
                  <svg width="10" height="11" viewBox="0 0 12 12" fill="currentColor" aria-hidden="true">
                    <path d={playing ? "M2 1H5V11H2ZM7 1H10V11H7Z" : "M2 1L11 6L2 11Z"} />
                  </svg>
                  {formatClock(Math.round(relStart))}
                </button>
              );
            })}
            {primaryIdx !== null ? (
              <button
                type="button"
                className={s.toLineBtn}
                onClick={() => onJumpSentence(primaryIdx)}
              >
                <PinIcon />
                定位
              </button>
            ) : null}
          </div>
        </div>
      </>
    );
  }

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const text = draft.trim();
    if (!text || pending) return;
    setDraft("");
    onSubmitFreeQuery(text);
  }

  // 子视图：文章导读
  if (mode === "overview") {
    return (
      <div className={s.drawerShell}>
        <header className={s.chatHead}>
          <button type="button" className={s.backChatBtn} onClick={() => onChangeMode("chat")}>
            ← {assistant.backLabel}
          </button>
          <span className={s.spacer} />
          <button type="button" className={s.iconBtn} aria-label="收起侧栏" onClick={onClose}>
            <CloseIcon />
          </button>
        </header>
        <ScrollArea className={s.scroll} resetKey={`overview-${lesson.id}`}>
          <div className={s.studyBody}>
            <h2 className={s.studyTitle}>{lesson.titleZh}</h2>
            <small className={s.studySubTitle} lang="en">
              {lesson.titleEn}
            </small>

            <h3>内容概括</h3>
            <p>{lesson.summary}</p>

            <h3>篇章结构</h3>
            {lesson.structure.map((part) => {
              const clip = sentenceRange(sentenceByIndex, part.start, part.end);
              return (
                <div key={`${part.start}-${part.label}`} className={s.pair}>
                  {clip ? (
                    <ClipButton
                      player={player}
                      id={`part-${lesson.id}-${part.start}`}
                      clip={clip}
                      label={part.label}
                      className={s.softBtn}
                    />
                  ) : (
                    <b>{part.label}</b>
                  )}
                  <p>{part.detail}</p>
                </div>
              );
            })}

            <h3>听辨难点</h3>
            <p>{lesson.difficulty}</p>

            <h3>核心表达</h3>
            <div className={s.phraseList}>
              {lesson.sentences.map((line) => (
                <button
                  key={line.index}
                  type="button"
                  className={s.phraseRow}
                  onClick={() => onChangeMode({ lessonId: lesson.id, index: line.index })}
                >
                  <b lang="en">{line.phrase}</b>
                  <span>{line.meaning}</span>
                </button>
              ))}
            </div>
          </div>
        </ScrollArea>
      </div>
    );
  }

  // 子视图：单句精讲 / 划词引用
  if (typeof mode === "object") {
    const ref: TranscriptReference = mode;
    const line = sentenceByIndex.get(ref.index);
    const seq = displaySentenceNumber(lesson, ref.index);
    const marks = question.marks.filter((m) => m.index === ref.index);
    const relStart = line ? Math.max(0, line.start - passageStart) : 0;

    return (
      <div className={s.drawerShell}>
        <header className={s.chatHead}>
          <button type="button" className={s.backChatBtn} onClick={() => onChangeMode("chat")}>
            ← {assistant.backLabel}
          </button>
          <span className={s.spacer} />
          <button type="button" className={s.iconBtn} aria-label="收起侧栏" onClick={onClose}>
            <CloseIcon />
          </button>
        </header>
        <ScrollArea className={s.scroll} resetKey={`ref-${lesson.id}-${ref.index}-${ref.text ?? ""}`}>
          <div className={s.studyBody}>
            {line ? (
              <>
                <div className={s.citationCardStatic}>
                  <span className={s.citationMeta}>
                    第 {seq} 句 · {ref.text ? "划词引用" : "逐句精讲"}
                  </span>
                  <p lang="en">{ref.text || line.text}</p>
                </div>
                {ref.text ? (
                  <p className={s.fullEnLine} lang="en">
                    {line.text}
                  </p>
                ) : null}
                <p>{line.zh}</p>
                <div className={s.voiceRow}>
                  <ClipButton
                    player={player}
                    id={`detail-${lesson.id}-${line.index}`}
                    clip={{ begin: line.start, end: line.end }}
                    label={`回听 ${formatClock(Math.round(relStart))}`}
                    className={s.softBtn}
                  />
                  <LocateButton label="定位原文" onClick={() => onJumpSentence(line.index)} />
                </div>

                {marks.length > 0 ? (
                  <>
                    <h3>本题线索</h3>
                    {marks.map((m) => (
                      <div className={s.pair} key={`${m.index}-${m.quote}`}>
                        <b lang="en">{m.quote}</b>
                        <p>{m.reason}</p>
                      </div>
                    ))}
                  </>
                ) : null}

                <h3>核心表达</h3>
                <p>
                  <b lang="en">{line.phrase}</b>　{line.meaning}
                </p>

                <h3>句子拆解</h3>
                <p>{line.grammar}</p>

                <h3>回听要点</h3>
                <p>{line.listening}</p>

                {ref.text ? (
                  <div className={s.quoteAskWrap}>
                    <Button
                      plain
                      size="compact"
                      className={s.glassActionBtn}
                      onClick={() => {
                        onChangeMode("chat");
                        onSubmitFreeQuery(ref.text!);
                      }}
                    >
                      把「{ref.text}」发给{assistant.name}查找
                    </Button>
                  </div>
                ) : null}
              </>
            ) : (
              <p>当前句不在本篇原文中。</p>
            )}
          </div>
        </ScrollArea>
      </div>
    );
  }

  // 主视图：卷卷 / 波波对话工作台
  return (
    <div className={s.chatShell}>
      <header className={s.chatHead}>
        <button
          type="button"
          className={s.switchFriend}
          title="切换听力搭子"
          aria-label={`当前听力搭子：${assistant.name}，点击切换`}
          onClick={onToggleAssistant}
        >
          <img className={s.buddy} alt="" src={assistant.avatar} />
          <strong>{assistant.name}</strong>
          <ChevronDownIcon />
        </button>
        <span className={s.chatContext}>第 {question.number} 题</span>
        <span className={s.spacer} />
        <button
          type="button"
          className={s.iconBtn}
          title="清空本题对话"
          aria-label="清空本题对话"
          onClick={onResetChat}
        >
          <ResetIcon />
        </button>
        <button
          type="button"
          className={s.iconBtn}
          title="收起对话"
          aria-label="收起对话"
          onClick={onClose}
        >
          <CloseIcon />
        </button>
      </header>

      <div className={s.feed} ref={feedRef} role="log" aria-label={`和${assistant.name}的对话`}>
        {turns.length === 0 ? (
          <div className={s.hello}>
            <img className={s.helloBuddy} alt="" src={assistant.avatar} />
            <h3>我是{assistant.name}</h3>
            <p>{assistant.greeting}</p>
          </div>
        ) : (
          <div className={s.incoming}>
            <img className={s.buddySm} alt="" src={assistant.avatar} />
            <div className={s.reply}>
              <div className={s.balloon}>{assistant.greeting}</div>
            </div>
          </div>
        )}

        {turns.map((turn) => (
          <Fragment key={turn.id}>
            <div className={s.outgoing} aria-label="我">
              <div className={s.balloon}>
                {turn.quote ? (
                  <div className={s.outgoingQuote}>
                    <span className={s.outgoingQuoteMeta}>
                      引用 · 第 {displaySentenceNumber(lesson, turn.quote.sentenceIndex)} 句
                    </span>
                    <span lang="en">“{turn.quote.text}”</span>
                  </div>
                ) : null}
                <div>{turn.question}</div>
              </div>
            </div>
            <div className={s.incoming} aria-label={assistant.name}>
              <img className={s.buddySm} alt="" src={assistant.avatar} />
              <StreamingTurnReply
                turn={turn}
                assistantName={assistant.name}
                onProgress={() => {
                  if (feedRef.current) {
                    feedRef.current.scrollTop = feedRef.current.scrollHeight;
                  }
                }}
                onStreamDone={onTurnStreamDone}
                renderEvidence={(animateFadeIn) => renderRefSection(turn, animateFadeIn)}
              />
            </div>
          </Fragment>
        ))}

        {pending && !turns.some((item) => item.streaming) ? (
          <div className={s.incoming} aria-label={`${assistant.name}正在想`}>
            <img className={s.buddySm} alt="" src={assistant.avatar} />
            <div className={s.reply}>
              <div className={`${s.balloon} ${s.thinkingBubble}`} role="status" aria-live="polite">
                <span>{assistant.name}正在想</span>
                <span className={s.thinkingDots} aria-hidden="true">···</span>
              </div>
            </div>
          </div>
        ) : null}
      </div>

      <div className={s.compose}>
        <div className={s.suggestions} role="group" aria-label="固定引导问题">
          <button
            type="button"
            className={s.suggestionPill}
            disabled={!passageQA}
            onClick={() => onTriggerGuided("passage")}
          >
            <BookIcon />
            <span>{passageQA?.question ?? GUIDED_PASSAGE_QUESTION}</span>
          </button>
          <button
            type="button"
            className={s.suggestionPill}
            disabled={!questionQA}
            onClick={() => onTriggerGuided("question")}
          >
            <WaveIcon />
            <span>{questionQA?.question ?? GUIDED_QUESTION_QUESTION}</span>
          </button>
        </div>

        {pendingQuote && pendingQuote.lessonId === lesson.id ? (
          <div className={s.pendingQuoteCard} role="region" aria-label="已引用的原文片段">
            <div className={s.pendingQuoteBody}>
              <span className={s.pendingQuoteMeta}>
                引用 · 第 {displaySentenceNumber(lesson, pendingQuote.sentenceIndex)} 句
              </span>
              <p className={s.pendingQuoteText} lang="en">
                “{pendingQuote.text}”
              </p>
            </div>
            <button
              type="button"
              className={s.pendingQuoteClose}
              aria-label="移除引用"
              onClick={onClearPendingQuote}
            >
              <CloseIcon />
            </button>
          </div>
        ) : null}

        {!isLoggedIn ? (
          <div className={s.loginHintBar}>
            <span>自由追问需登录后使用（上方两个快捷讲解可直接体验）</span>
            {onRequestLogin ? (
              <button type="button" className={s.loginHintBtn} onClick={onRequestLogin}>
                去登录
              </button>
            ) : null}
          </div>
        ) : null}

        <form className={s.composeForm} onSubmit={handleSubmit}>
          <input
            ref={composerRef}
            type="text"
            value={draft}
            maxLength={300}
            onChange={(e) => setDraft(e.target.value)}
            placeholder={
              pendingQuote && pendingQuote.lessonId === lesson.id
                ? `针对这段划词问${assistant.name}…`
                : assistant.placeholder
            }
            aria-label={assistant.placeholder}
          />
          <button
            type="submit"
            className={s.sendBtn}
            disabled={!draft.trim() || pending}
            aria-label="发送"
          >
            <ArrowUpIcon />
          </button>
        </form>
      </div>
    </div>
  );
}
