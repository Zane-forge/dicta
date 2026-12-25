import { useMemo, useState } from "react";
import { Button } from "../../components/Button";
import { GlassTabs } from "../../components/GlassTabs";
import { ScrollArea } from "../../components/ScrollArea";
import { copy } from "../../copy";
import { paperAssetUrl } from "../../lib/papers/content";
import type {
  IeltsChoiceQuestion,
  IeltsCompletionQuestion,
  IeltsMapQuestion,
  IeltsMatchingQuestion,
  IeltsReviewLesson,
  IeltsReviewQuestion,
} from "../../lib/papers/ieltsReviewContent";
import type { ReviewOption, ReviewQuestion, ReviewSentence } from "../../lib/papers/reviewContent";
import type { PaperAttemptItem } from "../../lib/papers/storage";
import { ClipButton, LocateButton, SparkIcon } from "../cetReview/Controls";
import type { QuestionNotebookCallbacks } from "../cetReview/CetQuestionPanel";
import { computeCompareClip } from "../cetReview/helpers";
import type { AssistantMeta } from "../cetReview/types";
import type { PassageAudioPlayer } from "../cetReview/usePassageAudioPlayer";
import s from "../cetReview/CetReview.module.css";
import { PaperMapFigure } from "../papers/PaperMapFigure";
import m from "./IeltsQuestionPanel.module.css";

function questionLabel(numbers: readonly number[]): string {
  if (numbers.length === 1) return `第 ${numbers[0]} 题`;
  return `第 ${numbers[0]}–${numbers[numbers.length - 1]} 题`;
}

function kindLabel(q: IeltsReviewQuestion): string {
  if (q.kind === "completion") return "雅思填空";
  if (q.kind === "choice") return q.selectCount > 1 ? `雅思多选 · 选 ${q.selectCount} 项` : "雅思单选";
  if (q.kind === "matching") return q.allowReuse ? "雅思匹配 · 选项可复用" : "雅思匹配";
  return "雅思地图";
}

