import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
} from "react";
import {
  applyEdgeResistance,
  normalizeCarouselIndex,
  resolveSwipeDelta,
  stepCarouselIndex,
} from "./glassCarouselUtils";
import styles from "./GlassCarousel.module.css";

export interface GlassCarouselLabels {
  previous: string;
  next: string;
  pages: string;
  page: string;
  play: string;
  pause: string;
}

export interface GlassCarouselRenderMeta {
  index: number;
  active: boolean;
}

export interface GlassCarouselProps<T> {
  items: readonly T[];
  renderItem: (item: T, meta: GlassCarouselRenderMeta) => ReactNode;
  getKey?: (item: T, index: number) => string | number;
  /** Controlled 0-based active slide index. */
  value?: number;
  /** Uncontrolled initial 0-based active slide index (default 0). */
  defaultValue?: number;
  onChange?: (index: number) => void;
  /** Auto-advance interval in ms. Pass 0 or omit to disable autoplay. */
  interval?: number;
  /** Wrap around from last slide to first and vice versa (default true). */
  loop?: boolean;
  /** Enable liquid-glass curved bezel refraction & sheen (default true). */
  bend?: boolean;
  /** Pause autoplay while hovering or focusing inside the carousel (default true). */
  pauseOnHover?: boolean;
  /** Show a play/pause toggle button beside the page dots (default false). */
  showPlayToggle?: boolean;
  /** Accessible region label. */
  label?: string;
  /** Localized UI labels for controls and screen readers. */
  labels?: Partial<GlassCarouselLabels>;
  className?: string;
}

const DEFAULT_LABELS: GlassCarouselLabels = {
  previous: "上一张",
  next: "下一张",
  pages: "选择幻灯片",
  page: "幻灯片",
  play: "播放轮播",
  pause: "暂停轮播",
};

const DRAG_ACTIVATION_PX = 8;
const CLONE_PAD = 2;

