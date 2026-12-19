import { useMemo } from "react";
import { GlassDropdownMenu, type GlassMenuEntry } from "../../components/GlassDropdownMenu";
import { useVisualMode } from "../../components/VisualModeProvider";
import { copy } from "../../copy";
import {
  CHINESE_FONT_OPTIONS,
  DEFAULT_FONT_PREFERENCE,
  ENGLISH_FONT_OPTIONS,
  isChineseFontId,
  isDefaultFontPreference,
  isEnglishFontId,
} from "../../lib/fontPreference";
import { FontIcon } from "./icons";
import styles from "./AppearanceToggle.module.css";

const EN_PREFIX = "en:";
const ZH_PREFIX = "zh:";
const RESET_VALUE = "reset";

/** 与明暗开关并排的圆形字体入口：完全复用项目统一下拉菜单与极简/琉璃动效。 */
export function FontToggle() {
  const { fontPreference, setFontPreference } = useVisualMode();

  const items = useMemo<readonly GlassMenuEntry[]>(() => {
    const enItems: GlassMenuEntry[] = ENGLISH_FONT_OPTIONS.map((opt, idx) => ({
      value: `${EN_PREFIX}${opt.id}`,
      label: opt.label,
      hint: opt.hint,
      fontFamily: opt.previewFamily,
      selected: fontPreference.en === opt.id,
      sectionLabel: idx === 0 ? copy.fontSectionEn : undefined,
    }));

    const zhItems: GlassMenuEntry[] = CHINESE_FONT_OPTIONS.map((opt, idx) => ({
      value: `${ZH_PREFIX}${opt.id}`,
      label: opt.label,
      hint: opt.hint,
      fontFamily: opt.previewFamily,
      selected: fontPreference.zh === opt.id,
      sectionLabel: idx === 0 ? copy.fontSectionZh : undefined,
      dividerBefore: idx === 0,
    }));

    const resetItem: GlassMenuEntry = {
      value: RESET_VALUE,
      label: copy.fontResetDefault,
      dividerBefore: true,
      disabled: isDefaultFontPreference(fontPreference),
    };

    return [...enItems, ...zhItems, resetItem];
  }, [fontPreference]);

  function handleSelect(raw: string) {
    if (raw === RESET_VALUE) {
      setFontPreference({ ...DEFAULT_FONT_PREFERENCE });
      return;
    }
    if (raw.startsWith(EN_PREFIX)) {
      const id = raw.slice(EN_PREFIX.length);
      if (isEnglishFontId(id)) {
        setFontPreference({ ...fontPreference, en: id });
      }
      return;
    }
    if (raw.startsWith(ZH_PREFIX)) {
      const id = raw.slice(ZH_PREFIX.length);
      if (isChineseFontId(id)) {
        setFontPreference({ ...fontPreference, zh: id });
      }
    }
  }

  return (
    <GlassDropdownMenu
      label={copy.fontToggleLabel}
      ariaLabel={copy.fontToggleLabel}
      items={items}
      onSelect={handleSelect}
      align="end"
      over="edge"
      triggerClassName={styles.toggle}
      panelClassName={styles.fontMenuPanel}
      triggerContent={
        <span className={styles.fontIconWrap}>
          <FontIcon />
        </span>
      }
    />
  );
}
