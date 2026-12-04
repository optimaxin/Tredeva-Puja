import { Inject, Injectable, Optional } from '@nestjs/common';
import { buildPage, parsePageQuery } from '../../common/pagination/cursor.js';
import type { AuthUser } from '../auth/auth.types.js';
import { BOOKING_CLOCK, systemClock, type Clock } from '../bookings/clock.js';
import type { AdminReviewsQuery, ConfigBody, ScriptBody } from './dto/schemas.js';
import { reviewNotFound } from './errors.js';
import { toReviewView } from './review-views.js';
import {
  REVIEWS_REPOSITORY,
  type ReviewRecord,
  type ReviewScriptRecord,
  type ReviewsConfigRecord,
  type ReviewsRepository,
} from './reviews.repository.js';
import type { AuditMeta } from '../admin/audit/audit-context.js';

const isCursor = (v: Record<string, unknown>): v is { at: string; id: string } =>
  typeof v['at'] === 'string' && typeof v['id'] === 'string';

const adminView = (r: ReviewRecord) => ({
  ...toReviewView(r),
  panditId: r.panditId,
  hiddenReason: r.hiddenReason,
  hiddenAt: r.hiddenAt?.toISOString() ?? null,
});
const configView = (c: ReviewsConfigRecord) => ({
  version: c.version,
  creditPoints: c.creditPoints,
  isPlaceholder: c.isPlaceholder,
  createdAt: c.createdAt.toISOString(),
});
const scriptView = (s: ReviewScriptRecord) => ({
  version: s.version,
  textEn: s.textEn,
  textHi: s.textHi,
  createdAt: s.createdAt.toISOString(),
});

/** Admin side of reviews, config and call script (`reviews.manage`). Every mutation writes its audit row in the same transaction. */
@Injectable()
export class ReviewsAdminService {
  private readonly clock: Clock;

  constructor(
    @Inject(REVIEWS_REPOSITORY) private readonly repo: ReviewsRepository,
    @Optional() @Inject(BOOKING_CLOCK) clock?: Clock,
  ) {
    this.clock = clock ?? systemClock;
  }

  async list(q: AdminReviewsQuery) {
    const page = parsePageQuery<{ at: string; id: string }>(q, { validate: isCursor, defaultLimit: 20, maxLimit: 50 });
    const rows = await this.repo.listForAdmin({
      ...(q.rating ? { rating: q.rating } : {}),
      ...(q.status ? { status: q.status } : {}),
      ...(q.panditId ? { panditId: q.panditId } : {}),
      ...(page.after ? { after: page.after } : {}),
      limit: page.fetchLimit,
    });
    const built = buildPage(rows, page.limit, (r) => ({ at: r.createdAt.toISOString(), id: r.id }));
    return { items: built.items.map(adminView), nextCursor: built.nextCursor };
  }

  private async setStatus(actor: AuthUser, id: string, to: 'hidden' | 'published', reason: string | null, meta: AuditMeta) {
    const res = await this.repo.setReviewStatus(id, to, {
      actorId: actor.id,
      reason,
      at: this.clock(),
      audit: (before, after) => ({
        action: to === 'hidden' ? 'review.hide' : 'review.restore',
        targetType: 'review',
        targetId: id,
        requestId: meta.requestId,
        ip: meta.ip,
        before: { status: before.status },
        after: { status: after.status, reason },
      }),
    });
    if (!res.ok) throw reviewNotFound();
    return adminView(res.review);
  }
  hide(actor: AuthUser, id: string, reason: string, meta: AuditMeta) {
    return this.setStatus(actor, id, 'hidden', reason, meta);
  }
  restore(actor: AuthUser, id: string, meta: AuditMeta) {
    return this.setStatus(actor, id, 'published', null, meta);
  }

  async config() {
    return configView(await this.repo.getConfig());
  }
  async saveConfig(actor: AuthUser, body: ConfigBody, meta: AuditMeta) {
    const saved = await this.repo.saveConfig({
      creditPoints: body.creditPoints,
      actorId: actor.id,
      audit: (before, after) => ({
        action: 'reviews.config.update',
        targetType: 'reviews_config',
        targetId: String(after.version),
        requestId: meta.requestId,
        ip: meta.ip,
        before: { version: before.version, creditPoints: before.creditPoints },
        after: { version: after.version, creditPoints: after.creditPoints },
      }),
    });
    return configView(saved);
  }

  async script() {
    return scriptView(await this.repo.getScript());
  }
  async saveScript(actor: AuthUser, body: ScriptBody, meta: AuditMeta) {
    const saved = await this.repo.saveScript({
      ...body,
      actorId: actor.id,
      audit: (before, after) => ({
        action: 'review_call_script.update',
        targetType: 'review_call_script',
        targetId: String(after.version),
        requestId: meta.requestId,
        ip: meta.ip,
        before: { version: before.version },
        after: { version: after.version },
      }),
    });
    return scriptView(saved);
  }
}
