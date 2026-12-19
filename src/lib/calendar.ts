export const DAY_MS = 86_400_000;
const formatter = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit",
});

export function shanghaiDay(at: Date | number = Date.now()): string {
  return formatter.format(at);
}

export function untilShanghaiMidnight(now: number): number {
  return Date.parse(shanghaiDay(now) + "T00:00:00+08:00") + DAY_MS - now;
}
