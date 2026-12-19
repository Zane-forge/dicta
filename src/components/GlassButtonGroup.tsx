import type { ReactNode } from "react";
import { GlassButtonGroup as GlassPair, GlassButtonGroupItem } from "./liquid-glass/glass-button-group";
import { PlainButtonGroup } from "./PlainButtonGroup";
import { useVisualMode } from "./VisualModeProvider";
import styles from "./GlassButtonGroup.module.css";

export type GlassButtonGroupItemData = {
  key: string;
  label: ReactNode;
  disabled?: boolean;
  /** 两组按钮始终等宽，这个字段不再改变宽度。 */
  wide?: boolean;
  onClick?: () => void;
};

export function GlassButtonGroup({
  label,
  items,
}: {
  label: string;
  items: readonly GlassButtonGroupItemData[];
}) {
  const { mode } = useVisualMode();
  if (mode === "minimal") return <PlainButtonGroup label={label} items={items} />;

  return (
    <GlassPair aria-label={label} material="clear" size="md" className={styles.group}>
      {items.map((item) => (
        <GlassButtonGroupItem
          key={item.key}
          className={styles.cell}
          disabled={item.disabled}
          onClick={item.onClick}
        >
          {item.label}
        </GlassButtonGroupItem>
      ))}
    </GlassPair>
  );
}
