import { Caveat } from "next/font/google";

/**
 * Handwritten annotation face (design.md §12 craft touch). Imported ONLY by the home
 * route, so its @font-face and download never reach other pages. Latin only: in Hindi the
 * note falls back to the Devanagari display face (see <ScriptNote>).
 */
export const caveat = Caveat({
  subsets: ["latin"],
  weight: ["500"],
  variable: "--font-caveat",
  display: "swap",
  preload: false,
});
