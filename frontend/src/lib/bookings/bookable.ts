import type { BookingMode } from "@/lib/api/bookings";
import type { ModeInfo, PujaDetail } from "@/lib/catalog/types";

/** What the booking flow needs from a catalog puja (serialisable, so a server page can pass it). */
export interface BookablePuja {
  id: string;
  slug: string;
  nameEn: string;
  nameHi: string;
  modes: { mode: BookingMode; durationMinutes: number; basePricePaise: number }[];
}

/** Only modes with a price can be booked (the API refuses an unpriced puja: PUJA_NOT_BOOKABLE). */
export function pricedModes(modes: readonly ModeInfo[]): BookablePuja["modes"] {
  return modes.flatMap((m) =>
    m.basePricePaise === null
      ? []
      : [
          {
            mode: m.mode,
            durationMinutes: m.durationMinutes,
            basePricePaise: m.basePricePaise,
          },
        ],
  );
}

export const toBookable = (
  p: Pick<PujaDetail, "id" | "slug" | "nameEn" | "nameHi" | "modes">,
): BookablePuja => ({
  id: p.id,
  slug: p.slug,
  nameEn: p.nameEn,
  nameHi: p.nameHi,
  modes: pricedModes(p.modes),
});

export const isBookable = (p: Pick<PujaDetail, "modes">): boolean =>
  pricedModes(p.modes).length > 0;
