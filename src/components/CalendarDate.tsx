import { useEffect, useState } from "react";
import { shanghaiDay, untilShanghaiMidnight } from "../lib/calendar";

/** A supplied day takes precedence over the live Shanghai calendar. */
export function CalendarDate({ day, separator = ".", className }: {
  day?: string;
  separator?: string;
  className?: string;
}) {
  const [today, setToday] = useState(() => shanghaiDay());
  useEffect(() => {
    if (day) return;
    let timer: number;
    function refresh() {
      window.clearTimeout(timer);
      const now = Date.now();
      setToday(shanghaiDay(now));
      timer = window.setTimeout(refresh, untilShanghaiMidnight(now));
    }
    refresh();
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [day]);

  const date = day || today;
  return <time className={className} dateTime={date}>{date.slice(5).replace("-", separator)}</time>;
}
