import { createRewardsKit, META, rejectsWith } from './testing/kit.js';

describe('loyalty ledger', () => {
  it('credit is idempotent on (reason, refType, refId): a repeat writes nothing', async () => {
    const k = createRewardsKit();
    const u = k.person();
    const input = {
      userId: u.id,
      points: 50,
      reason: 'review',
      refType: 'review',
      refId: 'r1',
    } as const;
    expect(await k.loyalty.credit(input)).toEqual({ applied: true });
    expect(await k.loyalty.credit(input)).toEqual({ applied: false });
    expect(await k.loyalty.credit({ ...input, points: 999 })).toEqual({ applied: false });
    expect(k.repo.ledger).toHaveLength(1);
    expect(await k.loyalty.balance(u.id)).toBe(50);
  });

  it('refuses zero, negative and fractional credits, and ignores unknown users', async () => {
    const k = createRewardsKit();
    const u = k.person();
    const base = { userId: u.id, reason: 'review', refType: 'review', refId: 'x' } as const;
    for (const points of [0, -5, 1.5, Number.NaN]) {
      await expect(k.loyalty.credit({ ...base, points })).rejects.toBeInstanceOf(RangeError);
    }
    expect(await k.loyalty.credit({ ...base, userId: 'nobody', points: 5 })).toEqual({
      applied: false,
    });
    expect(k.repo.ledger).toHaveLength(0);
  });

  it('balance is the sum of the ledger and history pages newest first', async () => {
    const k = createRewardsKit();
    const u = k.person();
    for (let i = 1; i <= 5; i++) {
      k.time.now = new Date(k.time.now.getTime() + 1000);
      await k.loyalty.credit({
        userId: u.id,
        points: i,
        reason: 'review',
        refType: 'review',
        refId: `r${i}`,
      });
    }
    expect((await k.loyalty.me(u.id, {})).balance).toBe(15);
    const p1 = await k.loyalty.history(u.id, { limit: 2 });
    expect(p1.items.map((i) => i.points)).toEqual([5, 4]);
    expect(p1.nextCursor).not.toBeNull();
    const p2 = await k.loyalty.history(u.id, { limit: 2, cursor: p1.nextCursor! });
    expect(p2.items.map((i) => i.points)).toEqual([3, 2]);
    const p3 = await k.loyalty.history(u.id, { limit: 2, cursor: p2.nextCursor! });
    expect(p3.items.map((i) => i.points)).toEqual([1]);
    expect(p3.nextCursor).toBeNull();
    // The customer view never carries the note, actor or ref id.
    expect(Object.keys(p1.items[0]!).sort()).toEqual([
      'createdAt',
      'id',
      'points',
      'reason',
      'refType',
    ]);
  });

  it('a completed booking earns floor(taxable/100/10) points once, however often the paths run', async () => {
    const k = createRewardsKit();
    const c = k.person();
    const b = k.repo.seedCompleted({ customerId: c.id, taxablePaise: 97_458 });
    await k.completion.onCompleted(b);
    await k.completion.onCompleted(b);
    await k.completion.reconcile();
    await k.completion.reconcile();
    expect(await k.loyalty.balance(c.id)).toBe(97);
    expect(k.repo.ledger.filter((e) => e.reason === 'booking_completed')).toHaveLength(1);
  });

  it('a booking under Rs 10 earns nothing and writes no row', async () => {
    const k = createRewardsKit();
    const c = k.person();
    await k.completion.onCompleted(k.repo.seedCompleted({ customerId: c.id, taxablePaise: 900 }));
    expect(k.repo.ledger).toHaveLength(0);
  });

  it('the points rate follows the active config version', async () => {
    const k = createRewardsKit();
    const c = k.person();
    await k.admin.createConfig(k.actor(), { paisePerPoint: 500, referralPoints: 100 }, META);
    await k.completion.onCompleted(
      k.repo.seedCompleted({ customerId: c.id, taxablePaise: 10_000 }),
    );
    expect(await k.loyalty.balance(c.id)).toBe(20);
    expect((await k.admin.config()).versions).toHaveLength(2);
    expect((await k.admin.config()).active?.version).toBe(2);
  });
});

