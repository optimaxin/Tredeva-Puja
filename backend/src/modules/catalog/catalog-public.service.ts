import { Inject, Injectable } from '@nestjs/common';
import { buildPage, parsePageQuery } from '../../common/pagination/cursor.js';
import { RELATED_LIMIT, SEARCH_MIN_CHARS } from './constants.js';
import type { PujaListQuery, SearchQueryInput } from './dto/schemas.js';
import { festivalNotFound, pujaNotFound } from './errors.js';
import { CATALOG_REPOSITORY, type CatalogRepository } from './repositories/catalog.repository.js';
import type { FestivalRecord, PujaView } from './repositories/records.js';
import { IMAGE_STORAGE, type ImageStorage } from './storage/image-storage.js';
import { catalogCompact, catalogNorm } from './text.js';
import {
  toFestivalSummary,
  toPujaSummary,
  toTaxonomySummary,
  type FestivalSummary,
  type PujaSummary,
  type TaxonomySummary,
} from './view.js';

type ListCursor = { p: number; s: string };
const isListCursor = (v: Record<string, unknown>): v is ListCursor =>
  typeof v.p === 'number' && Number.isInteger(v.p) && typeof v.s === 'string';

export interface PujaDetail extends PujaSummary {
  descriptionEn: string | null;
  descriptionHi: string | null;
  benefitsEn: string[];
  benefitsHi: string[];
  faqs: PujaView['faqs'];
  aliases: string[];
  related: PujaSummary[];
  publishedAt: string;
  updatedAt: string;
}

/** Public, cacheable catalog reads. Only published content ever leaves this service. */
@Injectable()
export class CatalogPublicService {
  constructor(
    @Inject(CATALOG_REPOSITORY) private readonly repo: CatalogRepository,
    @Inject(IMAGE_STORAGE) private readonly storage: ImageStorage,
  ) {}

  private readonly url = (key: string | null) => (key ? this.storage.publicUrl(key) : null);

  async categories(): Promise<{ items: TaxonomySummary[] }> {
    const rows = await this.repo.listTaxonomy('categories', { includeInactive: false });
    return { items: rows.map((r) => toTaxonomySummary(r, this.url)) };
  }

  async deities(): Promise<{ items: TaxonomySummary[] }> {
    const rows = await this.repo.listTaxonomy('deities', { includeInactive: false });
    return { items: rows.map((r) => toTaxonomySummary(r, this.url)) };
  }

  /** Upcoming (and running) festivals first by start date, then past ones, newest first. */
  async festivals(today: string = new Date().toISOString().slice(0, 10)): Promise<{
    items: FestivalSummary[];
  }> {
    const rows = await this.repo.listPublishedFestivals();
    const byStart = (a: FestivalRecord, b: FestivalRecord) =>
      a.startsOn < b.startsOn ? -1 : a.startsOn > b.startsOn ? 1 : a.slug.localeCompare(b.slug);
    const upcoming = rows.filter((f) => f.endsOn >= today).sort(byStart);
    const past = rows.filter((f) => f.endsOn < today).sort((a, b) => byStart(b, a));
    return { items: [...upcoming, ...past].map((f) => toFestivalSummary(f, this.url)) };
  }

  async festival(slug: string): Promise<FestivalSummary & { pujas: PujaSummary[] }> {
    const f = await this.repo.findPublishedFestival(slug);
    if (!f) throw festivalNotFound();
    const pujas = await this.repo.findPublishedPujasByIds(f.pujaIds);
    return {
      ...toFestivalSummary(f, this.url),
      pujas: pujas.map((p) => toPujaSummary(p, this.url)),
    };
  }

  async list(query: PujaListQuery): Promise<{ items: PujaSummary[]; nextCursor: string | null }> {
    const page = parsePageQuery(
      { cursor: query.cursor, limit: query.limit },
      { validate: isListCursor, defaultLimit: query.limit, maxLimit: 100 },
    );
    const rows = await this.repo.listPublishedPujas({
      categorySlug: query.category,
      deitySlug: query.deity,
      mode: query.mode,
      after: page.after ? { position: page.after.p, slug: page.after.s } : undefined,
      limit: page.fetchLimit,
    });
    const result = buildPage(rows, page.limit, (last) => ({ p: last.position, s: last.slug }));
    return {
      items: result.items.map((p) => toPujaSummary(p, this.url)),
      nextCursor: result.nextCursor,
    };
  }

  async search(input: SearchQueryInput): Promise<{
    items: (PujaSummary & { matchedAlias: string | null })[];
  }> {
    const norm = catalogNorm(input.q);
    if ([...norm].length < SEARCH_MIN_CHARS) return { items: [] };
    const hits = await this.repo.searchPublishedPujas({
      norm,
      compact: catalogCompact(input.q),
      limit: input.limit,
    });
    return {
      items: hits.map((h) => ({
        ...toPujaSummary(h.puja, this.url),
        matchedAlias: h.matchedAlias,
      })),
    };
  }

  async slugs(): Promise<{ items: { slug: string; updatedAt: string }[] }> {
    const rows = await this.repo.listPublishedSlugs();
    return { items: rows.map((r) => ({ slug: r.slug, updatedAt: r.updatedAt.toISOString() })) };
  }

  async detail(slug: string): Promise<PujaDetail | { redirectTo: string }> {
    const p = await this.repo.findPublishedPuja(slug);
    if (!p) {
      const current = await this.repo.findCurrentSlug(slug);
      if (current) return { redirectTo: current };
      throw pujaNotFound();
    }
    const related = await this.repo.findRelated(p.id, p.categoryId, p.deityId, RELATED_LIMIT);
    return {
      ...toPujaSummary(p, this.url),
      descriptionEn: p.descriptionEn,
      descriptionHi: p.descriptionHi,
      benefitsEn: p.benefitsEn,
      benefitsHi: p.benefitsHi,
      faqs: p.faqs,
      aliases: p.aliases,
      related: related.map((r) => toPujaSummary(r, this.url)),
      publishedAt: (p.publishedAt ?? p.updatedAt).toISOString(),
      updatedAt: p.updatedAt.toISOString(),
    };
  }
}
