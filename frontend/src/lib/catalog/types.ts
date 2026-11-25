/**
 * Public catalog types. Mirrors docs/PHASE4_CONTRACT.md ("Types"). Both languages always come back from the
 * API, so one cached response serves every locale; the page picks the text.
 */
export type PujaMode = "offline" | "online";

export interface Ref {
  slug: string;
  nameEn: string;
  nameHi: string;
}

export interface ModeInfo {
  mode: PujaMode;
  durationMinutes: number;
  basePricePaise: number | null;
}

export interface TaxonomySummary {
  id: string;
  slug: string;
  nameEn: string;
  nameHi: string;
  descriptionEn: string | null;
  descriptionHi: string | null;
  imageUrl: string | null;
  pujaCount: number;
}
export type CategorySummary = TaxonomySummary;
export type DeitySummary = TaxonomySummary;

export interface PujaSummary {
  id: string;
  slug: string;
  nameEn: string;
  nameHi: string;
  shortDescriptionEn: string | null;
  shortDescriptionHi: string | null;
  imageUrl: string | null;
  category: Ref | null;
  deity: Ref | null;
  modes: ModeInfo[];
  fromPricePaise: number | null;
}

export interface PujaHit extends PujaSummary {
  matchedAlias: string | null;
}

export interface PujaFaq {
  qEn: string;
  qHi: string;
  aEn: string;
  aHi: string;
}

export interface PujaDetail extends PujaSummary {
  descriptionEn: string | null;
  descriptionHi: string | null;
  benefitsEn: string[];
  benefitsHi: string[];
  faqs: PujaFaq[];
  aliases: string[];
  related: PujaSummary[];
  publishedAt: string;
  updatedAt: string;
}

export interface FestivalSummary {
  id: string;
  slug: string;
  nameEn: string;
  nameHi: string;
  descriptionEn: string | null;
  descriptionHi: string | null;
  startsOn: string;
  endsOn: string;
  imageUrl: string | null;
}

export interface Festival extends FestivalSummary {
  pujas: PujaSummary[];
}

export interface PujaListPage {
  items: PujaSummary[];
  nextCursor: string | null;
}

export interface SlugEntry {
  slug: string;
  updatedAt: string;
}
