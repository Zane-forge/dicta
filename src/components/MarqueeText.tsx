import { useLayoutEffect, useRef, useState, type CSSProperties, type Ref } from "react";
import styles from "./MarqueeText.module.css";

/** 像素/秒的默认走马灯匀速阅读速度，以及首尾停顿补偿时间（秒）。 */
const MARQUEE_PX_PER_SEC = 34;
const MARQUEE_PAUSE_SEC = 1.8;
const MARQUEE_MIN_DURATION_SEC = 3.2;

export function MarqueeText({
  text,
  active = false,
  className = "",
  trackClassName = "",
  trackRef: externalTrackRef,
}: {
  text: string;
  active?: boolean;
  className?: string;
  trackClassName?: string;
  trackRef?: Ref<HTMLSpanElement>;
}) {
  const viewportRef = useRef<HTMLSpanElement>(null);
  const trackRef = useRef<HTMLSpanElement>(null);
  const [overflow, setOverflow] = useState(0);

  function setTrackNode(node: HTMLSpanElement | null) {
    trackRef.current = node;
    if (typeof externalTrackRef === "function") externalTrackRef(node);
    else if (externalTrackRef && typeof externalTrackRef === "object") {
      (externalTrackRef as { current: HTMLSpanElement | null }).current = node;
    }
  }

  useLayoutEffect(() => {
    const viewport = viewportRef.current;
    const track = trackRef.current;
    if (!viewport || !track) return;

    const measure = () => {
      const diff = Math.ceil(track.scrollWidth - viewport.clientWidth);
      setOverflow(diff > 1 ? diff : 0);
    };

    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(viewport);
    observer.observe(track);
    return () => observer.disconnect();
  }, [text]);

  const shouldScroll = active && overflow > 0;
  const durationSec = Math.max(MARQUEE_MIN_DURATION_SEC, overflow / MARQUEE_PX_PER_SEC + MARQUEE_PAUSE_SEC);
  const style = shouldScroll
    ? ({
        "--marquee-shift": `${-overflow}px`,
        "--marquee-duration": `${durationSec.toFixed(2)}s`,
      } as CSSProperties)
    : undefined;

  return (
    <span
      ref={viewportRef}
      className={[styles.viewport, className].filter(Boolean).join(" ")}
      style={style}
      title={overflow > 0 ? text : undefined}
    >
      <span
        ref={setTrackNode}
        className={[shouldScroll ? styles.trackActive : styles.trackIdle, trackClassName].filter(Boolean).join(" ")}
      >
        {text}
      </span>
    </span>
  );
}