describe('admin adjustment', () => {
  it('signed, reason mandatory in the ledger row, audited, and never below zero', async () => {
    const k = createRewardsKit();
    const u = k.person();
    const a = k.actor();
    expect(
      await k.admin.adjust(a, { userId: u.id, points: 100, reason: 'goodwill' }, META),
    ).toMatchObject({ applied: true, balance: 100 });
    k.time.now = new Date(k.time.now.getTime() + 1000);
    expect(
      await k.admin.adjust(a, { userId: u.id, points: -30, reason: 'fix' }, META),
    ).toMatchObject({ balance: 70 });
    await rejectsWith(
      k.admin.adjust(a, { userId: u.id, points: -71, reason: 'too much' }, META),
      'INSUFFICIENT_POINTS',
    );
    await rejectsWith(
      k.admin.adjust(a, { userId: 'nobody', points: 5, reason: 'x y z' }, META),
      'USER_NOT_FOUND',
    );
    expect(k.repo.audits.filter((x) => x.action === 'loyalty.adjust')).toHaveLength(2);
    const led = await k.admin.userLedger(u.id, { limit: 20 });
    expect(led.items[0]).toMatchObject({ points: -30, note: 'fix', actorUserId: a.id });
  });
});

describe('referrals: apply', () => {
  it('issues a stable code lazily; share text carries it', async () => {
    const k = createRewardsKit();
    const u = k.person();
    const a = await k.referrals.me(u.id);
    const b = await k.referrals.me(u.id);
    expect(a.code).toMatch(/^[A-HJ-NP-Z2-9]{8}$/);
    expect(b.code).toBe(a.code);
    expect(a.shareText).toContain(a.code);
    expect(a.stats).toEqual({ total: 0, rewarded: 0, pointsEarned: 0 });
  });

  it('happy path: pending referral, lowercase and padded code accepted', async () => {
    const k = createRewardsKit();
    const referrer = k.person();
    const referee = k.person();
    const { code } = await k.referrals.me(referrer.id);
    expect(await k.referrals.apply(referee.id, ` ${code.toLowerCase()} `)).toMatchObject({
      status: 'pending',
      rewardPoints: 200,
    });
    expect(k.repo.referrals).toHaveLength(1);
    expect((await k.referrals.me(referrer.id)).stats.total).toBe(1);
    expect((await k.referrals.me(referee.id)).referredByMe).toBe(true);
  });

  it('abuse: self-referral', async () => {
    const k = createRewardsKit();
    const u = k.person();
    const { code } = await k.referrals.me(u.id);
    await rejectsWith(k.referrals.apply(u.id, code), 'REFERRAL_SELF');
  });

  it('abuse: unknown and malformed codes answer identically (no oracle)', async () => {
    const k = createRewardsKit();
    const u = k.person();
    await rejectsWith(k.referrals.apply(u.id, 'ABCDEFGH'), 'REFERRAL_CODE_INVALID');
    await rejectsWith(k.referrals.apply(u.id, 'short'), 'REFERRAL_CODE_INVALID');
    await rejectsWith(k.referrals.apply(u.id, '0O1I0O1I'), 'REFERRAL_CODE_INVALID');
    expect(k.repo.referrals).toHaveLength(0);
  });

  it('abuse: only once per user, even with a different code', async () => {
    const k = createRewardsKit();
    const r1 = k.person();
    const r2 = k.person();
    const me = k.person();
    await k.referrals.apply(me.id, (await k.referrals.me(r1.id)).code);
    await rejectsWith(
      k.referrals.apply(me.id, (await k.referrals.me(r2.id)).code),
      'REFERRAL_ALREADY_APPLIED',
    );
    await rejectsWith(
      k.referrals.apply(me.id, (await k.referrals.me(r1.id)).code),
      'REFERRAL_ALREADY_APPLIED',
    );
    expect(k.repo.referrals).toHaveLength(1);
  });

  it('abuse: not after the first booking (any booking row, completed or not)', async () => {
    const k = createRewardsKit();
    const r = k.person();
    const me = k.person();
    k.repo.bookingOwners.add(me.id);
    await rejectsWith(
      k.referrals.apply(me.id, (await k.referrals.me(r.id)).code),
      'REFERRAL_WINDOW_CLOSED',
    );
  });

  it('abuse: referrer and referee with the same verified phone are one person', async () => {
    const k = createRewardsKit();
    const r = k.person({ phoneHash: 'same-phone' });
    const me = k.person({ phoneHash: 'same-phone' });
    await rejectsWith(
      k.referrals.apply(me.id, (await k.referrals.me(r.id)).code),
      'REFERRAL_NOT_ELIGIBLE',
    );
  });

  it('abuse: A refers B, then B cannot refer A back; unrelated pairs are unaffected', async () => {
    const k = createRewardsKit();
    const a = k.person();
    const b = k.person();
    const c = k.person();
    await k.referrals.apply(b.id, (await k.referrals.me(a.id)).code);
    await rejectsWith(
      k.referrals.apply(a.id, (await k.referrals.me(b.id)).code),
      'REFERRAL_NOT_ELIGIBLE',
    );
    // a chain A -> B -> C is fine
    await k.referrals.apply(c.id, (await k.referrals.me(b.id)).code);
    expect(k.repo.referrals).toHaveLength(2);
  });

  it('abuse: two concurrent applies create exactly one referral', async () => {
    const k = createRewardsKit();
    const r = k.person();
    const r2 = k.person();
    const me = k.person();
    const [c1, c2] = [(await k.referrals.me(r.id)).code, (await k.referrals.me(r2.id)).code];
    const results = await Promise.allSettled([
      k.referrals.apply(me.id, c1),
      k.referrals.apply(me.id, c2),
    ]);
    expect(results.filter((x) => x.status === 'fulfilled')).toHaveLength(1);
    expect(k.repo.referrals).toHaveLength(1);
  });
});

