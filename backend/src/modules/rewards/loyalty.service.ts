import { Inject, Injectable } from '@nestjs/common';
import { buildPage, parsePageQuery, type Page } from '../../common/pagination/cursor.js';
import type { LoyaltyCreditInput, LoyaltyPort } from './loyalty.port.js';
import { FALLBACK_PAISE_PER_POINT, FALLBACK_REFERRAL_POINTS } from './constants.js';
import {
  REWARDS_REPOSITORY,
  type LedgerEntry,
  type RewardsRepository,
  type TimeIdCursor,
} from './repositories/rewards.repository.js';

export interface LedgerView {
  id: string;
  points: number;
  reason: string;
  refType: string;
  createdAt: string;
}
const toView = (e: LedgerEntry): LedgerView => ({
  id: e.id,
  points: e.points,
  reason: e.reason,
  refType: e.refType,
  // The admin's note and actor never reach the customer.
  createdAt: e.createdAt.toISOString(),
});

const isCursor = (v: Record<string, unknown>): v is TimeIdCursor =>
  typeof v.at === 'string' &&
  !Number.isNaN(Date.parse(v.at)) &&
  typeof v.id === 'string' &&
  v.id.length <= 64;

/** The loyalty ledger. The balance is always a sum of the append-only ledger; nothing here stores or updates one. */
@Injectable()
export class LoyaltyService implements LoyaltyPort {
  constructor(@Inject(REWARDS_REPOSITORY) private readonly repo: RewardsRepository) {}

  async credit(input: LoyaltyCreditInput): Promise<{ applied: boolean }> {
    if (!Number.isInteger(input.points) || input.points <= 0) {
      throw new RangeError('loyalty credit must be a positive integer number of points');
    }
    if (!(await this.repo.userExists(input.userId))) return { applied: false };
    const applied = await this.repo.insertLedger({
      userId: input.userId,
      points: input.points,
      reason: input.reason,
      refType: input.refType,
      refId: input.refId,
      note: null,
      actorUserId: null,
    });
    return { applied };
  }

  async config() {
    const c = await this.repo.activeLoyaltyConfig();
    return {
      paisePerPoint: c?.paisePerPoint ?? FALLBACK_PAISE_PER_POINT,
      referralPoints: c?.referralPoints ?? FALLBACK_REFERRAL_POINTS,
    };
  }

  balance(userId: string): Promise<number> {
    return this.repo.balance(userId);
  }

  async history(userId: string, q: { cursor?: string; limit?: number }): Promise<Page<LedgerView>> {
    const page = parsePageQuery<TimeIdCursor>(q, { validate: isCursor, maxLimit: 50 });
    const rows = await this.repo.listLedger(userId, {
      ...(page.after ? { after: page.after } : {}),
      limit: page.fetchLimit,
    });
    const built = buildPage(rows, page.limit, (r) => ({ at: r.createdAt.toISOString(), id: r.id }));
    return { items: built.items.map(toView), nextCursor: built.nextCursor };
  }

  async me(userId: string, q: { cursor?: string; limit?: number }) {
    const [balance, history] = await Promise.all([this.balance(userId), this.history(userId, q)]);
    return { balance, ...history };
  }
}
