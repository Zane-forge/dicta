import { Popover, PopoverContent, PopoverTrigger } from "@ui-sdk/react/popover";
import { GlassPopover } from "./GlassPopover";
import type { GlassAnchorPopoverProps } from "./GlassAnchorPopover";
import { usePopoverOpen } from "./usePopoverOpen";
import menuStyles from "./GlassDropdownMenu.module.css";
import motion from "./popupMotion.module.css";
import styles from "./GlassAnchorPopover.module.css";

/** 默认模式锚点浮层：软粘土卡片，弹出动效与字体下拉菜单一致。 */
export function PlainAnchorPopover({
  label,
  triggerContent,
  children,
  ariaLabel,
  side = "bottom",
  align = "end",
  open,
  onOpenChange,
  plain = false,
  triggerClassName = "",
  panelClassName = "",
}: GlassAnchorPopoverProps) {
  const [current, setOpen] = usePopoverOpen(open, onOpenChange);

  return (
    <Popover open={current} onOpenChange={setOpen}>
      <PopoverTrigger
        aria-label={ariaLabel ?? label}
        data-neu={plain ? undefined : "sm"}
        data-neu-press=""
        className={`${menuStyles.trigger} ${menuStyles.triggerPlain} ${triggerClassName}`.trim()}
      >
        <span className={menuStyles.triggerCustom}>{triggerContent}</span>
      </PopoverTrigger>
      <PopoverContent
        side={side}
        align={align}
        sideOffset={8}
        data-glass-skip=""
        aria-label={ariaLabel ?? label}
        className={`${styles.panel} ${styles.panelPlain} ${motion.panelIn} ${panelClassName}`.trim()}
      >
        <GlassPopover padding={plain ? "none" : "md"} layout={plain ? "dialog" : "card"}>
          {children}
        </GlassPopover>
      </PopoverContent>
    </Popover>
  );
}