describe('referrals: reward', () => {
  async function setup() {
    const k = createRewardsKit();
    const referrer = k.person();
    const referee = k.person();
    await k.referrals.apply(referee.id, (await k.referrals.me(referrer.id)).code);
    return { k, referrer, referee };
  }

  it('rewards both sides once when the referee first booking completes, however often it runs', async () => {
    const { k, referrer, referee } = await setup();
    const b = k.repo.seedCompleted({ customerId: referee.id, taxablePaise: 100_000 });
    await k.completion.onCompleted(b);
    await k.completion.onCompleted(b);
    await k.completion.reconcile();
    expect(await k.loyalty.balance(referrer.id)).toBe(200);
    expect(await k.loyalty.balance(referee.id)).toBe(200 + 100); // referral + the booking itself
    expect(k.repo.referrals[0]).toMatchObject({
      status: 'rewarded',
      rewardedBookingId: b.bookingId,
    });
    expect(k.repo.ledger.filter((e) => e.reason.startsWith('referral_'))).toHaveLength(2);
    expect((await k.referrals.me(referrer.id)).stats).toEqual({
      total: 1,
      rewarded: 1,
      pointsEarned: 200,
    });
  });

  it('a second completed booking by the referee pays nothing more', async () => {
    const { k, referrer, referee } = await setup();
    await k.completion.onCompleted(k.repo.seedCompleted({ customerId: referee.id }));
    await k.completion.onCompleted(k.repo.seedCompleted({ customerId: referee.id }));
    expect(await k.loyalty.balance(referrer.id)).toBe(200);
  });

  it('no reward before completion, nor for a zero-amount booking', async () => {
    const { k, referrer, referee } = await setup();
    await k.completion.reconcile();
    expect(await k.loyalty.balance(referrer.id)).toBe(0);
    await k.completion.onCompleted(
      k.repo.seedCompleted({ customerId: referee.id, taxablePaise: 0 }),
    );
    expect(k.repo.referrals[0]?.status).toBe('pending');
    expect(await k.loyalty.balance(referrer.id)).toBe(0);
  });

  it('a crash between the two credits and the status flip heals: the reconcile finishes it without double credit', async () => {
    const { k, referrer, referee } = await setup();
    const b = k.repo.seedCompleted({ customerId: referee.id });
    // Simulate: referrer was credited, then the process died.
    await k.loyalty.credit({
      userId: referrer.id,
      points: 200,
      reason: 'referral_referrer',
      refType: 'referral',
      refId: k.repo.referrals[0]!.id,
    });
    const r = await k.completion.reconcile();
    expect(r.referralsRewarded).toBe(1);
    expect(await k.loyalty.balance(referrer.id)).toBe(200);
    expect(k.repo.referrals[0]?.status).toBe('rewarded');
    void b;
  });

  it('a referral payout of 0 points still closes the referral', async () => {
    const { k, referrer, referee } = await setup();
    await k.admin.createConfig(k.actor(), { paisePerPoint: 1000, referralPoints: 0 }, META);
    await k.completion.onCompleted(k.repo.seedCompleted({ customerId: referee.id }));
    expect(k.repo.referrals[0]?.status).toBe('rewarded');
    expect(await k.loyalty.balance(referrer.id)).toBe(0);
  });
});

