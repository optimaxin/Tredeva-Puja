import type { z } from 'zod';
import type {
  adminFestivalSchema,
  adminPujaListItemSchema,
  adminPujaSchema,
  adminTaxonomySchema,
  festivalSummarySchema,
  pujaSummarySchema,
  taxonomySummarySchema,
} from './dto/schemas.js';
import type {
  FestivalRecord,
  PujaListItemRecord,
  PujaView,
  TaxonomyRecord,
} from './repositories/records.js';

export type ImageUrl = (key: string | null) => string | null;

export type PujaSummary = z.infer<typeof pujaSummarySchema>;
export type TaxonomySummary = z.infer<typeof taxonomySummarySchema>;
export type FestivalSummary = z.infer<typeof festivalSummarySchema>;
export type AdminPuja = z.infer<typeof adminPujaSchema>;
export type AdminPujaListItem = z.infer<typeof adminPujaListItemSchema>;
export type AdminTaxonomy = z.infer<typeof adminTaxonomySchema>;
export type AdminFestival = z.infer<typeof adminFestivalSchema>;

const ref = (r: { slug: string; nameEn: string; nameHi: string } | null) =>
  r ? { slug: r.slug, nameEn: r.nameEn, nameHi: r.nameHi } : null;

export const fromPrice = (modes: PujaView['modes']): number | null => {
  const prices = modes.map((m) => m.basePricePaise).filter((p): p is number => p !== null);
  return prices.length > 0 ? Math.min(...prices) : null;
};

export const toPujaSummary = (p: PujaView, imageUrl: ImageUrl): PujaSummary => ({
  id: p.id,
  slug: p.slug,
  nameEn: p.nameEn,
  nameHi: p.nameHi,
  shortDescriptionEn: p.shortDescriptionEn,
  shortDescriptionHi: p.shortDescriptionHi,
  imageUrl: imageUrl(p.imageKey),
  category: ref(p.category),
  deity: ref(p.deity),
  modes: p.modes.map((m) => ({ ...m })),
  fromPricePaise: fromPrice(p.modes),
});

export const toTaxonomySummary = (t: TaxonomyRecord, imageUrl: ImageUrl): TaxonomySummary => ({
  id: t.id,
  slug: t.slug,
  nameEn: t.nameEn,
  nameHi: t.nameHi,
  descriptionEn: t.descriptionEn,
  descriptionHi: t.descriptionHi,
  imageUrl: imageUrl(t.imageKey),
  pujaCount: t.pujaCount,
});

export const toFestivalSummary = (f: FestivalRecord, imageUrl: ImageUrl): FestivalSummary => ({
  id: f.id,
  slug: f.slug,
  nameEn: f.nameEn,
  nameHi: f.nameHi,
  descriptionEn: f.descriptionEn,
  descriptionHi: f.descriptionHi,
  startsOn: f.startsOn,
  endsOn: f.endsOn,
  imageUrl: imageUrl(f.imageKey),
});

export const toAdminPuja = (p: PujaView, imageUrl: ImageUrl): AdminPuja => ({
  id: p.id,
  slug: p.slug,
  status: p.status,
  categoryId: p.categoryId,
  deityId: p.deityId,
  nameEn: p.nameEn,
  nameHi: p.nameHi,
  shortDescriptionEn: p.shortDescriptionEn,
  shortDescriptionHi: p.shortDescriptionHi,
  descriptionEn: p.descriptionEn,
  descriptionHi: p.descriptionHi,
  benefitsEn: p.benefitsEn,
  benefitsHi: p.benefitsHi,
  faqs: p.faqs,
  imageKey: p.imageKey,
  imageUrl: imageUrl(p.imageKey),
  samagriKitId: p.samagriKitId,
  attributes: p.attributes,
  position: p.position,
  modes: p.modes.map((m) => ({ ...m })),
  aliases: p.aliases,
  publishedAt: p.publishedAt?.toISOString() ?? null,
  createdAt: p.createdAt.toISOString(),
  updatedAt: p.updatedAt.toISOString(),
});

export const toAdminPujaListItem = (p: PujaListItemRecord): AdminPujaListItem => ({
  id: p.id,
  slug: p.slug,
  status: p.status,
  nameEn: p.nameEn,
  nameHi: p.nameHi,
  categoryId: p.categoryId,
  deityId: p.deityId,
  priced: p.priced,
  updatedAt: p.updatedAt.toISOString(),
});

export const toAdminTaxonomy = (t: TaxonomyRecord, imageUrl: ImageUrl): AdminTaxonomy => ({
  ...toTaxonomySummary(t, imageUrl),
  imageKey: t.imageKey,
  position: t.position,
  active: t.active,
});

export const toAdminFestival = (f: FestivalRecord, imageUrl: ImageUrl): AdminFestival => ({
  ...toFestivalSummary(f, imageUrl),
  imageKey: f.imageKey,
  published: f.published,
  pujaIds: f.pujaIds,
});
