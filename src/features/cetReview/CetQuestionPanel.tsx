import { useMemo, useState } from "react";
import { Button } from "../../components/Button";
import { GlassTabs } from "../../components/GlassTabs";
import { ScrollArea } from "../../components/ScrollArea";
import { copy } from "../../copy";
import type {
  ReviewIndexEntry,
  ReviewLesson,
  ReviewOption,
  ReviewQuestion,
  ReviewSentence,
} from "../../lib/papers/reviewContent";
import type { PaperAttemptItem } from "../../lib/papers/storage";
import { ClipButton, LocateButton, SparkIcon } from "./Controls";
import { computeCompareClip } from "./helpers";
import type { AssistantMeta } from "./types";
import type { PassageAudioPlayer } from "./usePassageAudioPlayer";
import s from "./CetReview.module.css";

export interface QuestionNotebookCallbacks {
  questionSaved: boolean;
  onToggleQuestion: () => void;
  onGoIntensive?: () => void;
}

export function CetQuestionPanel({
  lesson,
  question,
  lessonsInGroup,
  sentenceByIndex,
  attemptByNumber,
  wrongOnly,
  bilingual,
  player,
  assistant,
  notebook,
  onSelectQuestion,
  onJumpSentence,
  onAskAssistant,
}: {
  lesson: ReviewLesson;
  question: ReviewQuestion;
  lessonsInGroup: readonly ReviewIndexEntry[];
  sentenceByIndex: ReadonlyMap<number, ReviewSentence>;
  attemptByNumber: ReadonlyMap<number, PaperAttemptItem>;
  wrongOnly: boolean;
  bilingual: boolean;
  player: PassageAudioPlayer;
  assistant: AssistantMeta;
  notebook?: QuestionNotebookCallbacks;
  onSelectQuestion: (questionNumber: number) => void;
  onJumpSentence: (sentenceIndex: number) => void;
  onAskAssistant: () => void;
}) {
  const [expandedOthers, setExpandedOthers] = useState(false);

  const attemptItem = attemptByNumber.get(question.number);
  const picked = attemptItem?.input?.trim().toUpperCase() ?? "";
  const isUnanswered = picked.length === 0;
  const answerKey = question.answer.trim().toUpperCase();
  const isCorrect = !isUnanswered && (attemptItem ? attemptItem.correct : picked === answerKey);

  const goodOption =
    question.options.find((opt) => opt.key.trim().toUpperCase() === answerKey) ?? question.options[0];
  const wrongPickedOption =
    !isUnanswered && picked !== goodOption.key
      ? question.options.find((opt) => opt.key === picked)
      : undefined;

  const mainOptions: ReviewOption[] = wrongPickedOption ? [goodOption, wrongPickedOption] : [goodOption];
  const otherOptions: ReviewOption[] = question.options.filter(
    (opt) => opt.key !== goodOption.key && opt.key !== wrongPickedOption?.key,
  );

  const compareClip = useMemo(
    () => computeCompareClip(question, sentenceByIndex),
    [question, sentenceByIndex],
  );

  // 同题组所有题号（支持跨篇切换）；仅看错题时保留错题或当前题
  const groupQuestionItems = useMemo(() => {
    const items: Array<{ number: number; lessonId: string; isWrong: boolean }> = [];
    for (const entry of lessonsInGroup) {
      for (const num of entry.questionNumbers) {
        const rec = attemptByNumber.get(num);
        const isWrong = rec ? !rec.correct : false;
        items.push({ number: num, lessonId: entry.id, isWrong });
      }
    }
    if (!wrongOnly) return items;
    const filtered = items.filter((it) => it.isWrong || it.number === question.number);
    return filtered.length > 0 ? filtered : items;
  }, [lessonsInGroup, attemptByNumber, wrongOnly, question.number]);

  const hasMultiplePassages = lessonsInGroup.length > 1;
  const passageTabs = useMemo(
    () =>
      lessonsInGroup.map((entry, idx) => {
        const first = entry.questionNumbers[0];
        const last = entry.questionNumbers[entry.questionNumbers.length - 1];
        const range = first === last ? `Q${first}` : `Q${first}–${last}`;
        return {
          value: entry.id,
          label: `第 ${idx + 1} 篇 · ${range}`,
          firstQuestion: first,
        };
      }),
    [lessonsInGroup],
  );

  const currentLessonNumbers = useMemo(() => {
    const nums = lesson.questions.map((item) => item.number);
    if (!wrongOnly) return nums;
    const filtered = nums.filter((num) => {
      const rec = attemptByNumber.get(num);
      return (rec ? !rec.correct : false) || num === question.number;
    });
    return filtered.length > 0 ? filtered : nums;
  }, [lesson.questions, wrongOnly, attemptByNumber, question.number]);

  function renderOptionReason(opt: ReviewOption) {
    const isGood = opt.key === goodOption.key;
    const firstValidRef = opt.refs.find((idx) => sentenceByIndex.has(idx));
    return (
      <div key={opt.key} className={s.reason}>
        <h3 className={isGood ? s.correct : s.wrong}>
          <span>{isGood ? `为什么选 ${opt.key}` : `为什么不选 ${opt.key}`}</span>
          <span className={s.reasonTag}>{opt.tag}</span>
          {firstValidRef !== undefined ? (
            <LocateButton className={s.inlineLocate} onClick={() => onJumpSentence(firstValidRef)} />
          ) : null}
        </h3>
        <p>{opt.reason}</p>
      </div>
    );
  }

  return (
    <>
      <header className={s.head}>
        <h2>逐题解析</h2>
        <div className={s.qSwitch}>
          <GlassTabs
            size="sm"
            label="切换本篇题目"
            value={String(question.number)}
            options={currentLessonNumbers.map((num) => {
              const rec = attemptByNumber.get(num);
              const mark = !rec ? "" : rec.correct ? " ✓" : rec.input ? " ×" : " ·";
              return { value: String(num), label: `第 ${num} 题${mark}` };
            })}
            onChange={(value) => onSelectQuestion(Number(value))}
          />
        </div>
      </header>

      {hasMultiplePassages ? (
        <div className={s.passageNav} role="navigation" aria-label="同题组篇章切换">
          {passageTabs.map((tab) => {
            const active = tab.value === lesson.id;
            const targetQuestion =
              groupQuestionItems.find((item) => item.lessonId === tab.value)?.number ?? tab.firstQuestion;
            return (
              <button
                key={tab.value}
                type="button"
                className={active ? s.passagePillActive : s.passagePill}
                aria-current={active ? "page" : undefined}
                onClick={() => {
                  if (!active && targetQuestion !== undefined) {
                    onSelectQuestion(targetQuestion);
                  }
                }}
              >
                {tab.label}
              </button>
            );
          })}
        </div>
      ) : null}

      <ScrollArea className={s.scroll} resetKey={`${lesson.id}:${question.number}`}>
        <div className={s.question}>
          <h1 lang="en">{question.prompt}</h1>
          {bilingual ? <p className={s.translation}>{question.promptZh}</p> : null}

          <div className={s.statusRow}>
            <span
              className={
                isUnanswered
                  ? s.statusBadgeNeutral
                  : isCorrect
                    ? s.statusBadgeCorrect
                    : s.statusBadgeWrong
              }
            >
              {isUnanswered
                ? "未作答"
                : isCorrect
                  ? `我的选择 ${picked} · 答对了`
                  : `我的选择 ${picked} · 误选（正解 ${goodOption.key}）`}
            </span>

            {notebook ? (
              <div className={s.notebookMini}>
                <button
                  type="button"
                  className={notebook.questionSaved ? s.miniLinkActive : s.miniLink}
                  aria-pressed={notebook.questionSaved}
                  onClick={notebook.onToggleQuestion}
                >
                  {notebook.questionSaved ? copy.notebookSavedQuestion : copy.notebookSaveQuestion}
                </button>
                {notebook.onGoIntensive ? (
                  <button
                    type="button"
                    className={s.miniLink}
                    onClick={notebook.onGoIntensive}
                  >
                    {`${copy.paperReviewGoIntensive} ›`}
                  </button>
                ) : null}
              </div>
            ) : null}
          </div>

          <ul className={s.choices} aria-label="题目选项与作答状态">
            {question.options.map((opt) => {
              const isGood = opt.key === goodOption.key;
              const isPicked = !isUnanswered && opt.key === picked;
              const tone = isGood ? s.choiceCorrect : isPicked ? s.choiceWrong : "";
              return (
                <li key={opt.key} className={`${s.choiceItem} ${tone}`}>
                  <b>{opt.key}</b>
                  <span lang="en">
                    {opt.text}
                    {bilingual ? <small lang="zh-CN">{opt.zh}</small> : null}
                  </span>
                  {isGood ? (
                    <strong className={s.correct}>{isPicked ? "✓ 选对了" : "✓ 正解"}</strong>
                  ) : isPicked ? (
                    <strong className={s.wrong}>× 误选</strong>
                  ) : null}
                </li>
              );
            })}
          </ul>

          <p className={s.hint}>
            <b>听题提示</b>
            {question.listen}
          </p>

          {mainOptions.map(renderOptionReason)}

          {otherOptions.length > 0 ? (
            <details
              className={s.extra}
              open={expandedOthers}
              onToggle={(e) => setExpandedOthers(e.currentTarget.open)}
            >
              <summary>其余选项解析　{otherOptions.map((o) => o.key).join(" / ")}</summary>
              {otherOptions.map(renderOptionReason)}
            </details>
          ) : null}

          <details className={s.extra}>
            <summary>解题思路与同义替换</summary>
            <p className={s.strategyText}>{question.strategy}</p>
            {question.pairs.length > 0 ? (
              <div className={s.pairList}>
                {question.pairs.map((pair, idx) => {
                  const canJump = sentenceByIndex.has(pair.index);
                  return (
                    <div className={s.pair} key={`${pair.index}-${pair.phrase}-${idx}`}>
                      <b>
                        {pair.phrase} → {pair.equivalent}
                      </b>
                      <p>
                        {pair.note}
                        {canJump ? (
                          <LocateButton
                            className={s.inlineLocate}
                            label="定位"
                            onClick={() => onJumpSentence(pair.index)}
                          />
                        ) : null}
                      </p>
                    </div>
                  );
                })}
              </div>
            ) : null}
          </details>
        </div>
      </ScrollArea>

      <footer className={s.foot}>
        <ClipButton
          player={player}
          id={`answer-${lesson.id}-${question.number}`}
          label="重听答案句"
          className={s.glassActionBtn}
          clip={{ begin: question.clip[0], end: question.clip[1] }}
        />
        {compareClip ? (
          <ClipButton
            player={player}
            id={`compare-${lesson.id}-${question.number}`}
            label="对照听"
            className={s.glassActionBtn}
            clip={compareClip}
          />
        ) : null}
        <Button
          size="compact"
          plain
          className={`${s.glassActionBtn} ${s.footAskBtn}`}
          icon={<SparkIcon />}
          onClick={onAskAssistant}
        >
          {assistant.askLabel}
        </Button>
      </footer>
    </>
  );
}
