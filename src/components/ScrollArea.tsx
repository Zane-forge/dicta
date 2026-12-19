import { useEffect, useRef, type ReactNode } from "react";
import styles from "./ScrollArea.module.css";

export function ScrollArea({
  children,
  className,
  resetKey,
  restoreScrollTop,
  onScrollTopChange,
}: {
  children: ReactNode;
  className?: string;
  /** 换内容时回到顶部或恢复指定位置，避免上一屏的滚动位置留在新内容上。 */
  resetKey?: string | number;
  restoreScrollTop?: number;
  onScrollTopChange?: (top: number) => void;
}) {
  const viewport = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const node = viewport.current;
    if (!node) return;
    node.scrollTop = typeof restoreScrollTop === "number" && restoreScrollTop > 0 ? restoreScrollTop : 0;
  }, [resetKey, restoreScrollTop]);

  return (
    <div
      ref={viewport}
      className={className ? `${styles.viewport} ${className}` : styles.viewport}
      onScroll={onScrollTopChange ? (event) => onScrollTopChange(event.currentTarget.scrollTop) : undefined}
    >
      <div className={styles.frame}>{children}</div>
    </div>
  );
}
