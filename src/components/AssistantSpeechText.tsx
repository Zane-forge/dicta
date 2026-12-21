import { useEffect, useMemo, useState } from "react";
import styles from "./AssistantSpeechText.module.css";

/** 卷卷与波波共用的统一打字节奏（毫秒/字）。 */
const DEFAULT_CHAR_INTERVAL_MS = 24;

function splitGraphemes(text: string): string[] {
  if (typeof Intl !== "undefined" && "Segmenter" in Intl) {
    const segmenter = new Intl.Segmenter("zh-CN", { granularity: "grapheme" });
    return Array.from(segmenter.segment(text), (part) => part.segment);
  }
  return Array.from(text);
}

function prefersReducedMotion(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return false;
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

export interface AssistantSpeechTextProps {
  /** 卷卷 / 波波要展示的互动文案。 */
  text: string;
  /** 每字间隔毫秒数，默认全角色统一节奏。 */
  charIntervalMs?: number;
  /** 完成后是否短暂保留光标淡出，默认 true。 */
  showCaret?: boolean;
  className?: string;
}

/**
 * 听力搭子（卷卷 / 波波）通用互动文案组件：
 * - 统一轻快打字机节奏，按字素（完整保留中文、英文与 emoji）逐字浮现；
 * - 预占最终文本高度，避免多行文案打字过程中卡片上下抖动；
 * - 文案切换时立即打断重播，并遵守系统减弱动效设置。
 */
export function AssistantSpeechText({
  text,
  charIntervalMs = DEFAULT_CHAR_INTERVAL_MS,
  showCaret = true,
  className = "",
}: AssistantSpeechTextProps) {
  const graphemes = useMemo(() => splitGraphemes(text), [text]);
  const [visibleCount, setVisibleCount] = useState<number>(() =>
    prefersReducedMotion() ? graphemes.length : 0,
  );

  useEffect(() => {
    if (prefersReducedMotion() || graphemes.length === 0) {
      setVisibleCount(graphemes.length);
      return;
    }

    setVisibleCount(0);
    let current = 0;
    const timer = window.setInterval(() => {
      current += 1;
      setVisibleCount(current);
      if (current >= graphemes.length) {
        window.clearInterval(timer);
      }
    }, Math.max(8, charIntervalMs));

    return () => window.clearInterval(timer);
  }, [graphemes, charIntervalMs]);

  const typing = visibleCount < graphemes.length;
  const shown = graphemes.slice(0, visibleCount).join("");

  return (
    <span className={`${styles.host} ${className}`.trim()} aria-label={text}>
      {/* 不可见占位层：锁死最终行高，防止打字换行时卡片跳动 */}
      <span className={styles.sizer} aria-hidden>
        {text}
      </span>
      <span className={styles.live} aria-hidden>
        {shown}
        {showCaret ? (
          <span
            className={typing ? `${styles.caret} ${styles.caretActive}` : styles.caret}
          />
        ) : null}
      </span>
    </span>
  );
}
