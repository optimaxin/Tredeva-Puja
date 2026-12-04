import { Inject, Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { buildPage, parsePageQuery, type Page } from '../../common/pagination/cursor.js';
import type { AuditMeta } from '../admin/audit/audit-context.js';
import type { AuthUser } from '../auth/auth.types.js';
import type {
  AdjustBody,
  AdminReferralsQuery,
  CreateConfigBody,
  PageQueryInput,
  UpdateTierBody,
} from './dto/schemas.js';
import {
  insufficientPoints,
  rewardsUserNotFound,
  tierNotFound,
  tierThresholdTaken,
} from './errors.js';
import { LoyaltyService } from './loyalty.service.js';
import {
  REWARDS_REPOSITORY,
  type ReferralRecord,
  type RewardsAudit,
  type RewardsRepository,
  type TierPatch,
  type TimeIdCursor,
} from './repositories/rewards.repository.js';

const isCursor = (v: Record<string, unknown>): v is TimeIdCursor =>
  typeof v.at === 'string' &&
  !Number.isNaN(Date.parse(v.at)) &&
  typeof v.id === 'string' &&
  v.id.length <= 64;

const referralView = (r: ReferralRecord) => ({
  id: r.id,
  referrerId: r.referrerId,
  refereeId: r.refereeId,
  status: r.status,
  appliedAt: r.appliedAt.toISOString(),
  rewardedAt: r.rewardedAt?.toISOString() ?? null,
  rewardedBookingId: r.rewardedBookingId,
});

/** Admin side of 9d (`rewards.manage`). Every mutation writes its audit row in the same transaction as the change. */
@Injectable()
export class RewardsAdminService {
  constructor(
    @Inject(REWARDS_REPOSITORY) private readonly repo: RewardsRepository,
    private readonly loyalty: LoyaltyService,
  ) {}

  private audit(
    actor: AuthUser,
    meta: AuditMeta,
    action: string,
    targetType: string,
    targetId: string | null,
  ): RewardsAudit {
    return { actorId: actor.id, action, targetType, targetId, before: null, after: null, ...meta };
  }

  tiers() {
    return this.repo.listTiers();
  }

  async updateTier(actor: AuthUser, id: string, body: UpdateTierBody, meta: AuditMeta) {
    const patch: TierPatch = { ...body };
    const r = await this.repo.updateTierAudited(
      id,
      patch,
      this.audit(actor, meta, 'reward_tier.update', 'reward_tier', id),
    );
    if (r === null) throw tierNotFound();
    if (r === 'threshold_taken') throw tierThresholdTaken();
    return r;
  }

  async config() {
    const [versions, active] = await Promise.all([
      this.repo.listLoyaltyConfigs(),
      this.repo.activeLoyaltyConfig(),
    ]);
    return {
      active: active && this.cfgView(active),
      isPlaceholder: active?.isPlaceholder ?? true,
      versions: versions.map((c) => this.cfgView(c)),
    };
  }

  private cfgView(c: {
    version: number;
    paisePerPoint: number;
    referralPoints: number;
    isActive: boolean;
    isPlaceholder: boolean;
    createdAt: Date;
  }) {
    return {
      version: c.version,
      paisePerPoint: c.paisePerPoint,
      referralPoints: c.referralPoints,
      isActive: c.isActive,
      isPlaceholder: c.isPlaceholder,
      createdAt: c.createdAt.toISOString(),
    };
  }

  /** Saving inserts a new version (old ones stay) and activates it. */
  async createConfig(actor: AuthUser, body: CreateConfigBody, meta: AuditMeta) {
    const c = await this.repo.createLoyaltyConfigAudited(
      { ...body, createdBy: actor.id },
      this.audit(actor, meta, 'loyalty_config.create', 'loyalty_config', null),
    );
    return this.cfgView(c);
  }

  async referrals(q: AdminReferralsQuery): Promise<Page<ReturnType<typeof referralView>>> {
    const page = parsePageQuery<TimeIdCursor>(q, { validate: isCursor, maxLimit: 50 });
    const rows = await this.repo.listReferrals({
      ...(q.status ? { status: q.status } : {}),
      ...(q.userId ? { userId: q.userId } : {}),
      ...(page.after ? { after: page.after } : {}),
      limit: page.fetchLimit,
    });
    const built = buildPage(rows, page.limit, (r) => ({ at: r.appliedAt.toISOString(), id: r.id }));
    return { items: built.items.map(referralView), nextCursor: built.nextCursor };
  }

  /** A signed adjustment with a mandatory reason. Each call is its own ledger row (a fresh ref id); the HTTP layer adds idempotency. */
  async adjust(actor: AuthUser, body: AdjustBody, meta: AuditMeta) {
    if (!(await this.repo.userExists(body.userId))) throw rewardsUserNotFound();
    if (body.points < 0 && (await this.repo.balance(body.userId)) + body.points < 0)
      throw insufficientPoints();
    const refId = randomUUID();
    const applied = await this.repo.insertLedgerAudited(
      {
        userId: body.userId,
        points: body.points,
        reason: 'admin_adjustment',
        refType: 'admin',
        refId,
        note: body.reason,
        actorUserId: actor.id,
      },
      {
        ...this.audit(actor, meta, 'loyalty.adjust', 'user', body.userId),
        after: { points: body.points, reason: body.reason, refId },
      },
    );
    return { applied, balance: await this.repo.balance(body.userId) };
  }

  /** `/admin/rewards/loyalty/:userId`: balance and history, including the admin note (an admin audience). */
  async userLedger(userId: string, q: PageQueryInput) {
    if (!(await this.repo.userExists(userId))) throw rewardsUserNotFound();
    const page = parsePageQuery<TimeIdCursor>(q, { validate: isCursor, maxLimit: 50 });
    const rows = await this.repo.listLedger(userId, {
      ...(page.after ? { after: page.after } : {}),
      limit: page.fetchLimit,
    });
    const built = buildPage(rows, page.limit, (r) => ({ at: r.createdAt.toISOString(), id: r.id }));
    return {
      userId,
      balance: await this.loyalty.balance(userId),
      items: built.items.map((e) => ({
        id: e.id,
        points: e.points,
        reason: e.reason,
        refType: e.refType,
        refId: e.refId,
        note: e.note,
        actorUserId: e.actorUserId,
        createdAt: e.createdAt.toISOString(),
      })),
      nextCursor: built.nextCursor,
    };
  }
}
