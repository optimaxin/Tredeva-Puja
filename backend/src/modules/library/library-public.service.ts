import { Inject, Injectable } from '@nestjs/common';
import { buildPage, parsePageQuery } from '../../common/pagination/cursor.js';
import { RELATED_LIMIT } from './constants.js';
import type { ListQuery } from './dto/schemas.js';
import { videoNotFound } from './errors.js';
import { LIBRARY_CONFIG, type LibraryConfig } from './library-config.js';
import { LIBRARY_REPOSITORY, type LibraryRepository } from './repositories/library.repository.js';
import { toCard, toMarkerViews, type VideoCard } from './view.js';

interface Cursor {
  p: string;
  id: string;
}
const isCursor = (v: Record<string, unknown>): v is Record<string, unknown> & Cursor =>
  typeof v.p === 'string' &&
  !Number.isNaN(Date.parse(v.p)) &&
  typeof v.id === 'string' &&
  /^[0-9a-f-]{36}$/i.test(v.id);

/** The public library: published videos only, metadata and markers, NEVER a playable URL (decision 9). */
@Injectable()
export class LibraryPublicService {
  constructor(
    @Inject(LIBRARY_REPOSITORY) private readonly repo: LibraryRepository,
    @Inject(LIBRARY_CONFIG) private readonly cfg: LibraryConfig,
  ) {}

  async list(q: ListQuery): Promise<{ items: VideoCard[]; nextCursor: string | null }> {
    const page = parsePageQuery(
      { cursor: q.cursor, limit: q.limit },
      { validate: isCursor, defaultLimit: q.limit, maxLimit: 24 },
    );
    const rows = await this.repo.listPublished({
      search: q.q,
      deitySlug: q.deity,
      pujaSlug: q.puja,
      festivalSlug: q.festival,
      difficulty: q.difficulty,
      access: q.access,
      after: page.after ? { publishedAt: new Date(page.after.p), id: page.after.id } : undefined,
      limit: page.fetchLimit,
    });
    const result = buildPage(rows, page.limit, (last) => ({
      p: last.publishedAt!.toISOString(),
      id: last.id,
    }));
    return {
      items: result.items.map((v) => toCard(v, this.cfg)),
      nextCursor: result.nextCursor,
    };
  }

  async detail(slug: string) {
    const v = await this.repo.findPublishedBySlug(slug);
    if (!v) throw videoNotFound();
    const markers = await this.repo.listMarkers(v.id);
    return {
      ...toCard(v, this.cfg),
      descriptionEn: v.descriptionEn,
      descriptionHi: v.descriptionHi,
      publishedAt: v.publishedAt?.toISOString(),
      markers: toMarkerViews(markers),
    };
  }

  /** The next videos plus the upsell block (decision 15), identical for every viewer so it caches publicly. */
  async related(slug: string) {
    const v = await this.repo.findPublishedBySlug(slug);
    if (!v) throw videoNotFound();
    const items = await this.repo.relatedPublished(v, RELATED_LIMIT);
    const upsell: {
      bookLive?: { pujaTypeSlug: string };
      samagri?: { pujaTypeSlug: string };
    } = {};
    if (v.pujaTypeId) {
      const info = await this.repo.upsellInfo(v.pujaTypeId);
      if (info?.onlinePublished) upsell.bookLive = { pujaTypeSlug: info.pujaTypeSlug };
      // Phase 9: samagri kits. Absent until a puja type carries a kit.
      if (info?.samagriKitId) upsell.samagri = { pujaTypeSlug: info.pujaTypeSlug };
    }
    return { items: items.map((r) => toCard(r, this.cfg)), upsell };
  }
}
