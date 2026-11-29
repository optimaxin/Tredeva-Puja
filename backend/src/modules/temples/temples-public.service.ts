import { Inject, Injectable } from '@nestjs/common';
import { buildPage, parsePageQuery, type Page } from '../../common/pagination/cursor.js';
import { templeNotFound } from './errors.js';
import type { PublicTempleQueryInput } from './dto/schemas.js';
import { TEMPLES_REPOSITORY, type TemplesRepository } from './repositories/temples.repository.js';
import { toPublicTemple, type PublicTemple } from './temples-view.js';

const isCursor = (v: Record<string, unknown>): v is { n: string; i: string } =>
  typeof v['n'] === 'string' && typeof v['i'] === 'string';

/**
 * The public temple directory. EVERY query reads the `bookable_temples` rule (active temple AND activated linked account)
 * through the repository, so a temple that cannot take money is simply not listed. No private data leaves here.
 */
@Injectable()
export class TemplesPublicService {
  constructor(@Inject(TEMPLES_REPOSITORY) private readonly repo: TemplesRepository) {}

  async list(q: PublicTempleQueryInput): Promise<Page<PublicTemple>> {
    const page = parsePageQuery<{ n: string; i: string }>(q, { validate: isCursor, maxLimit: 50 });
    const rows = await this.repo.listBookable({
      ...(q.city ? { city: q.city } : {}),
      ...(q.deity ? { deity: q.deity } : {}),
      ...(q.q ? { q: q.q } : {}),
      ...(page.after ? { after: { name: page.after.n, id: page.after.i } } : {}),
      limit: page.fetchLimit,
    });
    return buildPage(rows.map(toPublicTemple), page.limit, (t) => ({ n: t.name, i: t.id }));
  }

  async get(slug: string): Promise<PublicTemple> {
    const t = await this.repo.findBookableBySlug(slug);
    if (!t) throw templeNotFound();
    return toPublicTemple(t);
  }
}
