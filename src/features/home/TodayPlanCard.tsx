import { AssistantSpeechText } from "../../components/AssistantSpeechText";
import { Button } from "../../components/Button";
import { GlassDropdownMenu, type GlassMenuEntry } from "../../components/GlassDropdownMenu";
import { GlassPopover } from "../../components/GlassPopover";
import { ProgressBar } from "../../components/ProgressBar";
import { ASSISTANT_CHARACTER_ASSETS } from "../../config";
import { copy, fillTemplate, historyPieceHeading } from "../../copy";
import {
  getAutoGreeting,
  getExamCountdown,
  getManualEncouragement,
  type PlanMode,
  type PlanTaskId,
  type PracticeCardData,
} from "../../lib/plan";
import type { AssistantCharacter } from "../../lib/preferences";
import type { ExamId } from "../../lib/exam";
import type { HomeCard } from "./sectionState";
import { PlayIcon } from "./icons";
import styles from "./TodayPlanCard.module.css";

function CompanionAvatar({
  character,
  onToggle,
}: {
  character: AssistantCharacter;
  onToggle?: () => void;
}) {
  const name = character === "bobo" ? copy.assistantNameBobo : copy.assistantNameJuanjuan;
  const img = (
    <img
      key={character}
      src={ASSISTANT_CHARACTER_ASSETS[character]}
      alt={name}
      className={styles.avatarImg}
      draggable={false}
    />
  );

  if (onToggle) {
    return (
      <button
        type="button"
        className={`${styles.avatar} ${styles.avatarInteractive}`}
        aria-label={`${name}，${copy.assistantSwitchAria}`}
        onClick={onToggle}
      >
        {img}
      </button>
    );
  }

  return <span className={styles.avatar}>{img}</span>;
}

