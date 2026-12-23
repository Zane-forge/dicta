import { useEffect, useRef, useState } from "react";
import { Button } from "../../components/Button";
import { GlassDropdownMenu } from "../../components/GlassDropdownMenu";
import { ScrollArea } from "../../components/ScrollArea";
import { PLAYBACK_RATES } from "../../config";
import type {
  ReviewLesson,
  ReviewQuestion,
  ReviewSentence,
} from "../../lib/papers/reviewContent";
import { formatClock } from "../papers/usePaperAudio";
import { PlayIcon } from "../home/icons";
import { PauseIcon } from "../practice/icons";
import { ClipButton, LocateButton, SparkIcon } from "./Controls";
import { annotateSentence, displaySentenceNumber } from "./helpers";
import type { AssistantMeta, PendingQuote, TranscriptReference } from "./types";
import type { PassageAudioPlayer } from "./usePassageAudioPlayer";
import s from "./CetReview.module.css";

export function CetTranscriptPanel({
  lesson,
  question,
  sentenceByIndex,
  bilingual,
  player,
  assistant,
  target,
  onJumpSentence,
  onExplainSentence,
  onQuoteToChat,
  onOpenOverview,
}: {
  lesson: ReviewLesson;
  question: ReviewQuestion;
  sentenceByIndex: ReadonlyMap<number, ReviewSentence>;
  bilingual: boolean;
  player: PassageAudioPlayer;
  assistant: AssistantMeta;
  target: { lessonId: string; index: number; token: number } | null;
  onJumpSentence: (sentenceIndex: number) => void;
  onExplainSentence: (ref: TranscriptReference) => void;
  onQuoteToChat: (quote: PendingQuote) => void;
  onOpenOverview: () => void;
}) {
  const [selection, setSelection] = useState<TranscriptReference | null>(null);
  const bodyRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setSelection(null);
  }, [lesson.id, question.number]);

  useEffect(() => {
    function readSelection() {
      const sel = window.getSelection();
      const text = sel?.toString().trim();
      const container = sel?.anchorNode?.parentElement?.closest<HTMLElement>("[data-sentence-index]");
      if (
        !container ||
        !bodyRef.current?.contains(container) ||
        !text ||
        !container.contains(sel?.focusNode ?? null)
      ) {
        setSelection(null);
        return;
      }
      const idx = Number(container.dataset.sentenceIndex);
      if (!Number.isInteger(idx) || !sentenceByIndex.has(idx)) {
        setSelection(null);
        return;
      }
      setSelection({ lessonId: lesson.id, index: idx, text });
    }
    document.addEventListener("selectionchange", readSelection);
    return () => document.removeEventListener("selectionchange", readSelection);
  }, [lesson.id, sentenceByIndex]);

  useEffect(() => {
    if (!target || target.lessonId !== lesson.id) return;
    const node = bodyRef.current?.querySelector<HTMLElement>(`[data-sentence-row="${target.index}"]`);
    if (!node) return;
    node.scrollIntoView({ block: "center", behavior: "smooth" });
    if (typeof node.animate === "function" && !matchMedia("(prefers-reduced-motion: reduce)").matches) {
      node.animate(
        [{ boxShadow: "inset 0 0 0 2px var(--cr-focus)" }, { boxShadow: "none" }],
        { duration: 1100 },
      );
    }
  }, [target, lesson.id]);

  useEffect(() => {
    if (!player.follow || player.currentSentenceIndex === undefined) return;
    const node = bodyRef.current?.querySelector<HTMLElement>(
      `[data-sentence-row="${player.currentSentenceIndex}"]`,
    );
    node?.scrollIntoView({ block: "nearest" });
  }, [player.currentSentenceIndex, player.follow]);

  const firstEvidence = question.evidence.find((idx) => sentenceByIndex.has(idx));
  const passageStart = lesson.passageAudio.start;

  return (
    <>
      <header className={s.head}>
        <h2>
          完整原文 <small>共 {lesson.sentences.length} 句</small>
        </h2>
        <div className={s.legend} aria-hidden="true">
          <small className={s.legendHit}>答案句</small>
          <small className={s.legendTrap}>干扰线索</small>
        </div>
        <Button plain size="compact" className={s.softBtn} onClick={onOpenOverview}>
          文章导读
        </Button>
        {firstEvidence !== undefined ? (
          <LocateButton label="答案句" onClick={() => onJumpSentence(firstEvidence)} />
        ) : null}
      </header>

      <ScrollArea className={s.scroll} resetKey={lesson.id}>
        <div
          className={s.article}
          ref={bodyRef}
          onWheel={() => {
            if (player.active) player.setFollow(false);
          }}
          onTouchMove={() => {
            if (player.active) player.setFollow(false);
          }}
        >
          {lesson.sentences.map((line) => {
            const idx = line.index;
            const lineMarks = question.marks.filter((m) => m.index === idx);
            const isEvidence = question.evidence.includes(idx);
            const hasTrap = lineMarks.some((m) => m.role === "trap");
            const hasTurn = lineMarks.some((m) => m.role === "turn");
            const isLive = player.currentSentenceIndex === idx;
            const relStart = Math.max(0, line.start - passageStart);
            const seqNo = displaySentenceNumber(lesson, idx);

            return (
              <article
                key={idx}
                className={s.sentence}
                data-sentence-row={idx}
                data-hit={isEvidence}
                data-live={isLive}
              >
                <div className={s.timeCol}>
                  <ClipButton
                    player={player}
                    id={`line-${lesson.id}-${idx}`}
                    clip={{ begin: line.start, end: line.end }}
                    label={formatClock(Math.round(relStart))}
                    ariaLabel={`播放第 ${seqNo} 句`}
                    className={s.stampBtn}
                  />
                  {isEvidence ? (
                    <strong className={s.badgeHit}>答案句</strong>
                  ) : hasTrap ? (
                    <strong className={s.wrong}>干扰线索</strong>
                  ) : hasTurn ? (
                    <strong className={s.correct}>转折</strong>
                  ) : null}
                </div>

                <div className={s.sentenceBody}>
                  <p data-sentence-index={idx} lang="en">
                    {annotateSentence(line.text, lineMarks).map(({ text, mark }, pieceIdx) =>
                      mark ? (
                        <span key={pieceIdx} data-role={mark.role} title={mark.reason}>
                          {text}
                        </span>
                      ) : (
                        text
                      ),
                    )}
                  </p>
                  {bilingual ? <p className={s.translation}>{line.zh}</p> : null}
                </div>

                <div className={s.detailCol}>
                  <Button
                    plain
                    size="compact"
                    aria-label={`查看第 ${seqNo} 句精讲`}
                    className={s.stampBtn}
                    onClick={() => onExplainSentence({ lessonId: lesson.id, index: idx })}
                  >
                    <SparkIcon />
                  </Button>
                </div>

                {selection && selection.lessonId === lesson.id && selection.index === idx ? (
                  <div className={s.floatingQuote} onMouseDown={(e) => e.preventDefault()}>
                    <Button
                      size="compact"
                      plain
                      className={s.glassActionBtn}
                      icon={<SparkIcon />}
                      onClick={() => {
                        if (selection.text) {
                          onQuoteToChat({
                            lessonId: lesson.id,
                            sentenceIndex: selection.index,
                            text: selection.text,
                          });
                        } else {
                          onExplainSentence(selection);
                        }
                        window.getSelection()?.removeAllRanges();
                        setSelection(null);
                      }}
                    >
                      {assistant.askLabel}
                    </Button>
                  </div>
                ) : null}
              </article>
            );
          })}
        </div>
      </ScrollArea>

      <footer className={s.foot}>
        <Button
          plain
          className={s.glassActionBtn}
          size="compact"
          icon={player.active ? <PauseIcon /> : <PlayIcon />}
          onClick={player.toggleFull}
        >
          {player.active ? "暂停" : player.error ? "重试播放" : player.resume ? "继续播放" : "播放全文"}
        </Button>

        <GlassDropdownMenu
          align="start"
          side="top"
          label={`${player.rate}×`}
          ariaLabel="播放速度"
          value={String(player.rate)}
          onSelect={(value) => player.setPlaybackRate(Number(value))}
          items={PLAYBACK_RATES.map((r) => ({
            label: `${r}×`,
            value: String(r),
            selected: r === player.rate,
          }))}
        />

        <input
          type="range"
          className={s.scrubber}
          min={0}
          max={player.passageDuration}
          step="0.05"
          value={player.relativeTime}
          aria-label="本篇播放进度"
          onChange={(e) => player.seekRelative(Number(e.target.value))}
        />

        <small className={s.clockText}>
          {formatClock(player.relativeTime)} / {formatClock(Math.ceil(player.passageDuration))}
        </small>

        {player.error ? (
          <small className={s.audioError} role="alert">
            音频暂时无法播放
          </small>
        ) : null}

        {!player.follow && player.active ? (
          <Button plain className={s.softBtn} size="compact" onClick={() => player.setFollow(true)}>
            跟随播放
          </Button>
        ) : null}
      </footer>
    </>
  );
}
