export const CAROUSEL_SWIPE_THRESHOLD_PX = 42;

export function normalizeCarouselIndex(index: number, count: number, loop: boolean): number {
  if (count <= 0) return 0;
  const safe = Number.isFinite(index) ? Math.trunc(index) : 0;
  if (loop) return ((safe % count) + count) % count;
  return Math.max(0, Math.min(count - 1, safe));
}

export function stepCarouselIndex(
  current: number,
  delta: number,
  count: number,
  loop: boolean,
): number {
  if (count <= 0) return 0;
  const base = normalizeCarouselIndex(current, count, loop);
  if (!loop) {
    return Math.max(0, Math.min(count - 1, base + delta));
  }
  return normalizeCarouselIndex(base + delta, count, true);
}

export function resolveSwipeDelta(
  dx: number,
  threshold: number = CAROUSEL_SWIPE_THRESHOLD_PX,
): -1 | 0 | 1 {
  if (dx <= -threshold) return 1;
  if (dx >= threshold) return -1;
  return 0;
}

export function applyEdgeResistance(
  dx: number,
  activeIndex: number,
  count: number,
  loop: boolean,
): number {
  if (loop || count <= 1) return dx;
  const atStartEdge = activeIndex <= 0 && dx > 0;
  const atEndEdge = activeIndex >= count - 1 && dx < 0;
  return atStartEdge || atEndEdge ? dx * 0.28 : dx;
}
