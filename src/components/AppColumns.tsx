import type { ReactNode } from "react";
import styles from "./AppColumns.module.css";

/** 首页、真题页和错题本共用的三栏。默认窄右栏，detail 变体给错题本用宽详情栏。 */
export function AppColumns({
  sidebar,
  main,
  aside,
  layout = "default",
}: {
  sidebar: ReactNode;
  main: ReactNode;
  aside: ReactNode;
  layout?: "default" | "detail" | "home";
}) {
  const columnsClass = [styles.columns, styles[layout]].filter(Boolean).join(" ");
  const asideClass = layout === "detail" ? `${styles.aside} ${styles.detailAside}` : styles.aside;
  return (
    <div className={columnsClass}>
      {sidebar}
      <main className={styles.main}>{main}</main>
      <aside className={asideClass}>{aside}</aside>
    </div>
  );
}