function prefersReducedMotion(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return false;
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function ChevronLeftIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path
        d="M9.75 3.5L5.25 8L9.75 12.5"
        stroke="currentColor"
        strokeWidth="1.65"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function ChevronRightIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path
        d="M6.25 3.5L10.75 8L6.25 12.5"
        stroke="currentColor"
        strokeWidth="1.65"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function PlayIcon() {
  return (
    <svg width="12" height="12" viewBox="0 0 12 12" fill="none" aria-hidden="true">
      <path d="M3.2 2.25L9.55 6L3.2 9.75V2.25Z" fill="currentColor" />
    </svg>
  );
}

function PauseIcon() {
  return (
    <svg width="12" height="12" viewBox="0 0 12 12" fill="none" aria-hidden="true">
      <rect x="2.6" y="2.2" width="2.3" height="7.6" rx="0.7" fill="currentColor" />
      <rect x="7.1" y="2.2" width="2.3" height="7.6" rx="0.7" fill="currentColor" />
    </svg>
  );
}

interface TrackEntry<T> {
  item: T;
  logicalIndex: number;
  slotKey: string;
  isClone: boolean;
}

export function GlassCarousel<T>({
  items,
  renderItem,
  getKey,
  value,
  defaultValue = 0,
  onChange,
  interval = 0,
  loop = true,
  bend = true,
  pauseOnHover = true,
  showPlayToggle = false,
  label = "轮播内容",
  labels: labelOverrides,
  className,
}: GlassCarouselProps<T>) {
  const count = items.length;
  const useClones = loop && count > 1;
  const labels: GlassCarouselLabels = { ...DEFAULT_LABELS, ...labelOverrides };
  const carouselId = useId();

  const isControlled = value !== undefined;
  const [internalIndex, setInternalIndex] = useState(() => normalizeCarouselIndex(defaultValue, count, loop));
  const activeIndex = normalizeCarouselIndex(isControlled ? value : internalIndex, count, loop);

  // Track slot index (when useClones is true, real slides live at [CLONE_PAD .. CLONE_PAD + count - 1]).
  const [trackSlot, setTrackSlot] = useState(() => (useClones ? CLONE_PAD + activeIndex : activeIndex));
  const [instantSnap, setInstantSnap] = useState(false);

  const canAutoplay = interval > 0 && count > 1;
  const [userPlaying, setUserPlaying] = useState(() => canAutoplay && !prefersReducedMotion());
  const [hoverPaused, setHoverPaused] = useState(false);
  const [stageHovered, setStageHovered] = useState(false);
  const [focusPaused, setFocusPaused] = useState(false);
  const [dragOffsetPx, setDragOffsetPx] = useState(0);
  const [isDragging, setIsDragging] = useState(false);

  const dragRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    locked: "none" | "x" | "y";
    moved: boolean;
  } | null>(null);
  const suppressClickRef = useRef(false);

  const entries = useMemo<TrackEntry<T>[]>(() => {
    if (count === 0) return [];
    const baseKey = (item: T, idx: number) => String(getKey ? getKey(item, idx) : idx);
    if (!useClones) {
      return items.map((item, idx) => ({
        item,
        logicalIndex: idx,
        slotKey: `real-${baseKey(item, idx)}`,
        isClone: false,
      }));
    }
    const list: TrackEntry<T>[] = [];
    for (let i = CLONE_PAD; i >= 1; i -= 1) {
      const idx = ((count - i) % count + count) % count;
      list.push({
        item: items[idx],
        logicalIndex: idx,
        slotKey: `head-${i}-${baseKey(items[idx], idx)}`,
        isClone: true,
      });
    }
    items.forEach((item, idx) => {
      list.push({
        item,
        logicalIndex: idx,
        slotKey: `real-${baseKey(item, idx)}`,
        isClone: false,
      });
    });
    for (let i = 0; i < CLONE_PAD; i += 1) {
      const idx = i % count;
      list.push({
        item: items[idx],
        logicalIndex: idx,
        slotKey: `tail-${i}-${baseKey(items[idx], idx)}`,
        isClone: true,
      });
    }
    return list;
  }, [count, getKey, items, useClones]);

  // Keep trackSlot in sync when controlled `value` or `count` changes externally.
  useEffect(() => {
    if (!isControlled) {
      setInternalIndex((prev) => normalizeCarouselIndex(prev, count, loop));
    }
  }, [count, isControlled, loop]);

  useEffect(() => {
    const targetSlot = useClones ? CLONE_PAD + activeIndex : activeIndex;
    setTrackSlot((prev) => {
      if (!useClones) return targetSlot;
      const currentLogical = ((prev - CLONE_PAD) % count + count) % count;
      if (currentLogical === activeIndex) return prev;
      return targetSlot;
    });
  }, [activeIndex, count, useClones]);

  // Clear instantSnap right after the DOM paints the snapped position.
  useEffect(() => {
    if (!instantSnap) return;
    const raf = window.requestAnimationFrame(() => {
      setInstantSnap(false);
    });
    return () => window.cancelAnimationFrame(raf);
  }, [instantSnap]);

  useEffect(() => {
    if (!canAutoplay) {
      setUserPlaying(false);
    }
  }, [canAutoplay]);

  const commitLogical = useCallback(
    (nextLogical: number) => {
      if (!isControlled) {
        setInternalIndex(nextLogical);
      }
      if (nextLogical !== activeIndex) {
        onChange?.(nextLogical);
      }
    },
    [activeIndex, isControlled, onChange],
  );

  const goTo = useCallback(
    (nextIndex: number) => {
      if (count <= 0) return;
      const normalized = normalizeCarouselIndex(nextIndex, count, loop);
      setInstantSnap(false);
      setTrackSlot(useClones ? CLONE_PAD + normalized : normalized);
      commitLogical(normalized);
    },
    [commitLogical, count, loop, useClones],
  );

  const stepBy = useCallback(
    (delta: -1 | 1) => {
      if (count <= 1) return;
      const nextLogical = stepCarouselIndex(activeIndex, delta, count, loop);
      if (nextLogical === activeIndex && !loop) return;
      setInstantSnap(false);
      if (useClones) {
        setTrackSlot((prev) => {
          // If prev is already in clone zone (rapid clicks), normalize first.
          const base =
            prev < CLONE_PAD || prev >= CLONE_PAD + count ? CLONE_PAD + activeIndex : prev;
          return base + delta;
        });
      } else {
        setTrackSlot(nextLogical);
      }
      commitLogical(nextLogical);
    },
    [activeIndex, commitLogical, count, loop, useClones],
  );

  const goPrev = useCallback(() => stepBy(-1), [stepBy]);
  const goNext = useCallback(() => stepBy(1), [stepBy]);

  const handleTrackTransitionEnd = () => {
    if (!useClones) return;
    if (trackSlot < CLONE_PAD || trackSlot >= CLONE_PAD + count) {
      setInstantSnap(true);
      setTrackSlot(CLONE_PAD + activeIndex);
    }
  };

  const effectivelyPlaying = canAutoplay && userPlaying && !hoverPaused && !focusPaused && !isDragging;

  useEffect(() => {
    if (!effectivelyPlaying) return;
    const timer = window.setInterval(() => {
      if (!loop && activeIndex >= count - 1) {
        setUserPlaying(false);
        return;
      }
      stepBy(1);
    }, interval);
    return () => window.clearInterval(timer);
  }, [activeIndex, count, effectivelyPlaying, interval, loop, stepBy]);

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (count <= 1) return;
    if (event.key === "ArrowLeft") {
      event.preventDefault();
      goPrev();
    } else if (event.key === "ArrowRight") {
      event.preventDefault();
      goNext();
    }
  };

  const handlePointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (count <= 1 || event.button !== 0) return;
    const target = event.target as HTMLElement | null;
    if (target?.closest("[data-carousel-control='true']")) return;
    dragRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      locked: "none",
      moved: false,
    };
  };

  const handlePointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    const dx = event.clientX - drag.startX;
    const dy = event.clientY - drag.startY;
    if (drag.locked === "none") {
      if (Math.abs(dx) < DRAG_ACTIVATION_PX && Math.abs(dy) < DRAG_ACTIVATION_PX) return;
      if (Math.abs(dx) >= Math.abs(dy)) {
        drag.locked = "x";
        drag.moved = true;
        setIsDragging(true);
        try {
          event.currentTarget.setPointerCapture(event.pointerId);
        } catch {
          // Ignore capture failures in synthetic test environments.
        }
      } else {
        drag.locked = "y";
        return;
      }
    }
    if (drag.locked === "x") {
      setDragOffsetPx(applyEdgeResistance(dx, activeIndex, count, loop));
    }
  };

  const finishDrag = (event: PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    const dx = event.clientX - drag.startX;
    const wasHorizontal = drag.locked === "x";
    dragRef.current = null;
    setIsDragging(false);
    setDragOffsetPx(0);
    if (wasHorizontal) {
      suppressClickRef.current = true;
      window.setTimeout(() => {
        suppressClickRef.current = false;
      }, 0);
      const swipeDelta = resolveSwipeDelta(dx);
      if (swipeDelta === 1) {
        goNext();
      } else if (swipeDelta === -1) {
        goPrev();
      }
    }
  };

  const handleClickCapture = (event: React.MouseEvent<HTMLDivElement>) => {
    if (!suppressClickRef.current) return;
    suppressClickRef.current = false;
    event.preventDefault();
    event.stopPropagation();
  };

  if (count === 0) return null;

  const canPrev = loop || activeIndex > 0;
  const canNext = loop || activeIndex < count - 1;

  const trackStyle = {
    "--carousel-slot": trackSlot,
    "--carousel-drag": `${dragOffsetPx}px`,
  } as CSSProperties;

  const rootClassName = [
    styles.root,
    bend ? styles.bend : "",
    className ?? "",
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <div
      className={rootClassName}
      role="region"
      aria-roledescription="carousel"
      aria-label={label}
      tabIndex={0}
      onKeyDown={handleKeyDown}
      onMouseEnter={pauseOnHover ? () => setHoverPaused(true) : undefined}
      onMouseLeave={pauseOnHover ? () => setHoverPaused(false) : undefined}
      onFocusCapture={pauseOnHover ? () => setFocusPaused(true) : undefined}
      onBlurCapture={
        pauseOnHover
          ? (event) => {
              if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
                setFocusPaused(false);
              }
            }
          : undefined
      }
    >
      <div
        className={styles.stage}
        onMouseEnter={() => setStageHovered(true)}
        onMouseLeave={() => setStageHovered(false)}
      >
        <div
          className={styles.viewport}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={finishDrag}
          onPointerCancel={finishDrag}
          onClickCapture={handleClickCapture}
        >
          <div
            className={`${styles.track} ${isDragging || instantSnap ? styles.trackInstant : ""}`}
            style={trackStyle}
            onTransitionEnd={handleTrackTransitionEnd}
            aria-live={effectivelyPlaying ? "off" : "polite"}
          >
            {entries.map((entry, slotIndex) => {
              const isCentered = slotIndex === trackSlot;
              return (
                <div
                  key={entry.slotKey}
                  id={!entry.isClone ? `${carouselId}-slide-${entry.logicalIndex}` : undefined}
                  className={`${styles.slide} ${isCentered ? styles.slideActive : styles.slidePeek}`}
                  role={entry.isClone ? undefined : "group"}
                  aria-roledescription={entry.isClone ? undefined : "slide"}
                  aria-label={
                    entry.isClone ? undefined : `${labels.page} ${entry.logicalIndex + 1} / ${count}`
                  }
                  aria-hidden={!isCentered}
                  onClickCapture={
                    !isCentered
                      ? (event) => {
                          event.preventDefault();
                          event.stopPropagation();
                          if (slotIndex < trackSlot) {
                            goPrev();
                          } else {
                            goNext();
                          }
                        }
                      : undefined
                  }
                >
                  {renderItem(entry.item, { index: entry.logicalIndex, active: isCentered })}
                </div>
              );
            })}
          </div>
        </div>

        {count > 1 ? (
          <>
            <button
              type="button"
              data-carousel-control="true"
              className={`${styles.navBtn} ${styles.navPrev} ${stageHovered ? styles.navVisible : ""}`}
              aria-label={labels.previous}
              disabled={!canPrev}
              onClick={goPrev}
            >
              <ChevronLeftIcon />
            </button>

            <button
              type="button"
              data-carousel-control="true"
              className={`${styles.navBtn} ${styles.navNext} ${stageHovered ? styles.navVisible : ""}`}
              aria-label={labels.next}
              disabled={!canNext}
              onClick={goNext}
            >
              <ChevronRightIcon />
            </button>
          </>
        ) : null}
      </div>

      {count > 1 ? (
        <div className={styles.controlsBar} data-carousel-control="true">
          {canAutoplay && showPlayToggle ? (
            <button
              type="button"
              className={styles.playBtn}
              aria-label={userPlaying ? labels.pause : labels.play}
              aria-pressed={userPlaying}
              onClick={() => setUserPlaying((prev) => !prev)}
            >
              {userPlaying ? <PauseIcon /> : <PlayIcon />}
            </button>
          ) : null}

          <div
            className={styles.dotsPill}
            role="tablist"
            aria-label={labels.pages}
          >
            {items.map((_, index) => {
              const active = index === activeIndex;
              return (
                <button
                  key={index}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  aria-controls={`${carouselId}-slide-${index}`}
                  aria-label={`${labels.page} ${index + 1}`}
                  className={`${styles.dot} ${active ? styles.dotActive : ""}`}
                  onClick={() => goTo(index)}
                />
              );
            })}
          </div>
        </div>
      ) : null}
    </div>
  );
}
