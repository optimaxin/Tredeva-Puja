import AsyncStorage from "@react-native-async-storage/async-storage";
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import type { TextStyle } from "react-native";
import { useTheme } from "@tredeva/app-kit";
import { useT } from "../hooks/use-customer";
import { fontsFor, type FontSet } from "./fonts";

/** Colour tokens. Every text pair meets WCAG AA; saffron never carries light text. */
export interface Palette {
  bg: string;
  card: string;
  tint: string;
  text: string;
  textSecondary: string;
  textMuted: string;
  action: string;
  onAction: string;
  saffron: string;
  onSaffron: string;
  gold: string;
  success: string;
  error: string;
  info: string;
  line: string;
}

/** Web palette (frontend/src/styles/tokens.css): indigo + gold + saffron on ivory. "Ink" variants are the AA-safe text colours. */
export const lightPalette: Palette = {
  bg: "#faf6ee",
  card: "#fefcf8",
  tint: "#f3ede0",
  text: "#1a1724",
  textSecondary: "#4a4a5a",
  textMuted: "#6b667a",
  action: "#1b1464",
  onAction: "#ede8df",
  saffron: "#e8652e",
  onSaffron: "#0d0a2e",
  gold: "#7a5c0e",
  success: "#166534",
  error: "#b91c1c",
  info: "#1d4ed8",
  line: "#e6dfd0",
};

export const darkPalette: Palette = {
  bg: "#0d0a2e",
  card: "#161032",
  tint: "#211a4a",
  text: "#ede8df",
  textSecondary: "#b4aec6",
  textMuted: "#9b95b0",
  action: "#c9a84c",
  onAction: "#0d0a2e",
  saffron: "#e8652e",
  onSaffron: "#0d0a2e",
  gold: "#c9a84c",
  success: "#4ade80",
  error: "#f87171",
  info: "#60a5fa",
  line: "#2a2358",
};

/** Hero band tones: always the web's dark indigo gradient, in both themes. */
export const hero = {
  gradient: ["#0d0a2e", "#1b1464", "#2d1f8e"] as const,
  text: "#ede8df",
  muted: "#9b95b0",
  gold: "#c9a84c",
  goldLight: "#e0c068",
  saffron: "#e8652e",
  border: "rgba(255,255,255,0.14)",
};

/** Spacing scale in dp (§5.3). */
export const space = { xs: 4, sm: 8, md: 12, lg: 16, xl: 24, xxl: 32, huge: 48 } as const;
export const radius = { input: 8, button: 12, card: 16, sheet: 24, full: 999 } as const;
export const TARGET = 48;

export type TextSize = "normal" | "large" | "xlarge";
export const TEXT_SCALE: Record<TextSize, number> = { normal: 1, large: 1.15, xlarge: 1.3 };
const KEY = "tredeva.textSize";

/** Type styles from §5.2: [size, line height, weight]. Hindi line height is at least 1.6x the size. */
const STYLES = {
  display: [28, 40, "heading"],
  title: [22, 32, "heading"],
  subtitle: [18, 28, "bodyBold"],
  body: [16, 26, "body"],
  caption: [13, 21, "body"],
  price: [20, 28, "bodyBold"],
  label: [16, 24, "bodyBold"],
} as const;
export type TypeStyle = keyof typeof STYLES;

interface Design {
  c: Palette;
  f: FontSet;
  dark: boolean;
  textSize: TextSize;
  setTextSize: (s: TextSize) => void;
  /** Resolved text style for a role, scaled by the in-app text size setting. */
  type: (role: TypeStyle) => TextStyle;
}

const Ctx = createContext<Design | null>(null);

export function DesignProvider({ children }: { children: ReactNode }) {
  const theme = useTheme();
  const { locale } = useT();
  const [textSize, setSize] = useState<TextSize>("normal");
  useEffect(() => {
    let live = true;
    void AsyncStorage.getItem(KEY).then((v) => {
      if (live && (v === "normal" || v === "large" || v === "xlarge")) setSize(v);
    });
    return () => { live = false; };
  }, []);
  const setTextSize = useCallback((s: TextSize) => {
    setSize(s);
    void AsyncStorage.setItem(KEY, s);
  }, []);
  const value = useMemo<Design>(() => {
    const dark = theme.name === "dark";
    const f = fontsFor(locale);
    const k = TEXT_SCALE[textSize];
    return {
      c: dark ? darkPalette : lightPalette,
      f,
      dark,
      textSize,
      setTextSize,
      type: (role) => {
        const [size, line, face] = STYLES[role];
        // Devanagari: no italics, no letter-spacing, no all-caps; weight carries emphasis.
        return { fontSize: size * k, lineHeight: line * k, fontFamily: f[face], fontStyle: "normal", letterSpacing: 0 };
      },
    };
  }, [theme.name, locale, textSize, setTextSize]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useDesign(): Design {
  const v = useContext(Ctx);
  if (!v) throw new Error("useDesign must be used inside DesignProvider");
  return v;
}
