import type { Locale } from "@tredeva/shared";

/**
 * Font families registered in the root layout (DESIGN.md §5.2). Bundled, never downloaded, so text does not reflow.
 * Hindi: Noto Serif Devanagari headings, Noto Sans Devanagari body. English: Playfair Display headings, Inter body.
 */
export interface FontSet {
  heading: string;
  body: string;
  bodyMedium: string;
  bodyBold: string;
}

const hindi: FontSet = {
  heading: "NotoSerifDevanagari_600SemiBold",
  body: "NotoSansDevanagari_400Regular",
  bodyMedium: "NotoSansDevanagari_500Medium",
  bodyBold: "NotoSansDevanagari_700Bold",
};
const english: FontSet = {
  heading: "PlayfairDisplay_600SemiBold",
  body: "Inter_400Regular",
  bodyMedium: "Inter_500Medium",
  bodyBold: "Inter_700Bold",
};

export const fontsFor = (locale: Locale): FontSet => (locale === "hi" ? hindi : english);
