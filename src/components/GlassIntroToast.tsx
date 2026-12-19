import { VISUAL_GLASS_TOAST_MS } from "../config";
import { Toaster } from "./Toaster";
import { useVisualMode } from "./VisualModeProvider";

export function GlassIntroToast() {
  const { glassNotice, dismissGlassNotice, setMode } = useVisualMode();
  return (
    <Toaster
      anchor
      notice={glassNotice}
      durationMs={VISUAL_GLASS_TOAST_MS}
      onClose={dismissGlassNotice}
      onAction={() => setMode("minimal")}
    />
  );
}
