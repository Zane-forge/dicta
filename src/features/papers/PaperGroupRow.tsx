import { Button } from "../../components/Button";
import { StatusRow } from "../../components/StatusRow";
import type { PaperAction } from "../../lib/papers/types";
import type { PaperListRow } from "../../lib/papers/screen";
import { HeadphonesIcon } from "../home/icons";
import { CheckIcon } from "./icons";

export function PaperGroupRow({ row, onAction }: { row: PaperListRow; onAction: (action: PaperAction) => void }) {
  const action = row.action;
  return (
    <StatusRow
      role="listitem"
      icon={row.icon === "check" ? <CheckIcon /> : <HeadphonesIcon />}
      iconTone={row.tone}
      title={row.title}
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
