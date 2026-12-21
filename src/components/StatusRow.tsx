import type { ReactNode } from "react";
import styles from "./StatusRow.module.css";

type Tone = "idle" | "active" | "done";

function toneClass(tone: Tone, active: string, done: string): string {
  if (tone === "done") return done;
  if (tone === "active") return active;
  return "";
}

/** 左图标、两行文字、可选状态、右侧操作。首页题行和真题题组行共用。 */
export function StatusRow({
  icon,
  title,
  badge,
  detail,
  actions,
  status,
  iconTone = "idle",
  detailTone = "idle",
  statusTone = "idle",
  role,
}: {
  icon: ReactNode;
  title: string;
  badge?: ReactNode;
  detail: string;
  actions?: ReactNode;
  status?: string;
  iconTone?: Tone;
  detailTone?: Tone;
  statusTone?: Tone;
  role?: "listitem";
}) {
  const classes = [styles.row, status ? styles.rowStatus : ""].filter(Boolean).join(" ");
  return (
    <div className={classes} role={role}>
      <span className={`${styles.icon} ${toneClass(iconTone, styles.iconActive, styles.iconDone)}`} aria-hidden>
        {icon}
      </span>
      <span className={styles.meta}>
        <span className={styles.titleLine}>
          <p className={styles.name}>{title}</p>
          {badge}
        </span>
        <p className={`${styles.detail} ${toneClass(detailTone, styles.detailActive, styles.detailDone)}`}>{detail}</p>
      </span>
      {status ? (
        <span className={`${styles.status} ${toneClass(statusTone, styles.statusActive, styles.statusDone)}`}>{status}</span>
      ) : null}
      {actions ? <span className={styles.actions}>{actions}</span> : null}
    </div>
  );
}