export function IeltsQuestionPanel({
  lesson,
  question,
  compatQuestion,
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
  lesson: IeltsReviewLesson;
  question: IeltsReviewQuestion;
  compatQuestion: ReviewQuestion;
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

  const primaryNumber = question.numbers[0];
  const attemptItems = useMemo(
    () =>
      question.numbers
        .map((n) => attemptByNumber.get(n))
        .filter((item): item is PaperAttemptItem => item !== undefined),
    [question.numbers, attemptByNumber],
  );

  const visibleQuestions = useMemo(() => {
    if (!wrongOnly) return lesson.questions;
    const filtered = lesson.questions.filter(
      (q) =>
        q.numbers.includes(primaryNumber) ||
        q.numbers.some((n) => {
          const rec = attemptByNumber.get(n);
          return rec ? !rec.correct : false;
        }),
    );
    return filtered.length > 0 ? filtered : lesson.questions;
  }, [lesson.questions, wrongOnly, primaryNumber, attemptByNumber]);

  const compareClip = useMemo(
    () => computeCompareClip(compatQuestion, sentenceByIndex),
    [compatQuestion, sentenceByIndex],
  );

  const allCorrect = attemptItems.length > 0 && attemptItems.every((it) => it.correct);

  function renderStatusBadge() {
    if (question.kind === "choice" && question.selectCount > 1) {
      const pickedKeys = attemptItems
        .map((it) => it.input.trim().toUpperCase())
        .filter(Boolean);
      if (pickedKeys.length === 0) return <span className={s.statusBadgeNeutral}>未作答</span>;
      const correctCount = attemptItems.filter((it) => it.correct).length;
      if (correctCount === question.numbers.length) {
        return <span className={s.statusBadgeCorrect}>我的选择 {pickedKeys.join("、")} · 全对</span>;
      }
      return (
        <span className={s.statusBadgeWrong}>
          我的选择 {pickedKeys.join("、")} · 对 {correctCount}/{question.numbers.length}（正解 {question.answers.join("、")}）
        </span>
      );
    }

    const single = attemptItems[0];
    const picked = single?.input?.trim() ?? "";
    if (!picked) return <span className={s.statusBadgeNeutral}>未作答</span>;
    const expected =
      question.kind === "choice"
        ? question.answers.join(" / ")
        : question.answer;
    if (allCorrect) {
      return <span className={s.statusBadgeCorrect}>我的作答 {picked} · 答对了</span>;
    }
    return (
      <span className={s.statusBadgeWrong}>
        我的作答 {picked} · 误答（正解 {expected}）
      </span>
    );
  }

  function renderCompletionBody(q: IeltsCompletionQuestion) {
    const userText = attemptItems[0]?.input?.trim() ?? "";
    const isCorrect = Boolean(attemptItems[0]?.correct);
    return (
      <>
        {q.heading ? <p className={m.leadPrompt}>{q.heading}</p> : null}
        <p className={m.blankSentence} lang="en">
          {q.before}
          <span className={isCorrect || !userText ? m.blankSlotCorrect : m.blankSlotWrong}>
            {userText && !isCorrect ? <span className={m.blankUserStrike}>{userText}</span> : null}
            <span>{q.answer}</span>
          </span>
          {q.after}
        </p>
        {bilingual ? <p className={s.translation}>{q.promptZh}</p> : null}

        <div className={m.infoBox}>
          <div className={m.infoRow}>
            <span className={m.infoLabel}>标准答案</span>
            <strong lang="en">{q.answer}</strong>
            <span>（{q.answerZh}）</span>
          </div>
          {q.accepted.length > 0 ? (
            <div className={m.infoRow}>
              <span className={m.infoLabel}>可接受变体</span>
              <span lang="en">{q.accepted.join(" / ")}</span>
            </div>
          ) : null}
          <div className={m.infoRow}>
            <span className={m.infoLabel}>词性与拼写</span>
            <span>{q.grammarNote}</span>
          </div>
        </div>

        <p className={s.hint}>
          <b>听题提示</b>
          {q.listen}
        </p>

        {q.distractors.length > 0 ? (
          q.distractors.map((dist, idx) => {
            const firstRef = dist.refs.find((r) => sentenceByIndex.has(r));
            return (
              <div key={`${dist.text}-${idx}`} className={s.reason}>
                <h3 className={s.wrong}>
                  <span>干扰词排除：{dist.text}</span>
                  {firstRef !== undefined ? (
                    <LocateButton className={s.inlineLocate} onClick={() => onJumpSentence(firstRef)} />
                  ) : null}
                </h3>
                <p>{dist.reason}</p>
              </div>
            );
          })
        ) : null}
      </>
    );
  }

  function renderChoiceBody(q: IeltsChoiceQuestion) {
    const answerSet = new Set(q.answers.map((a) => a.trim().toUpperCase()));
    const pickedSet = new Set(
      attemptItems.map((it) => it.input.trim().toUpperCase()).filter(Boolean),
    );
    const mainOptions = q.options.filter(
      (opt) => answerSet.has(opt.key.toUpperCase()) || pickedSet.has(opt.key.toUpperCase()),
    );
    const otherOptions = q.options.filter((opt) => !mainOptions.includes(opt));

    const renderOptReason = (opt: ReviewOption) => {
      const isGood = answerSet.has(opt.key.toUpperCase());
      const firstRef = opt.refs.find((r) => sentenceByIndex.has(r));
      return (
        <div key={opt.key} className={s.reason}>
          <h3 className={isGood ? s.correct : s.wrong}>
            <span>{isGood ? `为什么选 ${opt.key}` : `为什么不选 ${opt.key}`}</span>
            <span className={s.reasonTag}>{opt.tag}</span>
            {firstRef !== undefined ? (
              <LocateButton className={s.inlineLocate} onClick={() => onJumpSentence(firstRef)} />
            ) : null}
          </h3>
          <p>{opt.reason}</p>
        </div>
      );
    };

    return (
      <>
        <h1 lang="en">{q.prompt}</h1>
        {bilingual ? <p className={s.translation}>{q.promptZh}</p> : null}

        <ul className={s.choices} aria-label="题目选项与作答状态">
          {q.options.map((opt) => {
            const key = opt.key.toUpperCase();
            const isGood = answerSet.has(key);
            const isPicked = pickedSet.has(key);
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
          {q.listen}
        </p>

        {mainOptions.map(renderOptReason)}

        {otherOptions.length > 0 ? (
          <details
            className={s.extra}
            open={expandedOthers}
            onToggle={(e) => setExpandedOthers(e.currentTarget.open)}
          >
            <summary>其余选项解析　{otherOptions.map((o) => o.key).join(" / ")}</summary>
            {otherOptions.map(renderOptReason)}
          </details>
        ) : null}
      </>
    );
  }

  function renderMatchingBody(q: IeltsMatchingQuestion) {
    const answerKey = q.answer.trim().toUpperCase();
    return (
      <>
        {q.leadPrompt ? <p className={m.leadPrompt} lang="en">{q.leadPrompt}</p> : null}
        <h1 lang="en">{q.prompt}</h1>
        {bilingual ? <p className={s.translation}>{q.promptZh}</p> : null}

        <div className={m.infoBox}>
          <div className={m.infoRow}>
            <span className={m.infoLabel}>正确匹配</span>
            <strong>
              {q.answer} · <span lang="en">{q.answerText}</span>
            </strong>
          </div>
          <div className={m.infoRow}>
            <span className={m.infoLabel}>中文释义</span>
            <span>{q.answerZh}</span>
          </div>
        </div>

        <p className={s.hint}>
          <b>听题提示</b>
          {q.listen}
        </p>

        {q.optionReasons.map((item) => {
          const isGood = item.key.trim().toUpperCase() === answerKey;
          const firstRef = item.refs.find((r) => sentenceByIndex.has(r));
          const poolText = q.optionPool.find((o) => o.key.toUpperCase() === item.key.toUpperCase())?.text;
          return (
            <div key={item.key} className={s.reason}>
              <h3 className={isGood ? s.correct : s.wrong}>
                <span>
                  {isGood ? `为什么选 ${item.key}` : `为什么不选 ${item.key}`}
                  {poolText ? `（${poolText}）` : ""}
                </span>
                <span className={s.reasonTag}>{item.tag}</span>
                {firstRef !== undefined ? (
                  <LocateButton className={s.inlineLocate} onClick={() => onJumpSentence(firstRef)} />
                ) : null}
              </h3>
              <p>{item.reason}</p>
            </div>
          );
        })}

        <details className={s.extra}>
          <summary>{q.boxTitle ? `完整选项池 · ${q.boxTitle}` : "完整选项池"}</summary>
          <ul className={m.poolList}>
            {q.optionPool.map((opt) => {
              const isGood = opt.key.toUpperCase() === answerKey;
              return (
                <li key={opt.key} className={`${m.poolItem} ${isGood ? m.poolItemCorrect : ""}`}>
                  <b>{opt.key}</b>
                  <span lang="en">{opt.text}</span>
                </li>
              );
            })}
          </ul>
        </details>
      </>
    );
  }

  function renderMapBody(q: IeltsMapQuestion) {
    return (
      <>
        <h1 lang="en">{q.prompt}</h1>
        {bilingual ? <p className={s.translation}>{q.promptZh}</p> : null}

        <div className={m.mapWrap}>
          <PaperMapFigure src={paperAssetUrl(q.image)} title={q.mapTitle ?? q.prompt} compact />
        </div>

        <div className={m.infoBox}>
          <div className={m.infoRow}>
            <span className={m.infoLabel}>正确位置</span>
            <strong>{q.answer}</strong>
            <span>（{q.answerZh}）</span>
          </div>
        </div>

        <div className={m.routeBox}>
          <h3>录音行进路线</h3>
          <p>{q.route}</p>
        </div>

        <p className={s.hint}>
          <b>听题提示</b>
          {q.listen}
        </p>

        {q.distractors.map((dist, idx) => {
          const firstRef = dist.refs.find((r) => sentenceByIndex.has(r));
          return (
            <div key={`${dist.key}-${idx}`} className={s.reason}>
              <h3 className={s.wrong}>
                <span>为什么不是 {dist.key}</span>
                {firstRef !== undefined ? (
                  <LocateButton className={s.inlineLocate} onClick={() => onJumpSentence(firstRef)} />
                ) : null}
              </h3>
              <p>{dist.reason}</p>
            </div>
          );
        })}
      </>
    );
  }

  return (
    <>
      <header className={s.head}>
        <h2>逐题解析</h2>
        <div className={s.qSwitch}>
          <GlassTabs
            size="sm"
            label="切换本组题目"
            value={String(primaryNumber)}
            options={visibleQuestions.map((q) => {
              const recs = q.numbers.map((n) => attemptByNumber.get(n)).filter(Boolean) as PaperAttemptItem[];
              const mark =
                recs.length === 0
                  ? ""
                  : recs.every((r) => r.correct)
                    ? " ✓"
                    : recs.some((r) => r.input.trim())
                      ? " ×"
                      : " ·";
              return { value: String(q.numbers[0]), label: `${questionLabel(q.numbers)}${mark}` };
            })}
            onChange={(value) => onSelectQuestion(Number(value))}
          />
        </div>
      </header>

      <ScrollArea className={s.scroll} resetKey={`${lesson.id}:${primaryNumber}`}>
        <div className={s.question}>
          <span className={m.kindBadge}>{kindLabel(question)}</span>

          <div className={s.statusRow}>
            {renderStatusBadge()}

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
                  <button type="button" className={s.miniLink} onClick={notebook.onGoIntensive}>
                    {`${copy.paperReviewGoIntensive} ›`}
                  </button>
                ) : null}
              </div>
            ) : null}
          </div>

          {question.kind === "completion"
            ? renderCompletionBody(question)
            : question.kind === "choice"
              ? renderChoiceBody(question)
              : question.kind === "matching"
                ? renderMatchingBody(question)
                : renderMapBody(question)}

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
          id={`answer-${lesson.id}-${primaryNumber}`}
          label="重听答案句"
          className={s.glassActionBtn}
          clip={{ begin: question.clip[0], end: question.clip[1] }}
        />
        {compareClip ? (
          <ClipButton
            player={player}
            id={`compare-${lesson.id}-${primaryNumber}`}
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
