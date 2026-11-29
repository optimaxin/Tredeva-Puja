import { Inject, Injectable } from '@nestjs/common';
import { buildPage, parsePageQuery, type Page } from '../../common/pagination/cursor.js';
import { chadawaNotFound } from '../temples/errors.js';
import { toAdminChadawa, type AdminChadawaView } from './chadawa-view.js';
import type { AdminListQueryInput } from './dto/schemas.js';
import { CHADAWA_REPOSITORY, type ChadawaRepository } from './repositories/chadawa.repository.js';

const isCursor = (v: Record<string, unknown>): v is { at: string; id: string } =>
  typeof v['at'] === 'string' && typeof v['id'] === 'string';

/** Read side of the admin chadawa list (`chadawa.manage`). No devotee contact details: only ids and the money trail. */
@Injectable()
export class ChadawaAdminService {
  constructor(@Inject(CHADAWA_REPOSITORY) private readonly repo: ChadawaRepository) {}

  async list(q: AdminListQueryInput): Promise<Page<AdminChadawaView>> {
    const page = parsePageQuery<{ at: string; id: string }>(q, {
      validate: isCursor,
      maxLimit: 50,
    });
    const rows = await this.repo.listForAdmin({
      ...(q.temple ? { templeId: q.temple } : {}),
      ...(q.status ? { status: q.status } : {}),
      ...(page.after ? { after: page.after } : {}),
      limit: page.fetchLimit,
    });
    const built = buildPage(rows, page.limit, (r) => ({ at: r.createdAt.toISOString(), id: r.id }));
    return {
      items: await Promise.all(
        built.items.map(async (r) => toAdminChadawa(r, await this.repo.findReceipt(r.id))),
      ),
      nextCursor: built.nextCursor,
    };
  }

  async get(id: string): Promise<AdminChadawaView> {
    const t = await this.repo.findTransaction(id);
    if (!t) throw chadawaNotFound();
    return toAdminChadawa(t, await this.repo.findReceipt(t.id));
  }
}
