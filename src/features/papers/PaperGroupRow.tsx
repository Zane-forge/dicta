import { Button } from "../../components/Button";
import { StatusRow } from "../../components/StatusRow";
import { Tag } from "../../components/Tag";
import type { PaperAction } from "../../lib/papers/types";
import type { PaperListRow } from "../../lib/papers/screen";
import { paperSetIdFromGroupId } from "../../lib/preferences";
import { HeadphonesIcon } from "../home/icons";
import { useOptionalLearningSettings } from "../settings/LearningSettingsProvider";
import { CheckIcon } from "./icons";

export function PaperGroupRow({ row, onAction }: { row: PaperListRow; onAction: (action: PaperAction) => void }) {
  const action = row.action;
  const settings = useOptionalLearningSettings();
  const reserved = settings?.isSetReserved(paperSetIdFromGroupId(row.id)) ?? false;
  return (
    <StatusRow
      role="listitem"
      icon={row.icon === "check" ? <CheckIcon /> : <HeadphonesIcon />}
      iconTone={row.tone}
      title={row.title}
      badge={reserved ? <Tag kind="reservedMock" /> : undefined}
      detail={row.detail}
      status={row.status}
      statusTone={row.tone}
      actions={
        action && row.actionLabel ? (
          <Button variant="nav" aria-label={row.actionAria} onClick={() => onAction(action)}>
            {row.actionLabel}
          </Button>
        ) : null
      }
    />
  );
}
