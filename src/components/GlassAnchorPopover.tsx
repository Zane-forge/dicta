import { Popover, PopoverContent, PopoverTrigger } from "@ui-sdk/react/popover";
import type { ReactNode } from "react";
import {
  GlassPopupAnchor,
  GlassPopupContext,
  GlassPopupSurface,
  OVER_CENTER,
  OVER_EDGE,
  useGlassPopup,
} from "./liquid-glass/glass-popup";
import { PlainAnchorPopover } from "./PlainAnchorPopover";
import { usePopoverOpen } from "./usePopoverOpen";
import { useVisualMode } from "./VisualModeProvider";
import menuStyles from "./GlassDropdownMenu.module.css";
import styles from "./GlassAnchorPopover.module.css";

export type GlassAnchorPopoverProps = {
  label: string;
  triggerContent: ReactNode;
  children: ReactNode;
  ariaLabel?: string;
  over?: "center" | "edge";
  side?: "top" | "bottom";
  align?: "start" | "center" | "end";
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  /** true：强制使用实色触发器与浮层（用于实色弹窗内部，避免 WebGL2 折射穿透弹窗背后内容）。 */
  plain?: boolean;
  triggerClassName?: string;
  panelClassName?: string;
};

function LiquidGlassAnchorPopover({
  label,
  triggerContent,
  children,
  ariaLabel,
  over = "edge",
  side = "bottom",
  align = "end",
  open,
  onOpenChange,
  triggerClassName = "",
  panelClassName = "",
}: GlassAnchorPopoverProps) {
  const popup = useGlassPopup({ opening: "morph", from: side === "top" ? "top" : "bottom" });
  const overClass = over === "center" ? OVER_CENTER : OVER_EDGE;
  const [current, setOpen] = usePopoverOpen(open, onOpenChange);

  return (
    <Popover open={current} onOpenChange={setOpen}>
      <GlassPopupContext.Provider value={popup}>
        <PopoverTrigger
          aria-label={ariaLabel ?? label}
          data-glass-host=""
          className={`${menuStyles.trigger} ${menuStyles.triggerGlass} ${triggerClassName}`.trim()}
        >
          <GlassPopupAnchor popup={popup} />
          <span className={menuStyles.triggerCustom}>{triggerContent}</span>
        </PopoverTrigger>
        <PopoverContent
          data-glass-popup=""
          data-glass-skip=""
          side={side}
          align={align}
          sideOffset={0}
          aria-label={ariaLabel ?? label}
          className={`${styles.panel} ${menuStyles.panelGlass} ${overClass} ${panelClassName}`.trim()}
        >
          <GlassPopupSurface popup={popup} />
          <GlassPopupContext.Provider value={null}>
            <div data-glass-list="" className={styles.richBody}>
              {children}
            </div>
          </GlassPopupContext.Provider>
        </PopoverContent>
      </GlassPopupContext.Provider>
    </Popover>
  );
}

/**
 * 锚点浮层：琉璃模式复用字体菜单同一套变形展开；默认模式复用同一套缩放淡入。
 * 内容由调用方提供，适合表单而不是菜单项。
 */
export function GlassAnchorPopover(props: GlassAnchorPopoverProps) {
  const { mode } = useVisualMode();
  if (props.plain || mode === "minimal") return <PlainAnchorPopover {...props} />;
  return <LiquidGlassAnchorPopover {...props} />;
}