describe('pandit milestones', () => {
  const complete = (k: ReturnType<typeof createRewardsKit>, panditId: string, n: number) => {
    const c = k.person();
    for (let i = 0; i < n; i++)
      k.repo.seedCompleted({ customerId: c.id, panditId, taxablePaise: 0 });
    return c;
  };

  it.each([
    [24, 0],
    [25, 1],
    [99, 1],
    [100, 2],
    [250, 3],
    [499, 3],
    [500, 4],
  ])('%i completed bookings -> %i milestones', async (n, achieved) => {
    const k = createRewardsKit();
    const p = k.pandit();
    complete(k, p.panditId, n);
    await k.milestones.award(p.panditId);
    expect(k.repo.milestones).toHaveLength(achieved);
    expect(k.notifications.sent.filter((s) => s.template === 'pandit_milestone')).toHaveLength(
      achieved,
    );
  });

  it('never double-awards: observer, repeat and reconcile all agree', async () => {
    const k = createRewardsKit();
    const p = k.pandit();
    complete(k, p.panditId, 100);
    await k.milestones.award(p.panditId);
    await k.milestones.award(p.panditId);
    await k.milestones.reconcile();
    await k.completion.reconcile();
    expect(k.repo.milestones.map((m) => m.threshold).sort((a, b) => a - b)).toEqual([25, 100]);
    expect(k.notifications.sent).toHaveLength(2);
  });

  it('the reconcile catches a pandit the observer missed', async () => {
    const k = createRewardsKit();
    const p = k.pandit();
    complete(k, p.panditId, 25);
    expect(await k.milestones.reconcile()).toMatchObject({ pandits: 1, awarded: 1 });
  });

  it('a completed booking drives it through the observer path', async () => {
    const k = createRewardsKit();
    const p = k.pandit();
    complete(k, p.panditId, 24);
    const c = k.person();
    await k.completion.onCompleted(
      k.repo.seedCompleted({ customerId: c.id, panditId: p.panditId }),
    );
    expect(k.repo.milestones).toHaveLength(1);
    expect(k.repo.milestones[0]?.threshold).toBe(25);
  });

  it('bonus 0 calls nothing; bonus > 0 calls BONUS_PORT once (refType milestone) and marks credited', async () => {
    const k = createRewardsKit();
    const p = k.pandit();
    complete(k, p.panditId, 25);
    await k.milestones.award(p.panditId);
    expect(k.bonus.calls).toHaveLength(0);
    expect(k.repo.milestones[0]?.bonusStatus).toBe('none');

    const k2 = createRewardsKit();
    const p2 = k2.pandit();
    const tier = (await k2.repo.listTiers()).find((t) => t.threshold === 25)!;
    await k2.admin.updateTier(k2.actor(), tier.id, { bonusPaise: 50_000 }, META);
    complete(k2, p2.panditId, 25);
    await k2.milestones.award(p2.panditId);
    await k2.milestones.award(p2.panditId);
    await k2.milestones.reconcile();
    expect(k2.bonus.calls).toEqual([
      {
        panditId: p2.panditId,
        amountPaise: 50_000,
        refType: 'milestone',
        refId: k2.repo.milestones[0]!.id,
      },
    ]);
    expect(k2.repo.milestones[0]).toMatchObject({ bonusStatus: 'credited', bonusPaise: 50_000 });
  });

  it('a failing or absent BONUS_PORT leaves the bonus pending and the reconcile credits it later', async () => {
    const k = createRewardsKit();
    const p = k.pandit();
    const tier = (await k.repo.listTiers()).find((t) => t.threshold === 25)!;
    await k.admin.updateTier(k.actor(), tier.id, { bonusPaise: 10_000 }, META);
    complete(k, p.panditId, 25);
    k.bonus.failNext = true;
    await k.milestones.award(p.panditId);
    expect(k.repo.milestones[0]?.bonusStatus).toBe('pending');
    // the achievement itself is not blocked
    expect(k.notifications.sent).toHaveLength(1);
    expect((await k.milestones.reconcile()).bonusesCredited).toBe(1);
    expect(k.repo.milestones[0]?.bonusStatus).toBe('credited');

    const none = createRewardsKit({ withBonusPort: false });
    const p2 = none.pandit();
    const t2 = (await none.repo.listTiers()).find((t) => t.threshold === 25)!;
    await none.admin.updateTier(none.actor(), t2.id, { bonusPaise: 10_000 }, META);
    complete(none, p2.panditId, 25);
    await none.milestones.award(p2.panditId);
    expect(none.repo.milestones[0]?.bonusStatus).toBe('pending');
  });

  it('editing a tier later does not rewrite an awarded milestone', async () => {
    const k = createRewardsKit();
    const p = k.pandit();
    complete(k, p.panditId, 25);
    await k.milestones.award(p.panditId);
    const tier = (await k.repo.listTiers()).find((t) => t.threshold === 25)!;
    await k.admin.updateTier(k.actor(), tier.id, { threshold: 30, bonusPaise: 1 }, META);
    expect(k.repo.milestones[0]).toMatchObject({ threshold: 25, bonusPaise: 0 });
    await rejectsWith(
      k.admin.updateTier(k.actor(), tier.id, { threshold: 100 }, META),
      'TIER_THRESHOLD_TAKEN',
    );
    await rejectsWith(
      k.admin.updateTier(k.actor(), '00000000-0000-4000-8000-000000000000', { nameEn: 'x' }, META),
      'TIER_NOT_FOUND',
    );
  });

  it('the pandit view: tier, count, next threshold, progress, achieved list', async () => {
    const k = createRewardsKit();
    const p = k.pandit();
    complete(k, p.panditId, 62);
    await k.milestones.award(p.panditId);
    const v = await k.milestones.viewFor(p.user.id);
    expect(v).toMatchObject({
      completedBookings: 62,
      currentTier: { threshold: 25, nameEn: 'Bronze' },
      nextTier: { threshold: 100 },
      remainingToNext: 38,
      progressPercent: 49,
    });
    expect(v.achieved.map((a) => a.threshold)).toEqual([25]);
    expect(v.tiers).toHaveLength(4);
    await rejectsWith(k.milestones.viewFor(k.person().id), 'PANDIT_PROFILE_NOT_FOUND');
  });
});

