import type { ReactNode } from "react";
import { Button } from "./Button";
import { GlassPopover } from "./GlassPopover";
import styles from "./Modal.module.css";

export type DialogSize = "alert" | "auth" | "legal" | "settings" | "import" | "importWide";
export type DialogLayout = "overlay" | "standalone";

export function DialogFrame({
  title,
  titleBadge,
  description,
  size = "alert",
  layout = "overlay",
  role = "dialog",
  plain = false,
  footerAlign = "stretch",
  headerAction,
  children,
  footer,
}: {
  title: string;
  titleBadge?: ReactNode;
  description?: string;
  size?: DialogSize;
  layout?: DialogLayout;
  role?: "dialog" | "alertdialog";
  plain?: boolean;
  footerAlign?: "stretch" | "end";
  headerAction?: ReactNode;
  children?: ReactNode;
  footer?: ReactNode;
}) {
  const stageClass =
    size === "auth"
      ? `${styles.stage} ${styles.stageAuth}`
      : size === "legal"
        ? `${styles.stage} ${styles.stageLegal}`
        : size === "settings"
          ? `${styles.stage} ${styles.stageSettings}`
          : size === "import"
            ? `${styles.stage} ${styles.stageImport}`
            : size === "importWide"
              ? `${styles.stage} ${styles.stageImportWide}`
              : styles.stage;

  const standalone = layout === "standalone";
  const paneClass = standalone ? `${styles.pane} ${styles.standalonePane}` : styles.pane;
  const footerClass = footerAlign === "end" ? `${styles.footer} ${styles.footerEnd}` : styles.footer;

  const pane = (
    <div className={paneClass}>
      <div className={styles.headRow}>
        <div className={styles.copy}>
          <div className={styles.titleLine}>
            <h2 className={styles.title}>{title}</h2>
            {titleBadge ? <span className={styles.titleBadge}>{titleBadge}</span> : null}
          </div>
          {description ? <p className={styles.description}>{description}</p> : null}
        </div>
        {headerAction ? <div className={styles.headAction}>{headerAction}</div> : null}
      </div>
      {children ? <div className={styles.content}>{children}</div> : null}
      {footer ? <div className={footerClass}>{footer}</div> : null}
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
  | {
      mode: "confirm";
      confirmLabel: string;
      cancelLabel: string;
      onConfirm: () => void;
      primaryButton?: "confirm" | "cancel";
    }
);

export function Modal(props: ModalProps) {
  const cancelIsPrimary = props.mode === "confirm" && props.primaryButton === "cancel";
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
              <Button
                variant={cancelIsPrimary ? "accent" : "frost"}
                size="large"
                plain={props.plain}
                onClick={props.onClose}
              >
                {props.cancelLabel}
              </Button>
            </div>
          ) : null}
          <div className={styles.slot}>
            <Button
              variant={
                props.mode === "confirm"
                  ? cancelIsPrimary
                    ? "frost"
                    : "accent"
                  : "action"
              }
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
