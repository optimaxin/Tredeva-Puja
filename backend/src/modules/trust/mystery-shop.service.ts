import { Inject, Injectable, Optional } from '@nestjs/common';
import { buildPage, parsePageQuery, type Page } from '../../common/pagination/index.js';
import type { AuditMeta } from '../admin/audit/audit-context.js';
import type { AuthUser } from '../auth/auth.types.js';
import { BOOKING_CLOCK, systemClock, type Clock } from '../bookings/clock.js';
import { BOOKINGS_REPOSITORY, type BookingsRepository } from '../bookings/repositories/bookings.repository.js';
import { PANDITS_REPOSITORY, type PanditsRepository } from '../pandits/repositories/pandits.repository.js';
import { USERS_REPOSITORY, type UsersRepository } from '../users/repositories/users.repository.js';
import type { CreateShopBody, ShopListQuery, ShopOutcomeBody, ShopView } from './dto/ops-schemas.js';
import { bookingMissing, notYourShop, panditNotFound, shopNotAssigned, shopNotFound, shopperMissing } from './trust.errors.js';
import { TrustFlagsService } from './trust-flags.service.js';
import { TRUST_OPS_REPOSITORY, type MysteryShopRecord, type TrustOpsRepository } from './trust-ops.repository.js';

const isCursor = (v: Record<string, unknown>): v is { ts: string; id: string } =>
  typeof v.ts === 'string' && typeof v.id === 'string' && !Number.isNaN(Date.parse(v.ts));

const view = (s: MysteryShopRecord): ShopView => ({
  id: s.id,
  panditId: s.panditId,
  bookingId: s.bookingId,
  shopperUserId: s.shopperUserId,
  dueDate: s.dueDate,
  checklist: s.checklist,
  status: s.status,
  outcome: s.outcome,
  notes: s.notes,
  completedAt: s.completedAt?.toISOString() ?? null,
  flagId: s.flagId,
  createdBy: s.createdBy,
  createdAt: s.createdAt.toISOString(),
});

/** Mystery shops (docs/PHASE9_CONTRACT.md 9c.3). A `fail` raises a `mystery_shop` flag at `high` (dedupe key `mystery-shop:<id>`). */
@Injectable()
export class MysteryShopService {
  private readonly clock: Clock;

  constructor(
    @Inject(TRUST_OPS_REPOSITORY) private readonly repo: TrustOpsRepository,
    @Inject(PANDITS_REPOSITORY) private readonly pandits: PanditsRepository,
    @Inject(BOOKINGS_REPOSITORY) private readonly bookings: BookingsRepository,
    @Inject(USERS_REPOSITORY) private readonly users: UsersRepository,
    private readonly flags: TrustFlagsService,
    @Optional() @Inject(BOOKING_CLOCK) clock?: Clock,
  ) {
    this.clock = clock ?? systemClock;
  }

  async create(actor: AuthUser, body: CreateShopBody, meta: AuditMeta): Promise<ShopView> {
    if (!(await this.pandits.findById(body.panditId))) throw panditNotFound();
    if (body.bookingId && !(await this.bookings.findById(body.bookingId))) throw bookingMissing();
    if (!(await this.users.findById(body.shopperUserId))) throw shopperMissing();
    const row = await this.repo.createShop(
      {
        panditId: body.panditId,
        bookingId: body.bookingId ?? null,
        shopperUserId: body.shopperUserId,
        dueDate: body.dueDate,
        checklist: body.checklist,
        createdBy: actor.id,
        createdAt: this.clock(),
      },
      (_b, after) => ({
        action: 'trust.mystery_shop.create',
        targetType: 'mystery_shop',
        targetId: after?.id ?? '',
        requestId: meta.requestId,
        ip: meta.ip,
        before: null,
        after: after && { panditId: after.panditId, shopperUserId: after.shopperUserId, dueDate: after.dueDate },
      }),
    );
    return view(row);
  }

  async list(q: ShopListQuery): Promise<Page<ShopView>> {
    const page = parsePageQuery<{ ts: string; id: string }>(q, { defaultLimit: 20, maxLimit: 50, validate: isCursor });
    const rows = await this.repo.listShops({
      status: q.status,
      shopperUserId: q.shopper,
      panditId: q.pandit,
      after: page.after ? { ts: new Date(page.after.ts), id: page.after.id } : undefined,
      limit: page.fetchLimit,
    });
    // Ascending by due date: the cursor carries the due date as midnight UTC.
    const built = buildPage(rows, page.limit, (r) => ({ ts: `${r.dueDate}T00:00:00.000Z`, id: r.id }));
    return { items: built.items.map(view), nextCursor: built.nextCursor };
  }

  async get(id: string): Promise<ShopView> {
    const s = await this.repo.findShop(id);
    if (!s) throw shopNotFound();
    return view(s);
  }

  /** Only the assigned shopper (or an admin) records the outcome. A `fail` raises the flag before the shop is closed. */
  async record(actor: AuthUser, id: string, body: ShopOutcomeBody, meta: AuditMeta): Promise<ShopView> {
    const shop = await this.repo.findShop(id);
    if (!shop) throw shopNotFound();
    const admin = actor.roles.includes('admin') || actor.roles.includes('super_admin');
    if (shop.shopperUserId !== actor.id && !admin) throw notYourShop();
    if (shop.status !== 'assigned') throw shopNotAssigned();

    let flagId: string | null = null;
    if (body.outcome === 'fail') {
      const pandit = await this.pandits.findById(shop.panditId);
      if (!pandit) throw panditNotFound();
      flagId = (
        await this.flags.raiseAbout(
          {
            kind: 'mystery_shop',
            userId: pandit.userId,
            bookingId: shop.bookingId,
            severity: 'high',
            evidence: { shopId: shop.id, outcome: 'fail' },
            dedupeKey: `mystery-shop:${shop.id}`,
          },
          shop.panditId,
        )
      ).flagId;
    }
    const res = await this.repo.completeShop(
      id,
      { outcome: body.outcome, notes: body.notes ?? null, at: this.clock(), flagId },
      actor.id,
      (before, after) => ({
        action: 'trust.mystery_shop.record',
        targetType: 'mystery_shop',
        targetId: id,
        requestId: meta.requestId,
        ip: meta.ip,
        before: before && { status: before.status },
        after: after && { status: after.status, outcome: after.outcome, flagId: after.flagId },
      }),
    );
    if (!res.ok) throw res.reason === 'not_found' ? shopNotFound() : shopNotAssigned();
    return view(res.value);
  }

  async cancel(actor: AuthUser, id: string, meta: AuditMeta): Promise<ShopView> {
    const res = await this.repo.cancelShop(id, actor.id, (before, after) => ({
      action: 'trust.mystery_shop.cancel',
      targetType: 'mystery_shop',
      targetId: id,
      requestId: meta.requestId,
      ip: meta.ip,
      before: before && { status: before.status },
      after: after && { status: after.status },
    }));
    if (!res.ok) throw res.reason === 'not_found' ? shopNotFound() : shopNotAssigned();
    return view(res.value);
  }
}
