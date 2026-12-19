import type { ReactNode } from "react";
import { Button } from "./Button";
import { GlassPopover } from "./GlassPopover";
import styles from "./Modal.module.css";

export type DialogSize = "alert" | "auth" | "legal";
export type DialogLayout = "overlay" | "standalone";

export function DialogFrame({
  title,
  description,
  size = "alert",
  layout = "overlay",
  role = "dialog",
  plain = false,
  headerAction,
  children,
  footer,
}: {
  title: string;
  description?: string;
  size?: DialogSize;
  layout?: DialogLayout;
  role?: "dialog" | "alertdialog";
  plain?: boolean;
  headerAction?: ReactNode;
  children?: ReactNode;
  footer?: ReactNode;
}) {
  const stageClass =
    size === "auth"
      ? `${styles.stage} ${styles.stageAuth}`
      : size === "legal"
        ? `${styles.stage} ${styles.stageLegal}`
        : styles.stage;

  const standalone = layout === "standalone";
  const paneClass = standalone ? `${styles.pane} ${styles.standalonePane}` : styles.pane;

  const pane = (
    <div className={paneClass}>
      <div className={styles.headRow}>
        <div className={styles.copy}>
          <h2 className={styles.title}>{title}</h2>
          {description ? <p className={styles.description}>{description}</p> : null}
        </div>
        {headerAction ? <div className={styles.headAction}>{headerAction}</div> : null}
      </div>
      {children ? <div className={styles.content}>{children}</div> : null}
      {footer ? <div className={styles.footer}>{footer}</div> : null}
    </div>
  );

  return (
    <div className={standalone ? styles.standaloneBackdrop : styles.backdrop} data-glass-skip="">
      <div className={stageClass}>
        {plain || standalone ? (
          <div className={styles.plainSurface} role={role} aria-modal aria-label={title}>
            {pane}
          </div>
        ) : (
          <GlassPopover padding="none" layout="dialog" role={role} aria-modal aria-label={title}>
            {pane}
          </GlassPopover>
        )}
      </div>
    </div>
  );
}

type ModalProps = {
  title: string;
  description?: string;
  plain?: boolean;
  layout?: DialogLayout;
  onClose: () => void;
} & (
  | { mode: "alert"; dismissLabel: string }
  | { mode: "confirm"; confirmLabel: string; cancelLabel: string; onConfirm: () => void }
);

export function Modal(props: ModalProps) {
  return (
    <DialogFrame
      title={props.title}
      description={props.description}
      size="alert"
      layout={props.layout}
      role="alertdialog"
      plain={props.plain}
      footer={
        <>
          {props.mode === "confirm" ? (
            <div className={styles.slot}>
              <Button variant="frost" size="large" plain={props.plain} onClick={props.onClose}>
                {props.cancelLabel}
              </Button>
            </div>
          ) : null}
          <div className={styles.slot}>
            <Button
              variant={props.mode === "confirm" ? "accent" : "action"}
              size="large"
              plain={props.plain}
              onClick={props.mode === "confirm" ? props.onConfirm : props.onClose}
            >
              {props.mode === "confirm" ? props.confirmLabel : props.dismissLabel}
            </Button>
          </div>
        </>
      }
    />
  );
}
