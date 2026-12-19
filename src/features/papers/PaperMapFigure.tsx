import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { Button } from "../../components/Button";
import { copy } from "../../copy";
import styles from "./PaperMapFigure.module.css";

export function PaperMapFigure({
  src,
  title,
  compact = false,
}: {
  src: string;
  title: string | null;
  compact?: boolean;
}) {
  const [zoomed, setZoomed] = useState(false);
  const label = title?.trim() || copy.paperMapTitleFallback;

  useEffect(() => {
    if (!zoomed) return;
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") setZoomed(false);
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [zoomed]);

  return (
    <figure className={`${styles.figure} ${compact ? styles.compact : ""}`}>
      <figcaption className={styles.head}>
        <span className={styles.title}>{label}</span>
        <Button variant="local" size="compact" onClick={() => setZoomed(true)}>
          {copy.paperMapZoom}
        </Button>
      </figcaption>

      <button
        type="button"
        className={styles.frame}
        aria-label={`${label} · ${copy.paperMapZoom}`}
        onClick={() => setZoomed(true)}
      >
        <img className={styles.img} src={src} alt={label} loading="eager" decoding="async" />
      </button>

      {zoomed
        ? createPortal(
            <div
              className={styles.overlay}
              role="dialog"
              aria-modal="true"
              aria-label={label}
              onClick={() => setZoomed(false)}
            >
              <div className={styles.dialog} onClick={(event) => event.stopPropagation()}>
                <div className={styles.dialogHead}>
                  <span className={styles.title}>{label}</span>
                  <Button variant="local" size="compact" onClick={() => setZoomed(false)}>
                    {copy.paperMapZoomClose}
                  </Button>
                </div>
                <div className={styles.dialogBody}>
                  <img className={styles.zoomImg} src={src} alt={label} />
                </div>
              </div>
            </div>,
            document.body,
          )
        : null}
    </figure>
  );
}
