import { Menu, MenuContent, MenuItem, MenuTrigger } from "@ui-sdk/react/menu";
import type { CSSProperties, ReactNode } from "react";
import {
  GlassPopupAnchor,
  GlassPopupContext,
  GlassPopupSurface,
  OVER_CENTER,
  OVER_EDGE,
  spellLabel,
  useGlassPopup,
} from "./liquid-glass/glass-popup";
import { PlainDropdownMenu } from "./PlainDropdownMenu";
import { useVisualMode } from "./VisualModeProvider";
import styles from "./GlassDropdownMenu.module.css";

export type GlassMenuEntry = {
  value: string;
  label: string;
  sectionLabel?: string;
  dividerBefore?: boolean;
  selected?: boolean;
  hint?: string;
  fontFamily?: string;
  destructive?: boolean;
  disabled?: boolean;
};

export type GlassDropdownMenuProps = {
  label: string;
  items: readonly GlassMenuEntry[];
  value?: string;
  onSelect: (value: string) => void;
  ariaLabel?: string;
  /** 琉璃模式下菜单相对按钮的展开方式：center 居中包裹按钮，edge 贴着按钮边缘展开。 */
  over?: "center" | "edge";
  side?: "top" | "bottom";
  align?: "start" | "center" | "end";
  disabled?: boolean;
  plain?: boolean;
  triggerContent?: ReactNode;
  triggerClassName?: string;
  panelClassName?: string;
};

function ChevronDownIcon() {
  return (
    <svg viewBox="0 0 16 16" className={styles.chevron} aria-hidden focusable="false">
      <path
        d="M4.25 6.25 8 10l3.75-3.75"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function CheckMarkIcon() {
  return (
    <svg viewBox="0 0 16 16" className={styles.check} aria-hidden focusable="false">
      <path
        d="M3.5 8.25 6.5 11.25 12.5 5.25"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function LiquidGlassDropdownMenu({
  label,
  items,
  value,
  onSelect,
  ariaLabel,
  over = "edge",
  side = "bottom",
  align = "start",
  disabled = false,
  triggerContent,
  triggerClassName = "",
  panelClassName = "",
}: GlassDropdownMenuProps) {
  const popup = useGlassPopup({ opening: "morph", from: side === "top" ? "top" : "bottom" });
  const overClass = over === "center" ? OVER_CENTER : OVER_EDGE;

  return (
    <Menu>
      <GlassPopupContext.Provider value={popup}>
        <MenuTrigger
          disabled={disabled}
          aria-label={ariaLabel ?? label}
          data-glass-host=""
          className={`${styles.trigger} ${styles.triggerGlass} ${triggerClassName}`.trim()}
        >
          <GlassPopupAnchor popup={popup} />
          <span className={triggerContent ? styles.triggerCustom : styles.triggerLabel}>
            {triggerContent ?? (
              <>
                {spellLabel(label)}
                <ChevronDownIcon />
              </>
            )}
          </span>
        </MenuTrigger>
        <MenuContent
          data-glass-popup=""
          data-glass-skip=""
          side={side}
          align={align}
          sideOffset={0}
          className={`${styles.panelBase} ${styles.panelGlass} ${overClass} ${panelClassName}`.trim()}
        >
          <GlassPopupSurface popup={popup} />
          <GlassPopupContext.Provider value={null}>
            <div data-glass-list="" className={styles.list}>
              {items.map((item, index) => {
                const selected = item.selected ?? (value !== undefined && item.value === value);
                const classes = [
                  styles.item,
                  selected ? styles.itemSelected : "",
                  item.destructive ? styles.itemDestructive : "",
                ]
                  .filter(Boolean)
                  .join(" ");
                return (
                  <div key={item.value} className={styles.entryWrap}>
                    {item.dividerBefore ? <div className={styles.divider} role="separator" /> : null}
                    {item.sectionLabel ? <div className={styles.sectionLabel}>{item.sectionLabel}</div> : null}
                    <MenuItem
                      value={item.value}
                      label={item.label}
                      disabled={item.disabled}
                      destructive={item.destructive}
                      style={{ "--glass-i": index } as CSSProperties}
                      className={classes}
                      onSelect={() => {
                        if (!item.disabled) onSelect(item.value);
                      }}
                    >
                      <span
                        className={styles.itemLabel}
                        style={item.fontFamily ? { fontFamily: item.fontFamily } : undefined}
                      >
                        {item.label}
                      </span>
                      <span className={styles.itemTrailing}>
                        {item.hint ? <span className={styles.itemHint}>{item.hint}</span> : null}
                        {selected ? <CheckMarkIcon /> : null}
                      </span>
                    </MenuItem>
                  </div>
                );
              })}
            </div>
          </GlassPopupContext.Provider>
        </MenuContent>
      </GlassPopupContext.Provider>
    </Menu>
  );
}

/**
 * 统一下拉菜单组件。
 * 琉璃模式保留液态玻璃变形展开与逐字复现动效；默认（新拟物）模式自动切换为无画布软粘土菜单。
 */
export function GlassDropdownMenu(props: GlassDropdownMenuProps) {
  const { mode } = useVisualMode();
  if (mode === "minimal" || props.plain) return <PlainDropdownMenu {...props} />;
  return <LiquidGlassDropdownMenu {...props} />;
}
