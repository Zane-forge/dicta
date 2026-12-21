import { useMemo, useState } from "react";
import { Button } from "../../components/Button";
import { DialogFrame } from "../../components/Modal";
import { ScrollArea } from "../../components/ScrollArea";
import { UnderlineTabs } from "../../components/UnderlineTabs";
import { copy } from "../../copy";
import { examShortLabel, type ExamId } from "../../lib/exam";
import {
  getQuickReservePaperSets,
  getReservedPaperSets,
  parsePaperSetId,
  type LearningPreferences,
  type LearningSettingsTab,
  type QuickReserveRange,
} from "../../lib/preferences";
import { CloseIcon } from "./icons";
import { PreferencesTab } from "./PreferencesTab";
import { ReserveTab } from "./ReserveTab";
import { useReserveMatrix } from "./useReserveMatrix";
import styles from "./LearningSettingsModal.module.css";

interface QuickSession {
  range: QuickReserveRange;
  addedIds: string[];
}

export function LearningSettingsModal({
  exam,
  initialTab,
  initialPreferences,
  onSave,
  onClose,
}: {
  exam: ExamId;
  initialTab: LearningSettingsTab;
  initialPreferences: LearningPreferences;
  onSave: (next: LearningPreferences) => boolean;
  onClose: () => void;
}) {
  const [activeTab, setActiveTab] = useState<LearningSettingsTab>(initialTab);
  const [draft, setDraft] = useState<LearningPreferences>(() => ({
    ...initialPreferences,
    interestTopics: [...initialPreferences.interestTopics],
    reservedPaperIds: [...initialPreferences.reservedPaperIds],
  }));
  const [quickSession, setQuickSession] = useState<QuickSession | null>(null);

  const matrix = useReserveMatrix(exam, true);

  const selectedExamIds = useMemo(
    () => new Set(getReservedPaperSets(exam, draft)),
    [exam, draft],
  );

  const tabOptions = useMemo(
    () =>
      [
        { value: "preferences", label: copy.settingsTabPreferences },
        {
          value: "reserve",
          label: copy.settingsTabReserve,
          badge: selectedExamIds.size,
        },
      ] as const,
    [selectedExamIds.size],
  );

  function updateExamReservedIds(nextExamIds: Iterable<string>) {
    setDraft((prev) => {
      const otherExams = prev.reservedPaperIds.filter((id) => {
        const parsed = parsePaperSetId(id);
        return parsed !== null && parsed.exam !== exam;
      });
      const merged = [...new Set([...otherExams, ...nextExamIds])].sort();
      return { ...prev, reservedPaperIds: merged };
    });
  }

  function handleToggleSet(paperSetId: string) {
    const next = new Set(selectedExamIds);
    if (next.has(paperSetId)) {
      next.delete(paperSetId);
    } else {
      next.add(paperSetId);
    }
    setQuickSession(null);
    updateExamReservedIds(next);
  }

  function handleQuickSelect(range: QuickReserveRange) {
    if (quickSession && quickSession.range === range) {
      const next = new Set(selectedExamIds);
      for (const id of quickSession.addedIds) {
        next.delete(id);
      }
      setQuickSession(null);
      updateExamReservedIds(next);
      return;
    }

    const base = new Set(selectedExamIds);
    if (quickSession) {
      for (const id of quickSession.addedIds) {
        base.delete(id);
      }
    }

    const targets = getQuickReservePaperSets(exam, matrix.rows, range);
    const addedIds = targets.filter((id) => !base.has(id));
    for (const id of addedIds) {
      base.add(id);
    }
    setQuickSession({ range, addedIds });
    updateExamReservedIds(base);
  }

  function handleSave() {
    const ok = onSave(draft);
    if (ok) onClose();
  }

  return (
    <DialogFrame
      title={copy.settingsTitle}
      titleBadge={<span className={styles.examPill}>{examShortLabel(exam)}</span>}
      size="settings"
      footerAlign="end"
      headerAction={
        <button
          type="button"
          className={styles.closeBtn}
          aria-label={copy.settingsClose}
          onClick={onClose}
        >
          <CloseIcon />
        </button>
      }
      footer={
        <div className={styles.footerActions}>
          <Button variant="frost" plain onClick={onClose}>
            {copy.settingsCancel}
          </Button>
          <Button variant="accent" plain onClick={handleSave}>
            {copy.settingsSave}
          </Button>
        </div>
      }
    >
      <div className={styles.tabsBar}>
        <UnderlineTabs
          label={copy.settingsTabLabel}
          value={activeTab}
          options={tabOptions}
          onChange={setActiveTab}
        />
      </div>

      <ScrollArea className={styles.scrollBody} resetKey={`${exam}:${activeTab}`}>
        {activeTab === "preferences" ? (
          <PreferencesTab
            exam={exam}
            draft={draft}
            onChange={(patch) => setDraft((prev) => ({ ...prev, ...patch }))}
          />
        ) : (
          <ReserveTab
            exam={exam}
            status={matrix.status}
            rows={matrix.rows}
            heardSetIds={matrix.heardSetIds}
            unheardCount={matrix.unheardCount}
            selectedIds={selectedExamIds}
            activeQuickRange={quickSession?.range ?? null}
            onToggleSet={handleToggleSet}
            onQuickSelect={handleQuickSelect}
          />
        )}
      </ScrollArea>
    </DialogFrame>
  );
}
