import {
  Noto_Sans_Bengali,
  Noto_Sans_Gujarati,
  Noto_Sans_Tamil,
  Noto_Sans_Telugu,
} from "next/font/google";

/*
 * Regional script faces. All four expose the SAME CSS variable (--font-noto-regional), and the
 * layout puts only the ACTIVE locale's class on <html>, so a visitor never downloads another
 * script's font. Not preloaded; each is subsetted to its own script (Latin glyphs come from DM Sans),
 * and the browser fetches the file only when that script is on the page.
 * Marathi uses the existing Devanagari faces (see layout.tsx), so it has no entry here.
 * Add a language with a new script: add one loader here and one line in `regionalFontClass`.
 */
// next/font needs literal options (no spreads, no shared objects).
const telugu = Noto_Sans_Telugu({
  subsets: ["telugu"],
  variable: "--font-noto-regional",
  display: "swap",
  preload: false,
});
const tamil = Noto_Sans_Tamil({
  subsets: ["tamil"],
  variable: "--font-noto-regional",
  display: "swap",
  preload: false,
});
const bengali = Noto_Sans_Bengali({
  subsets: ["bengali"],
  variable: "--font-noto-regional",
  display: "swap",
  preload: false,
});
const gujarati = Noto_Sans_Gujarati({
  subsets: ["gujarati"],
  variable: "--font-noto-regional",
  display: "swap",
  preload: false,
});

const BY_SCRIPT: Record<string, string> = {
  Telugu: telugu.variable,
  Tamil: tamil.variable,
  Bengali: bengali.variable,
  Gujarati: gujarati.variable,
};

/** CSS-variable class for the locale's script font, or "" when Latin/Devanagari (handled elsewhere). */
export function regionalFontClass(script: string): string {
  return BY_SCRIPT[script] ?? "";
}
