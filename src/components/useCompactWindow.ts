import { useEffect, useState } from "react";
import { MIN_WINDOW_HEIGHT, MIN_WINDOW_WIDTH } from "../config";

const COMPACT_QUERY = `(max-width: ${MIN_WINDOW_WIDTH - 1}px), (max-height: ${MIN_WINDOW_HEIGHT - 1}px)`;

export function useCompactWindow(): boolean {
  const [compact, setCompact] = useState(() =>
    typeof window !== "undefined" && typeof window.matchMedia === "function"
      ? window.matchMedia(COMPACT_QUERY).matches
      : false,
  );

  useEffect(() => {
    const media = window.matchMedia(COMPACT_QUERY);
    const onChange = () => setCompact(media.matches);
    onChange();
    media.addEventListener("change", onChange);
    return () => media.removeEventListener("change", onChange);
  }, []);

  return compact;
}
