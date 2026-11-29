import type { MantraMarker } from "@/lib/library/types";
import { mantraLines, type MantraLanguage } from "@/lib/library/player/markers";
import { cn } from "@/lib/utils";

/**
 * The chant on screen, synced to the markers: Devanagari large and first, the transliteration and
 * (in English mode) the meaning smaller below. Sits above the controls on a scrim, never blocks
 * taps (pointer-events-none). Renders nothing between mantras.
 */
export function MantraOverlay({
  mantra,
  language,
  className,
}: {
  mantra: MantraMarker | null;
  language: MantraLanguage;
  className?: string;
}) {
  if (!mantra) return null;
  const { primary, secondary } = mantraLines(mantra, language);
  return (
    <div
      data-testid="mantra-overlay"
      className={cn(
        "pointer-events-none absolute inset-x-0 bottom-16 z-10 flex justify-center px-3 sm:bottom-20 sm:px-6",
        className,
      )}
    >
      <div className="max-w-[40rem] rounded-lg bg-indigo-deep/80 px-4 py-3 text-center backdrop-blur-[6px] sm:px-6">
        <p lang="hi" className="font-hindi text-xl leading-[1.5] text-gold sm:text-3xl">
          {primary}
        </p>
        {secondary.map((line, i) => (
          <p
            key={i}
            className={cn(
              "mt-1 text-base leading-snug text-on-dark sm:text-lg",
              i > 0 && "text-on-dark-muted",
            )}
          >
            {line}
          </p>
        ))}
      </div>
    </div>
  );
}
