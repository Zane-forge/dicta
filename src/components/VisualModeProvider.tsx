import { createContext, useCallback, useContext, useMemo, useRef, useState, type ReactNode } from "react";
import { copy } from "../copy";
import { applyAppearance, readAppearance, writeAppearance, type Appearance } from "../lib/appearance";
import {
  applyFontPreference,
  readFontPreference,
  writeFontPreference,
  type FontPreference,
} from "../lib/fontPreference";
import {
  applyVisualMode,
  commitVisualMode,
  ensureGlassIntroduced,
  peekGlassIntroduced,
  readVisualMode,
  type VisualMode,
} from "../lib/visualMode";
import type { ToastNotice } from "./Toaster";

type VisualModeContextValue = {
  mode: VisualMode;
  setMode: (mode: VisualMode) => void;
  appearance: Appearance;
  setAppearance: (appearance: Appearance) => void;
  fontPreference: FontPreference;
  setFontPreference: (fontPreference: FontPreference) => void;
  glassIntroduced: boolean;
  glassNotice: ToastNotice | null;
  dismissGlassNotice: () => void;
};

const VisualModeContext = createContext<VisualModeContextValue | null>(null);

export function VisualModeProvider({ children }: { children: ReactNode }) {
  const [mode, setModeState] = useState<VisualMode>(() => readVisualMode());
  const [appearance, setAppearanceState] = useState<Appearance>(() => readAppearance());
  const [fontPreference, setFontPreferenceState] = useState<FontPreference>(() => readFontPreference());
  const [glassIntroduced, setGlassIntroduced] = useState(() => ensureGlassIntroduced());
  const [glassNotice, setGlassNotice] = useState<ToastNotice | null>(null);
  const modeRef = useRef(mode);
  modeRef.current = mode;

  const setMode = useCallback((next: VisualMode) => {
    if (modeRef.current === next) return;
    applyVisualMode(next);
    const { firstRich } = commitVisualMode(next);
    modeRef.current = next;
    setModeState(next);
    if (firstRich) {
      setGlassIntroduced(true);
      setGlassNotice({
        tone: "success",
        message: copy.visualModeGlassOn,
        actionLabel: copy.visualModeRevert,
        token: Date.now(),
      });
      return;
    }
    if (next === "minimal") setGlassNotice(null);
  }, []);

  const setAppearance = useCallback((next: Appearance) => {
    applyAppearance(next);
    writeAppearance(next);
    setAppearanceState(next);
  }, []);

  const setFontPreference = useCallback((next: FontPreference) => {
    applyFontPreference(next);
    writeFontPreference(next);
    setFontPreferenceState(next);
  }, []);

  const dismissGlassNotice = useCallback(() => setGlassNotice(null), []);

  const value = useMemo(
    () => ({
      mode,
      setMode,
      appearance,
      setAppearance,
      fontPreference,
      setFontPreference,
      glassIntroduced,
      glassNotice,
      dismissGlassNotice,
    }),
    [mode, setMode, appearance, setAppearance, fontPreference, setFontPreference, glassIntroduced, glassNotice, dismissGlassNotice],
  );

  return <VisualModeContext.Provider value={value}>{children}</VisualModeContext.Provider>;
}

export function useVisualMode(): VisualModeContextValue {
  const value = useContext(VisualModeContext);
  if (value) return value;
  return {
    mode: readVisualMode(),
    setMode: () => undefined,
    appearance: readAppearance(),
    setAppearance: () => undefined,
    fontPreference: readFontPreference(),
    setFontPreference: () => undefined,
    glassIntroduced: peekGlassIntroduced(),
    glassNotice: null,
    dismissGlassNotice: () => undefined,
  };
}
