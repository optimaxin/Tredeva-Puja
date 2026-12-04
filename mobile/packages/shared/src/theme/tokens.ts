/**
 * Design tokens for native, mirrored from frontend/src/styles/tokens.css (design.md §2-§15, with the
 * AA-safe "-ink" variants). Keep in sync by hand: tokens.test.ts guards the values against the CSS file
 * when it is reachable.
 */
export const colors = {
  indigoDeep: "#0d0a2e",
  indigo: "#1b1464",
  indigoLight: "#2d1f8e",
  gold: "#c9a84c",
  goldLight: "#e0c068",
  goldPale: "#e8d88c",
  saffron: "#e8652e",
  ivory: "#faf6ee",
  cream: "#f3ede0",
  warmWhite: "#fefcf8",
  darkSurface: "#161032",
  darkSurfaceElevated: "rgba(255,255,255,0.06)",
  darkBorder: "rgba(255,255,255,0.10)",
  textPrimary: "#1a1724",
  textSecondary: "#4a4a5a",
  textMuted: "#6b667a",
  textOnDark: "#ede8df",
  textOnDarkMuted: "#9b95b0",
  success: "#16a34a",
  warning: "#ca8a04",
  error: "#dc2626",
  info: "#2563eb",
  goldInk: "#7a5c0e",
  saffronInk: "#a63d0e",
  successInk: "#166534",
  warningInk: "#854d0e",
  errorInk: "#b91c1c",
  infoInk: "#1d4ed8",
} as const;

export const radii = { sm: 8, md: 12, lg: 16, xl: 24, pill: 100 } as const;
export const spacing = { xs: 4, sm: 8, md: 12, lg: 16, xl: 24, xxl: 32 } as const;
/** Minimum touch target (dp); the pandit app uses `touchTargetLarge`. */
export const touchTarget = 44;
export const touchTargetLarge = 56;

export const fontFamilies = {
  heading: "CormorantGaramond",
  body: "DMSans",
  devanagari: "TiroDevanagariHindi",
} as const;

export interface Theme {
  name: "light" | "dark";
  background: string;
  surface: string;
  text: string;
  textMuted: string;
  border: string;
  primary: string;
  onPrimary: string;
  accent: string;
  danger: string;
}

export const lightTheme: Theme = {
  name: "light",
  background: colors.ivory,
  surface: colors.warmWhite,
  text: colors.textPrimary,
  textMuted: colors.textMuted,
  border: "rgba(26,23,36,0.12)",
  primary: colors.indigo,
  onPrimary: colors.textOnDark,
  accent: colors.goldInk,
  danger: colors.errorInk,
};

export const darkTheme: Theme = {
  name: "dark",
  background: colors.indigoDeep,
  surface: colors.darkSurface,
  text: colors.textOnDark,
  textMuted: colors.textOnDarkMuted,
  border: colors.darkBorder,
  primary: colors.gold,
  onPrimary: colors.indigoDeep,
  accent: colors.gold,
  danger: "#f87171",
};
