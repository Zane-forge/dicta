import { GlassDateReel } from "../../components/GlassDateReel";
import { GlassTabs, type GlassTabOption } from "../../components/GlassTabs";
import { ASSISTANT_CHARACTER_ASSETS, OFFICIAL_EXAM_DATES } from "../../config";
import { copy } from "../../copy";
import { isCetExam, type ExamId } from "../../lib/exam";
import type {
  AssistantCharacter,
  AssistantFrequency,
  InterestTopic,
  LearningPreferences,
  PlanningMode,
} from "../../lib/preferences";
import styles from "./PreferencesTab.module.css";

const PLANNING_OPTIONS: readonly GlassTabOption<PlanningMode>[] = [
  { value: "guided", label: copy.settingsPlanningGuided },
  { value: "self", label: copy.settingsPlanningSelf },
];

const ASSISTANT_OPTIONS: readonly GlassTabOption<AssistantFrequency>[] = [
  { value: "normal", label: copy.settingsAssistantNormal },
  { value: "less", label: copy.settingsAssistantLess },
  { value: "off", label: copy.settingsAssistantOff },
];

const CHARACTER_OPTIONS: readonly { value: AssistantCharacter; label: string }[] = [
  { value: "juanjuan", label: copy.assistantNameJuanjuan },
  { value: "bobo", label: copy.assistantNameBobo },
];

const TOPIC_OPTIONS: readonly { value: InterestTopic; label: string }[] = [
  { value: "campus", label: copy.settingsTopicCampus },
  { value: "tech", label: copy.settingsTopicTech },
  { value: "culture", label: copy.settingsTopicCulture },
  { value: "nature", label: copy.settingsTopicNature },
];

export function PreferencesTab({
  exam,
  draft,
  onChange,
}: {
  exam: ExamId;
  draft: LearningPreferences;
  onChange: (patch: Partial<LearningPreferences>) => void;
}) {
  const cet = isCetExam(exam);
  const officialDate = exam === "cet4" ? OFFICIAL_EXAM_DATES.cet4 : exam === "cet6" ? OFFICIAL_EXAM_DATES.cet6 : null;
  const planningHint =
    draft.planningMode === "guided"
      ? copy.settingsPlanningGuidedHint
      : copy.settingsPlanningSelfHint;

  function toggleTopic(topic: InterestTopic) {
    const exists = draft.interestTopics.includes(topic);
    const next = exists
      ? draft.interestTopics.filter((item) => item !== topic)
      : [...draft.interestTopics, topic];
    onChange({ interestTopics: next });
  }

  return (
    <div className={styles.list}>
      <section className={styles.row} aria-label={copy.settingsExamDateLabel}>
        <div className={styles.rowHeader}>
          <span className={styles.label}>{copy.settingsExamDateLabel}</span>
          {cet ? (
            <span className={styles.readonlyDate}>
              {officialDate ?? copy.settingsExamDateCetPending}
            </span>
          ) : (
            <div className={styles.dateControl}>
              <span className={styles.optionalTag}>{copy.settingsExamDateOptional}</span>
              <GlassDateReel
                value={draft.ieltsExamDate}
                onChange={(next) => onChange({ ieltsExamDate: next })}
                label={copy.settingsExamDateLabel}
                placeholder={copy.settingsExamDatePlaceholder}
                mode="date"
                locale="zh-CN"
                clearable
              />
            </div>
          )}
        </div>
      </section>

      <section className={styles.row} aria-label={copy.settingsPlanningLabel}>
        <div className={styles.rowHeader}>
          <span className={styles.label}>{copy.settingsPlanningLabel}</span>
          <GlassTabs
            label={copy.settingsPlanningLabel}
            size="sm"
            value={draft.planningMode}
            options={PLANNING_OPTIONS}
            onChange={(value) => onChange({ planningMode: value })}
          />
        </div>
        <p className={styles.hint}>{planningHint}</p>
      </section>

      <section className={styles.row} aria-label={copy.settingsTopicsLabel}>
        <div className={styles.rowHeader}>
          <span className={styles.label}>{copy.settingsTopicsLabel}</span>
          <span className={styles.meta}>{copy.settingsTopicsHint}</span>
        </div>
        <div className={styles.topics} role="group" aria-label={copy.settingsTopicsLabel}>
          {TOPIC_OPTIONS.map((topic) => {
            const selected = draft.interestTopics.includes(topic.value);
            return (
              <button
                key={topic.value}
                type="button"
                className={selected ? `${styles.topicChip} ${styles.topicChipOn}` : styles.topicChip}
                aria-pressed={selected}
                onClick={() => toggleTopic(topic.value)}
              >
                {topic.label}
              </button>
            );
          })}
        </div>
      </section>

      <section className={styles.row} aria-label={copy.settingsAssistantCharacterLabel}>
        <div className={styles.rowHeader}>
          <span className={styles.label}>{copy.settingsAssistantCharacterLabel}</span>
          <div className={styles.characterGroup} role="group" aria-label={copy.settingsAssistantCharacterLabel}>
            {CHARACTER_OPTIONS.map((option) => {
              const selected = draft.assistantCharacter === option.value;
              return (
                <button
                  key={option.value}
                  type="button"
                  className={selected ? `${styles.characterBtn} ${styles.characterBtnOn}` : styles.characterBtn}
                  aria-pressed={selected}
                  onClick={() => onChange({ assistantCharacter: option.value })}
                >
                  <span className={styles.characterAvatar}>
                    <img
                      src={ASSISTANT_CHARACTER_ASSETS[option.value]}
                      alt=""
                      className={styles.characterImg}
                      draggable={false}
                    />
                  </span>
                  <span>{option.label}</span>
                </button>
              );
            })}
          </div>
        </div>
      </section>

      <section className={styles.row} aria-label={copy.settingsAssistantLabel}>
        <div className={styles.rowHeader}>
          <span className={styles.label}>{copy.settingsAssistantLabel}</span>
          <GlassTabs
            label={copy.settingsAssistantLabel}
            size="sm"
            value={draft.assistantFrequency}
            options={ASSISTANT_OPTIONS}
            onChange={(value) => onChange({ assistantFrequency: value })}
          />
        </div>
      </section>
    </div>
  );
}
