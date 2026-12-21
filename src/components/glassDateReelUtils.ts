export type GlassDateReelMode = "date" | "time" | "datetime";

export interface ReelParts {
  year: number;
  month: number; // 1..12
  day: number; // 1..31
  hour: number; // 0..23
  minute: number; // 0..59
}

export function daysInMonth(year: number, month: number): number {
  return new Date(year, month, 0).getDate();
}

export function clampDay(year: number, month: number, day: number): number {
  const max = daysInMonth(year, month);
  return Math.min(Math.max(1, day), max);
}

export function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

export function defaultParts(now: Date = new Date(), minuteStep = 1): ReelParts {
  const step = Math.max(1, Math.min(30, Math.floor(minuteStep)));
  const minute = Math.floor(now.getMinutes() / step) * step;
  return {
    year: now.getFullYear(),
    month: now.getMonth() + 1,
    day: now.getDate(),
    hour: now.getHours(),
    minute,
  };
}

export function parseReelValue(
  value: string | null | undefined,
  mode: GlassDateReelMode,
  fallbackNow: Date = new Date(),
  minuteStep = 1,
): ReelParts {
  const base = defaultParts(fallbackNow, minuteStep);
  if (!value) return base;

  const trimmed = value.trim();
  if (mode === "date") {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
    if (!match) return base;
    const year = Number(match[1]);
    const month = Math.min(12, Math.max(1, Number(match[2])));
    const day = clampDay(year, month, Number(match[3]));
    return { ...base, year, month, day };
  }

  if (mode === "time") {
    const match = /^(\d{2}):(\d{2})$/.exec(trimmed);
    if (!match) return base;
    const hour = Math.min(23, Math.max(0, Number(match[1])));
    const minute = Math.min(59, Math.max(0, Number(match[2])));
    return { ...base, hour, minute };
  }

  const match = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})/.exec(trimmed);
  if (!match) return base;
  const year = Number(match[1]);
  const month = Math.min(12, Math.max(1, Number(match[2])));
  const day = clampDay(year, month, Number(match[3]));
  const hour = Math.min(23, Math.max(0, Number(match[4])));
  const minute = Math.min(59, Math.max(0, Number(match[5])));
  return { year, month, day, hour, minute };
}

export function serializeReelValue(parts: ReelParts, mode: GlassDateReelMode): string {
  const day = clampDay(parts.year, parts.month, parts.day);
  const dateStr = `${parts.year}-${pad2(parts.month)}-${pad2(day)}`;
  const timeStr = `${pad2(parts.hour)}:${pad2(parts.minute)}`;
  if (mode === "date") return dateStr;
  if (mode === "time") return timeStr;
  return `${dateStr}T${timeStr}`;
}

export function formatReelDisplay(
  value: string | null,
  mode: GlassDateReelMode,
  locale = "zh-CN",
): string | null {
  if (!value) return null;
  const parts = parseReelValue(value, mode);
  const isZh = locale.toLowerCase().startsWith("zh");
  const datePart = isZh
    ? `${parts.year} 年 ${parts.month} 月 ${parts.day} 日`
    : `${parts.year}/${pad2(parts.month)}/${pad2(parts.day)}`;
  const timePart = `${pad2(parts.hour)}:${pad2(parts.minute)}`;
  if (mode === "date") return datePart;
  if (mode === "time") return timePart;
  return `${datePart} ${timePart}`;
}

export function buildMinuteOptions(minuteStep = 1): number[] {
  const step = Math.max(1, Math.min(30, Math.floor(minuteStep)));
  const out: number[] = [];
  for (let m = 0; m < 60; m += step) {
    out.push(m);
  }
  return out;
}
