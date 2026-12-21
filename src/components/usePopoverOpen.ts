import { useState } from "react";

/** 锚点浮层的受控 / 非受控开关。 */
export function usePopoverOpen(open: boolean | undefined, onOpenChange: ((open: boolean) => void) | undefined) {
  const [uncontrolled, setUncontrolled] = useState(false);
  const current = open ?? uncontrolled;

  function setOpen(next: boolean) {
    if (open === undefined) setUncontrolled(next);
    onOpenChange?.(next);
  }

  return [current, setOpen] as const;
}
