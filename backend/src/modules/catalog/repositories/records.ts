import type { PujaFaqRow, PujaMode, PujaStatus } from '../../../db/schema/catalog.js';

export type { TxAudit } from '../../pandits/repositories/records.js';

export interface RefRecord {
  id: string;
  slug: string;
  nameEn: string;
  nameHi: string;
}

export interface ModeRecord {
  mode: PujaMode;
  durationMinutes: number;
  basePricePaise: number | null;
}

export interface TaxonomyRecord {
  id: string;
  slug: string;
  nameEn: string;
  nameHi: string;
  descriptionEn: string | null;
  descriptionHi: string | null;
  imageKey: string | null;
  position: number;
  active: boolean;
  /** Published pujas that reference it. */
  pujaCount: number;
}

export interface PujaRecord {
  id: string;
  slug: string;
  status: PujaStatus;
  categoryId: string | null;
  deityId: string | null;
  nameEn: string;
  nameHi: string;
  shortDescriptionEn: string | null;
  shortDescriptionHi: string | null;
  descriptionEn: string | null;
  descriptionHi: string | null;
  benefitsEn: string[];
  benefitsHi: string[];
  faqs: PujaFaqRow[];
  imageKey: string | null;
  samagriKitId: string | null;
  attributes: Record<string, unknown>;
  position: number;
  publishedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

/** A puja with everything the API needs to render it. `modes` are sorted offline, online. */
export interface PujaView extends PujaRecord {
  category: RefRecord | null;
  deity: RefRecord | null;
  modes: ModeRecord[];
  /** Aliases as entered, in a stable order. */
  aliases: string[];
}

export interface PujaHitRecord {
  puja: PujaView;
  matchedAlias: string | null;
  score: number;
}

export interface PujaListItemRecord {
  id: string;
  slug: string;
  status: PujaStatus;
  nameEn: string;
  nameHi: string;
  categoryId: string | null;
  deityId: string | null;
  priced: boolean;
  updatedAt: Date;
}

export interface FestivalRecord {
  id: string;
  slug: string;
  nameEn: string;
  nameHi: string;
  descriptionEn: string | null;
  descriptionHi: string | null;
  startsOn: string;
  endsOn: string;
  imageKey: string | null;
  published: boolean;
  /** Linked puja ids in display order. */
  pujaIds: string[];
}