describe('append-only', () => {
  it('the in-memory ledger exposes no way to change a row; balances are always recomputed', async () => {
    const k = createRewardsKit();
    const u = k.person();
    await k.loyalty.credit({
      userId: u.id,
      points: 10,
      reason: 'review',
      refType: 'review',
      refId: 'a',
    });
    expect(
      Object.getOwnPropertyNames(Object.getPrototypeOf(k.repo)).filter((n) =>
        /^(update|delete|remove|set)Ledger/i.test(n),
      ),
    ).toEqual([]);
    expect(await k.repo.balance(u.id)).toBe(10);
  });
});

describe('booking-completed observer', () => {
  const notice = (
    k: ReturnType<typeof createRewardsKit>,
    to: string,
    customerId: string,
    panditId: string | null,
  ) =>
    ({
      bookingId: 'bk-1',
      event: 'complete',
      from: 'in_progress',
      to,
      actor: { userId: null, role: 'system' },
      after: { customerId, panditId, quote: { taxablePaise: 20_000 }, completedAt: k.time.now },
      before: {},
      at: k.time.now,
    }) as unknown as Parameters<
      ReturnType<typeof createRewardsKit>['completion']['onTransition']
    >[0];

  it('acts on -> completed only, and a repeat of the same notice changes nothing', async () => {
    const k = createRewardsKit();
    const c = k.person();
    await k.completion.onTransition(notice(k, 'reviewed', c.id, null));
    await k.completion.onTransition(notice(k, 'in_progress', c.id, null));
    expect(k.repo.ledger).toHaveLength(0);
    await k.completion.onTransition(notice(k, 'completed', c.id, null));
    await k.completion.onTransition(notice(k, 'completed', c.id, null));
    expect(await k.loyalty.balance(c.id)).toBe(20);
  });

  it('one failing step does not block the others (the reconcile retries it)', async () => {
    const k = createRewardsKit();
    const p = k.pandit();
    const c = k.person();
    for (let i = 0; i < 25; i++)
      k.repo.seedCompleted({ customerId: c.id, panditId: p.panditId, taxablePaise: 0 });
    const boom = k.repo.activeLoyaltyConfig.bind(k.repo);
    k.repo.activeLoyaltyConfig = () => Promise.reject(new Error('db blip'));
    await k.completion.onCompleted(
      k.repo.seedCompleted({ customerId: c.id, panditId: p.panditId, taxablePaise: 0 }),
    );
    expect(k.repo.milestones).toHaveLength(1);
    k.repo.activeLoyaltyConfig = boom;
  });
});
