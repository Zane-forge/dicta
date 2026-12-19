import { useState } from "react";
import { Button } from "../../components/Button";
import { useVisualMode } from "../../components/VisualModeProvider";
import { copy } from "../../copy";

/** 收藏成功走水滴；换句或换词时用 resetKey 清掉上一题的成功状态。 */
export function SaveActionButton({
  saved,
  idleFresh,
  idleSaved,
  resetKey,
  disabled = false,
  onArm,
  onClick,
}: {
  saved: boolean;
  idleFresh: string;
  idleSaved: string;
  resetKey: unknown;
  disabled?: boolean;
  onArm?: () => void;
  onClick: () => boolean;
}) {
  const { mode } = useVisualMode();
  const [successLabel, setSuccessLabel] = useState(idleSaved);

  return (
    <div
      onMouseDown={() => {
        setSuccessLabel(saved ? idleFresh : idleSaved);
        onArm?.();
      }}
      onFocusCapture={() => onArm?.()}
    >
      <Button
        variant="action"
        disabled={disabled}
        actionSuccessLabel={successLabel}
        actionErrorLabel={copy.notebookFavoriteFailed}
        actionResetKey={resetKey}
        onClick={() => {
          const ok = onClick();
          if (!ok && mode === "rich") throw new Error("notebook");
        }}
      >
        {saved ? idleSaved : idleFresh}
      </Button>
    </div>
  );
}