function CheckIcon() {
  return (
    <svg viewBox="0 0 16 16" className={styles.checkIcon} aria-hidden focusable="false">
      <path
        d="M3.5 8.2 6.5 11.2 12.5 5.2"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.9"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export interface TodayPlanCardProps {
  exam: ExamId;
  character?: AssistantCharacter;
  onToggleCharacter?: () => void;
  mode: PlanMode;
  onModeChange: (mode: PlanMode) => void;
  data: PracticeCardData;
  continueCard: HomeCard | null;
  starterCard: HomeCard | null;
  onContinue: (card: HomeCard) => void;
  onStartStarter: (card: HomeCard) => void;
  onOpenReviewWords: () => void;
  onStartDailyMaterial: () => void;
  onStartReplayReal: (card: HomeCard) => void;
  onSwapReplay: () => void;
  onSkipTask: (id: PlanTaskId) => void;
  onRestoreTask: (id: PlanTaskId) => void;
}

export function TodayPlanCard({
  exam,
  character = "juanjuan",
  onToggleCharacter,
  mode,
  onModeChange,
  data,
  continueCard,
  starterCard,
  onContinue,
  onStartStarter,
  onOpenReviewWords,
  onStartDailyMaterial,
  onStartReplayReal,
  onSwapReplay,
  onSkipTask,
  onRestoreTask,
}: TodayPlanCardProps) {
  const hour = new Date().getHours();
  const countdown = getExamCountdown(exam);
  const hasContinue = continueCard !== null && continueCard.state.kind === "active";
  const assistantLabel =
    character === "bobo" ? copy.assistantLabelBobo : copy.assistantLabelJuanjuan;
  const headline =
    mode === "auto"
      ? getAutoGreeting(hour, data, character)
      : getManualEncouragement(hour, hasContinue, character);

  const modeItems: GlassMenuEntry[] = [
    { value: "auto", label: copy.planModeAuto, hint: copy.planModeAutoHint, selected: mode === "auto" },
    { value: "manual", label: copy.planModeManual, hint: copy.planModeManualHint, selected: mode === "manual" },
  ];

  const remainingText =
    data.reservedMockSets > 0
      ? fillTemplate(copy.planRemainingSetsWithMock, {
          remaining: data.remainingSets,
          reserved: data.reservedMockSets,
        })
      : fillTemplate(copy.planRemainingSets, { remaining: data.remainingSets });

  const reviewHighlighted = data.recommendedId === "review_words";
  const dailyHighlighted = data.recommendedId === "daily_material";
  const replayHighlighted = data.recommendedId === "replay_real";

  return (
    <section className={styles.wrap} aria-label={copy.planAssistantLabel}>
      <GlassPopover padding="md" tone="default">
        <div className={styles.shell}>
          {/* 顶部听力搭子栏：帮我安排 & 自己安排共用 */}
          <div className={styles.headerRow}>
            <div className={styles.companion}>
              <CompanionAvatar character={character} onToggle={onToggleCharacter} />
              <div className={styles.speech}>
                <p className={styles.assistantLabel}>{assistantLabel}</p>
                <p className={styles.headline}>
                  <AssistantSpeechText text={headline} />
                </p>
              </div>
            </div>

            <div className={styles.controls}>
              <div className={styles.countdownPill} aria-label={fillTemplate(copy.planCountdown, { exam: countdown.examLabel, days: countdown.daysRemaining })}>
                <span>离{countdown.examLabel}考试</span>
                <strong className={styles.countdownNum}>{countdown.daysRemaining}</strong>
                <span>天</span>
              </div>
              <GlassDropdownMenu
                label={mode === "auto" ? copy.planModeAuto : copy.planModeManual}
                ariaLabel={copy.planModeMenuAria}
                items={modeItems}
                value={mode}
                align="end"
                triggerClassName={styles.modeTrigger}
                onSelect={(next) => {
                  if (next === "auto" || next === "manual") onModeChange(next);
                }}
              />
            </div>
          </div>

          {mode === "auto" ? (
            <>
              {/* 三步今日练习卡 */}
              <div className={styles.cardsGrid}>
                {/* 01 复习错词 */}
                <article
                  className={[
                    styles.taskCard,
                    reviewHighlighted ? styles.taskCardActive : "",
                    data.reviewWords.status === "done" || data.reviewWords.skipped ? styles.taskCardMuted : "",
                  ]
                    .filter(Boolean)
                    .join(" ")}
                >
                  <div className={styles.taskHead}>
                    {data.reviewWords.status === "done" ? (
                      <span className={styles.doneBadge} aria-hidden>
                        <CheckIcon />
                      </span>
                    ) : (
                      <span className={styles.stepIndex}>01</span>
                    )}
                    <span className={styles.stepLabel}>{copy.planTaskReviewLabel}</span>
                  </div>

                  <div className={styles.taskBody}>
                    <h3 className={styles.taskTitle}>
                      {data.reviewWords.wordCount > 0
                        ? fillTemplate(copy.planTaskReviewTitle, { count: data.reviewWords.wordCount })
                        : copy.planTaskReviewEmptyTitle}
                    </h3>
                    <p className={styles.taskSub}>
                      {data.reviewWords.previewWords.length > 0
                        ? data.reviewWords.previewWords.join(" · ")
                        : copy.planTaskReviewEmptySub}
                    </p>
                  </div>

                  <div className={styles.taskFoot}>
                    {data.reviewWords.status === "done" ? (
                      <span className={styles.footMuted}>{copy.planTaskDone}</span>
                    ) : data.reviewWords.skipped ? (
                      <>
                        <span className={styles.footMuted}>{copy.planTaskSkipped}</span>
                        <button
                          type="button"
                          className={styles.textAction}
                          onClick={() => onRestoreTask("review_words")}
                        >
                          {copy.planTaskRestore}
                        </button>
                      </>
                    ) : data.reviewWords.status === "empty" ? (
                      <>
                        <span className={styles.footMuted}>0 个错词</span>
                        {starterCard ? (
                          <button
                            type="button"
                            className={styles.textAction}
                            onClick={() => onStartStarter(starterCard)}
                          >
                            {copy.planTaskGoPractice}
                          </button>
                        ) : null}
                      </>
                    ) : reviewHighlighted ? (
                      <>
                        <button
                          type="button"
                          className={styles.textAction}
                          onClick={() => onSkipTask("review_words")}
                        >
                          {copy.planTaskSkip}
                        </button>
                        <Button variant="nav" size="compact" onClick={onOpenReviewWords}>
                          {copy.planTaskGoNotebook}
                        </Button>
                      </>
                    ) : (
                      <>
                        <button
                          type="button"
                          className={styles.textAction}
                          onClick={onOpenReviewWords}
                        >
                          {copy.planTaskGoNotebook}
                        </button>
                        <button
                          type="button"
                          className={styles.textAction}
                          onClick={() => onSkipTask("review_words")}
                        >
                          {copy.planTaskSkip}
                        </button>
                      </>
                    )}
                  </div>
                </article>

                {/* 02 今日素材 */}
                <article
                  className={[
                    styles.taskCard,
                    dailyHighlighted ? styles.taskCardActive : "",
                    data.dailyMaterial.status === "done" || data.dailyMaterial.skipped ? styles.taskCardMuted : "",
                  ]
                    .filter(Boolean)
                    .join(" ")}
                >
                  <div className={styles.taskHead}>
                    {data.dailyMaterial.status === "done" ? (
                      <span className={styles.doneBadge} aria-hidden>
                        <CheckIcon />
                      </span>
                    ) : (
                      <span className={styles.stepIndex}>02</span>
                    )}
                    <span className={styles.stepLabel}>{data.dailyMaterial.topicLabel}</span>
                  </div>

                  <div className={styles.taskBody}>
                    <h3 className={styles.taskTitle}>{data.dailyMaterial.title}</h3>
                    <p className={styles.taskSub}>{data.dailyMaterial.subtitle}</p>
                  </div>

                  <div className={styles.taskFoot}>
                    <span className={styles.footMuted}>{data.dailyMaterial.durationLabel}</span>
                    {data.dailyMaterial.status === "done" ? (
                      <span className={styles.footMuted}>{copy.planTaskDone}</span>
                    ) : data.dailyMaterial.skipped ? (
                      <button
                        type="button"
                        className={styles.textAction}
                        onClick={() => onRestoreTask("daily_material")}
                      >
                        {copy.planTaskRestore}
                      </button>
                    ) : dailyHighlighted ? (
                      <Button variant="nav" size="compact" onClick={onStartDailyMaterial}>
                        {copy.planTaskStart}
                      </Button>
                    ) : (
                      <div className={styles.footActions}>
                        <button
                          type="button"
                          className={styles.textAction}
                          onClick={onStartDailyMaterial}
                        >
                          {copy.planTaskStart}
                        </button>
                        <span className={styles.actionDot} aria-hidden>·</span>
                        <button
                          type="button"
                          className={styles.textAction}
                          onClick={() => onSkipTask("daily_material")}
                        >
                          {copy.planTaskSkip}
                        </button>
                      </div>
                    )}
                  </div>
                </article>

                {/* 03 重听真题 */}
                <article
                  className={[
                    styles.taskCard,
                    replayHighlighted ? styles.taskCardActive : "",
                    data.replayReal.status === "done" || data.replayReal.skipped ? styles.taskCardMuted : "",
                  ]
                    .filter(Boolean)
                    .join(" ")}
                >
                  <div className={styles.taskHead}>
                    {data.replayReal.status === "done" ? (
                      <span className={styles.doneBadge} aria-hidden>
                        <CheckIcon />
                      </span>
                    ) : (
                      <span className={styles.stepIndex}>03</span>
                    )}
                    <span className={styles.stepLabel}>{copy.planTaskReplayLabel}</span>
                  </div>

                  <div className={styles.taskBody}>
                    {data.replayReal.card && !data.replayReal.skipped ? (
                      <h3 className={styles.taskTitle}>
                        <button
                          type="button"
                          className={styles.titleButton}
                          onClick={() => onStartReplayReal(data.replayReal.card!)}
                        >
                          {data.replayReal.bookLabel && data.replayReal.sectionLabel ? (
                            <>
                              <span className={styles.titleLine}>{data.replayReal.bookLabel}</span>
                              <span className={styles.titleLine}>{data.replayReal.sectionLabel}</span>
                            </>
                          ) : (
                            data.replayReal.title
                          )}
                        </button>
                      </h3>
                    ) : (
                      <h3 className={styles.taskTitle}>
                        {data.replayReal.bookLabel && data.replayReal.sectionLabel ? (
                          <>
                            <span className={styles.titleLine}>{data.replayReal.bookLabel}</span>
                            <span className={styles.titleLine}>{data.replayReal.sectionLabel}</span>
                          </>
                        ) : (
                          data.replayReal.title
                        )}
                      </h3>
                    )}
                    <p className={styles.taskSub}>{data.replayReal.subtitle}</p>
                  </div>

                  <div className={styles.taskFoot}>
                    {data.replayReal.status === "empty" ? (
                      <span className={styles.footMuted}>{copy.planTaskProtectedHint}</span>
                    ) : data.replayReal.status === "done" ? (
                      <span className={styles.footMuted}>{copy.planTaskDone}</span>
                    ) : data.replayReal.skipped ? (
                      <>
                        <span className={styles.footMuted}>{copy.planTaskSkipped}</span>
                        <button
                          type="button"
                          className={styles.textAction}
                          onClick={() => onRestoreTask("replay_real")}
                        >
                          {copy.planTaskRestore}
                        </button>
                      </>
                    ) : replayHighlighted && data.replayReal.card ? (
                      <>
                        <span className={styles.footMuted}>{data.replayReal.durationLabel}</span>
                        <Button
                          variant="nav"
                          size="compact"
                          onClick={() => onStartReplayReal(data.replayReal.card!)}
                        >
                          {copy.planTaskBlindReplay}
                        </Button>
                      </>
                    ) : (
                      <>
                        <span className={styles.footMuted}>{data.replayReal.durationLabel}</span>
                        <div className={styles.footActions}>
                          {data.replayReal.canSwap ? (
                            <>
                              <button
                                type="button"
                                className={styles.textAction}
                                onClick={onSwapReplay}
                              >
                                {copy.planTaskSwap}
                              </button>
                              <span className={styles.actionDot} aria-hidden>·</span>
                            </>
                          ) : data.replayReal.card ? (
                            <>
                              <button
                                type="button"
                                className={styles.textAction}
                                onClick={() => onStartReplayReal(data.replayReal.card!)}
                              >
                                {copy.planTaskStart}
                              </button>
                              <span className={styles.actionDot} aria-hidden>·</span>
                            </>
                          ) : null}
                          <button
                            type="button"
                            className={styles.textAction}
                            onClick={() => onSkipTask("replay_real")}
                          >
                            {copy.planTaskSkip}
                          </button>
                        </div>
                      </>
                    )}
                  </div>
                </article>
              </div>

              {/* 底部进度条与真题余量 */}
              <div className={styles.footer}>
                <ProgressBar
                  value={data.completedCount}
                  max={data.totalCount}
                  label={fillTemplate(copy.planProgressSummary, {
                    done: data.completedCount,
                    total: data.totalCount,
                  })}
                />
                <div className={styles.footerMeta}>
                  <span>
                    {fillTemplate(copy.planProgressSummary, {
                      done: data.completedCount,
                      total: data.totalCount,
                    })}
                    {" · "}
                    {copy.planAutoCheckInHint}
                  </span>
                  <span>{remainingText}</span>
                </div>
              </div>
            </>
          ) : hasContinue && continueCard && continueCard.state.kind === "active" ? (
            /* 自己安排：有正在进行的练习 → 延续原 ContinueBar 样式 */
            <div className={styles.manualSection}>
              <div className={styles.manualRow}>
                <Button
                  variant="nav"
                  className={styles.play}
                  icon={<PlayIcon />}
                  aria-label={copy.continuePractice}
                  onClick={() => onContinue(continueCard)}
                />
                <div className={styles.manualMeta}>
                  <p className={styles.manualBook}>{continueCard.bookTitle}</p>
                  <p className={styles.manualTitle}>
                    {historyPieceHeading(continueCard.test, continueCard.section, continueCard.title)}
                  </p>
                  <p className={styles.manualSub}>
                    {fillTemplate(copy.lastPracticedTo, {
                      current: continueCard.state.current,
                      total: continueCard.state.total,
                    })}
                  </p>
                  <ProgressBar
                    value={continueCard.state.current}
                    max={continueCard.state.total}
                    label={copy.continuePractice}
                  />
                </div>
                <Button variant="nav" onClick={() => onContinue(continueCard)}>
                  {copy.continuePractice}
                </Button>
              </div>
            </div>
          ) : starterCard ? (
            /* 自己安排：暂无进行中的练习 → 第一篇精听引导卡 */
            <div className={styles.manualSection}>
              <div className={styles.manualRow}>
                <Button
                  variant="nav"
                  className={styles.play}
                  icon={<PlayIcon />}
                  aria-label={copy.planStarterHeading}
                  onClick={() => onStartStarter(starterCard)}
                />
                <div className={styles.manualMeta}>
                  <p className={styles.manualBook}>{copy.planStarterHeading}</p>
                  <p className={styles.manualTitle}>
                    {starterCard.bookTitle} · {historyPieceHeading(starterCard.test, starterCard.section, starterCard.title)}
                  </p>
                  <p className={styles.manualSub}>{copy.planStarterDetail}</p>
                </div>
                <Button variant="nav" onClick={() => onStartStarter(starterCard)}>
                  {copy.planStarterAction}
                </Button>
              </div>
            </div>
          ) : null}
        </div>
      </GlassPopover>
    </section>
  );
}
