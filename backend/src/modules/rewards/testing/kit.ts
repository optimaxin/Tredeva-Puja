import { HttpException } from '@nestjs/common';
import type { AuthUser } from '../../auth/auth.types.js';
import type { BonusInput, BonusPort } from '../../payouts/payout-ports.js';
import type { NotificationsService } from '../../notifications/notifications.service.js';
import { createInMemoryIdentity } from '../../users/testing/in-memory.js';
import { LoyaltyService } from '../loyalty.service.js';
import { MilestonesService } from '../milestones.service.js';
import { ReferralService } from '../referral.service.js';
import { RewardsAdminService } from '../rewards-admin.service.js';
import { RewardsCompletionService } from '../rewards-completion.service.js';
import { InMemoryRewardsRepository } from './in-memory.js';

export const META = { requestId: 'req-1', ip: '10.0.0.1' };

export class RecordingNotifications {
  readonly sent: Array<{
    userId: string;
    template: string;
    data: Record<string, unknown>;
    dedupeKey?: string;
  }> = [];
  notify(userId: string, template: string, data: object, opts?: { dedupeKey?: string }) {
    // Like the real one: the same dedupe key never notifies twice.
    if (opts?.dedupeKey && this.sent.some((s) => s.dedupeKey === opts.dedupeKey))
      return Promise.resolve('dup');
    this.sent.push({
      userId,
      template,
      data: data as Record<string, unknown>,
      ...(opts?.dedupeKey ? { dedupeKey: opts.dedupeKey } : {}),
    });
    return Promise.resolve('n1');
  }
}

export class FakeBonusPort implements BonusPort {
  readonly calls: BonusInput[] = [];
  failNext = false;
  creditBonus(input: BonusInput) {
    if (this.failNext) {
      this.failNext = false;
      return Promise.reject(new Error('payouts down'));
    }
    const applied = !this.calls.some((c) => c.refType === input.refType && c.refId === input.refId);
    if (applied) this.calls.push(input);
    return Promise.resolve({ applied });
  }
}

export interface KitOptions {
  withBonusPort?: boolean;
}

export function createRewardsKit(opts: KitOptions = {}) {
  const time = { now: new Date('2026-12-01T10:00:00.000Z') };
  const clock = () => new Date(time.now);
  const repo = new InMemoryRewardsRepository();
  repo.now = clock;
  const identity = createInMemoryIdentity();
  const notifications = new RecordingNotifications();
  const bonus = new FakeBonusPort();
  const loyalty = new LoyaltyService(repo);
  const milestones = new MilestonesService(
    repo,
    notifications as unknown as NotificationsService,
    opts.withBonusPort === false ? undefined : bonus,
    clock,
  );
  const referrals = new ReferralService(repo, identity.users, loyalty, clock);
  const completion = new RewardsCompletionService(repo, loyalty, milestones, referrals, clock);
  const admin = new RewardsAdminService(repo, loyalty);
  let seq = 0;

  const person = (extra: { phoneHash?: string | null } = {}) => {
    const u = identity.users.seedUser(`uid-${++seq}`, ['customer'], {
      phoneVerifiedAt: new Date(),
      phoneHash: extra.phoneHash === undefined ? `hash-${seq}` : extra.phoneHash,
    });
    repo.users.add(u.id);
    return u;
  };
  const pandit = () => {
    const u = person();
    const panditId = `pandit-profile-${++seq}`;
    repo.seedPandit(panditId, u.id);
    return { user: u, panditId };
  };
  const actor = (): AuthUser => ({ id: person().id }) as unknown as AuthUser;

  return {
    time,
    repo,
    identity,
    notifications,
    bonus,
    loyalty,
    milestones,
    referrals,
    completion,
    admin,
    person,
    pandit,
    actor,
  };
}
export type RewardsKit = ReturnType<typeof createRewardsKit>;

export const codeOf = (e: unknown) => ((e as HttpException).getResponse() as { code: string }).code;
export const rejectsWith = async (p: Promise<unknown>, c: string) => {
  const e: unknown = await p.then(
    () => null,
    (x: unknown) => x,
  );
  expect(e).toBeInstanceOf(HttpException);
  expect(codeOf(e)).toBe(c);
};
