import { Menu, MenuContent, MenuItem, MenuTrigger } from "@ui-sdk/react/menu";
import type { GlassDropdownMenuProps } from "./GlassDropdownMenu";
import motion from "./popupMotion.module.css";
import styles from "./GlassDropdownMenu.module.css";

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

/** 新拟物 / 默认模式下拉菜单：不挂载任何液态玻璃画布，采用软粘土外凸表面与克制动效。 */
export function PlainDropdownMenu({
  label,
  items,
  value,
  onSelect,
  ariaLabel,
  side = "bottom",
  align = "start",
  disabled = false,
  plain = false,
  triggerContent,
  triggerClassName = "",
  panelClassName = "",
}: GlassDropdownMenuProps) {
  return (
    <Menu>
      <MenuTrigger
        disabled={disabled}
        aria-label={ariaLabel ?? label}
        data-neu="sm"
        data-neu-press=""
        data-plain-menu={plain ? "" : undefined}
        className={`${styles.trigger} ${styles.triggerPlain} ${triggerClassName}`.trim()}
      >
        {triggerContent ? (
          <span className={styles.triggerCustom}>{triggerContent}</span>
        ) : (
          <>
            <span className={styles.triggerLabel}>{label}</span>
            <ChevronDownIcon />
          </>
        )}
      </MenuTrigger>
      <MenuContent
        side={side}
        align={align}
        sideOffset={8}
        data-glass-skip=""
        data-plain-menu={plain ? "" : undefined}
        className={`${styles.panelBase} ${styles.panelPlain} ${motion.panelIn} ${panelClassName}`.trim()}
      >
        <div className={styles.list}>
          {items.map((item) => {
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
      </MenuContent>
    </Menu>
  );
}
