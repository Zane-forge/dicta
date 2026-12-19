import { Button } from "../../components/Button";
import { GlassButtonGroup } from "../../components/GlassButtonGroup";
import { copy } from "../../copy";
import { SaveActionButton } from "./SaveActionButton";
import styles from "./ControlBar.module.css";

export function ControlBar({
  nextLabel,
  previousDisabled,
  submitDisabled,
  onReplay,
  onPrevious,
  onNext,
  onSubmit,
  save,
}: {
  nextLabel: string;
  previousDisabled: boolean;
  submitDisabled: boolean;
  onReplay: () => void;
  onPrevious: () => void;
  onNext: () => void;
  onSubmit: () => void;
  save?: {
    saved: boolean;
    resetKey: unknown;
    disabled?: boolean;
    onClick: () => boolean;
  };
}) {
  return (
    <div className={styles.bar}>
      <Button variant="local" onClick={onReplay}>
        <svg className={styles.icon} viewBox="0 0 24 24" aria-hidden="true">
          <path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8" />
          <path d="M3 3v5h5" />
        </svg>
        {copy.replay}
      </Button>
      <GlassButtonGroup
        label="句子切换"
        items={[
          {
            key: "previous",
            label: `‹ ${copy.previousSentence}`,
            disabled: previousDisabled,
            onClick: onPrevious,
          },
          { key: "next", label: nextLabel, wide: true, onClick: onNext },
        ]}
      />
      {save ? (
        <SaveActionButton
          saved={save.saved}
          idleFresh={copy.saveSentence}
          idleSaved={copy.saved}
          resetKey={save.resetKey}
          disabled={save.disabled}
          onClick={save.onClick}
        />
      ) : (
        <Button variant="action" disabled={submitDisabled} onClick={onSubmit}>
          {copy.submit}
        </Button>
      )}
    </div>
  );
}
