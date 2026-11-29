import { HttpException } from '@nestjs/common';
import { SubscriptionsHandlers } from './subscriptions.handlers.js';
import { SUBSCRIPTION_RECEIPT_NOTE_EN } from './receipt-email.js';
import { ADMIN_USER, META, createSubscriptionsKit } from './testing/kit.js';

const DAY = 86_400_000;
const code = (e: unknown) => (e as HttpException).getResponse() as { code: string };
const rejectsWith = async (p: Promise<unknown>, c: string) => {
  const e: unknown = await p.then(
    () => null,
    (x: unknown) => x,
  );
  expect(e).toBeInstanceOf(HttpException);
  expect(code(e).code).toBe(c);
};

describe('plans and admin sync', () => {
  it('only synced plans are public; sync creates both once, audited, and is idempotent', async () => {
    const k = createSubscriptionsKit();
    expect(await k.subscriptions.plans()).toEqual([]);

    const first = await k.admin.syncPlans(ADMIN_USER, META);
    expect(first.plans.map((p) => [p.code, p.outcome])).toEqual([
      ['premium_monthly', 'created'],
      ['premium_yearly', 'created'],
    ]);
    expect(k.provider.calls.filter((c) => c === 'createPlan')).toHaveLength(2);
    expect(k.repo.audits.map((a) => a.action)).toEqual([
      'subscription_plan.sync',
      'subscription_plan.sync',
    ]);
    expect(k.repo.audits[0]).toMatchObject({ actorId: ADMIN_USER.id, requestId: META.requestId });

    const plans = await k.subscriptions.plans();
    expect(plans).toEqual([
      expect.objectContaining({
        code: 'premium_monthly',
        period: 'monthly',
        amountPaise: 9900,
        currency: 'INR',
      }),
      expect.objectContaining({ code: 'premium_yearly', period: 'yearly', amountPaise: 79_900 }),
    ]);
    expect(plans[0]!.perks.length).toBeGreaterThan(0);
    // The seed prices are the contract's, as integer paise, and nothing provider-side leaks.
    expect(JSON.stringify(plans)).not.toContain('plan_fake');

    const second = await k.admin.syncPlans(ADMIN_USER, META);
    expect(second.plans.map((p) => p.outcome)).toEqual(['already_synced', 'already_synced']);
    expect(second.plans.every((p) => p.drift === null)).toBe(true);
    expect(k.provider.calls.filter((c) => c === 'createPlan')).toHaveLength(2);
    expect(k.repo.audits).toHaveLength(2);
  });

  it('reports drift of a synced plan and a per-plan failure without stopping the other', async () => {
    const k = createSubscriptionsKit();
    k.provider.failNext = 'createPlan';
    const r = await k.admin.syncPlans(ADMIN_USER, META);
    expect(r.plans.map((p) => p.outcome)).toEqual(['failed', 'created']);
    expect(r.plans[0]!.error).toBe('SUBSCRIPTION_PROVIDER_ERROR');
    const retry = await k.admin.syncPlans(ADMIN_USER, META);
    expect(retry.plans.map((p) => p.outcome)).toEqual(['created', 'already_synced']);

    const monthly = [...k.repo.plans.values()].find((p) => p.code === 'premium_monthly')!;
    k.provider.plans.get(monthly.razorpayPlanId!)!.amountPaise = 12_300;
    const drift = await k.admin.syncPlans(ADMIN_USER, META);
    expect(drift.plans[0]!.drift).toContain('amount');
  });
});

describe('creating a subscription', () => {
  it('rejects an unknown or unsynced plan', async () => {
    const k = createSubscriptionsKit();
    const u = k.user();
    await rejectsWith(k.checkout(u, 'premium_monthly'), 'PLAN_NOT_AVAILABLE');
    await k.syncPlans();
    await rejectsWith(k.checkout(u, 'nope_plan'), 'PLAN_NOT_AVAILABLE');
  });

  it('opens a gateway subscription with total_count, customer_notify and the key id', async () => {
    const k = createSubscriptionsKit();
    await k.syncPlans();
    const u = k.user();
    const r = await k.checkout(u, 'premium_yearly');
    expect(r.keyId).toBe(k.provider.keyId);
    expect(r.providerSubscriptionId).toMatch(/^sub_fake_/);
    expect(k.provider.createRequests).toHaveLength(1);
    expect(k.provider.createRequests[0]).toMatchObject({
      totalCount: 10,
      customerNotify: true,
      notes: { user_id: u.id, plan_code: 'premium_yearly' },
    });
    expect(k.provider.createRequests[0]!.expireBy!.getTime()).toBe(k.time.now.getTime() + DAY);
    expect(k.row(r.subscriptionId)).toMatchObject({
      status: 'created',
      userId: u.id,
      totalCount: 10,
    });
    // Nothing is premium until the gateway says so.
    expect((await k.subscriptions.me(u)).premium).toBe(false);
  });

  it('a retry of the same plan reuses the unfinished checkout; another plan replaces it', async () => {
    const k = createSubscriptionsKit();
    await k.syncPlans();
    const u = k.user();
    const a = await k.checkout(u, 'premium_monthly');
    const again = await k.checkout(u, 'premium_monthly');
    expect(again).toEqual(a);
    expect(k.provider.createRequests).toHaveLength(1);

    const other = await k.checkout(u, 'premium_yearly');
    expect(other.subscriptionId).not.toBe(a.subscriptionId);
    expect(k.row(a.subscriptionId).status).toBe('cancelled');
    expect(k.provider.cancelRequests).toEqual([
      { subscriptionId: a.providerSubscriptionId, atCycleEnd: false },
    ]);
  });

  it('a stale unfinished checkout is abandoned after 24 h', async () => {
    const k = createSubscriptionsKit();
    await k.syncPlans();
    const u = k.user();
    const a = await k.checkout(u);
    k.time.now = new Date(k.time.now.getTime() + 25 * 3_600_000);
    const b = await k.checkout(u);
    expect(b.subscriptionId).not.toBe(a.subscriptionId);
    expect(k.row(a.subscriptionId).status).toBe('cancelled');
  });

  it('409 SUBSCRIPTION_EXISTS once a subscription is further along', async () => {
    const k = createSubscriptionsKit();
    const { u } = await k.subscribed();
    await rejectsWith(k.checkout(u, 'premium_yearly'), 'SUBSCRIPTION_EXISTS');
  });

  it('a gateway failure stores nothing', async () => {
    const k = createSubscriptionsKit();
    await k.syncPlans();
    const u = k.user();
    k.provider.failNext = 'createSubscription';
    await rejectsWith(k.checkout(u), 'SUBSCRIPTION_PROVIDER_ERROR');
    expect(k.repo.subscriptions.size).toBe(0);
    await expect(k.checkout(u)).resolves.toBeDefined();
  });
});

describe('webhooks: state moves only from verified events', () => {
  it('authenticated, activated and charged make the user premium with ONE charge and ONE receipt', async () => {
    const k = createSubscriptionsKit();
    const { u, record } = await k.subscribed();
    const row = k.row(record.id);
    expect(row).toMatchObject({ status: 'active', paidCount: 1, remainingCount: 119 });
    expect(row.currentPeriodEnd!.getTime()).toBe(k.time.now.getTime() + 30 * DAY);

    const me = await k.subscriptions.me(u);
    expect(me).toMatchObject({ premium: true, source: 'subscription' });
    expect(me.subscription).toMatchObject({
      planCode: 'premium_monthly',
      status: 'active',
      amountPaise: 9900,
    });
    expect(JSON.stringify(me)).not.toContain('sub_fake');

    // `activated` and `charged` carried the same first payment.
    expect(k.repo.charges.size).toBe(1);
    const charge = [...k.repo.charges.values()][0]!;
    expect(charge).toMatchObject({ amountPaise: 9900, userId: u.id, status: 'captured' });

    await k.pump();
    expect(k.recorder.sent).toHaveLength(1);
    expect(k.repo.charges.get(charge.id)!.receiptEmailedAt).not.toBeNull();
  });

  it('the receipt says payment receipt, not a tax invoice, and consumes no invoice number', async () => {
    const k = createSubscriptionsKit();
    await k.subscribed();
    await k.pump();
    const mail = k.recorder.sent[0]!;
    expect(mail.text).toContain(SUBSCRIPTION_RECEIPT_NOTE_EN);
    expect(mail.text).toContain('payment receipt, not a tax invoice');
    expect(mail.html).toContain('payment receipt, not a tax invoice');
    expect(mail.subject.toLowerCase()).toContain('not a tax invoice');
    expect(mail.attachments ?? []).toHaveLength(0);
    expect(mail.text).toContain('99.00');
    // No invoice row of the bookings module exists.
    expect(k.repo.audits).toHaveLength(2); // only the two plan syncs
  });

  it('a redelivered event (same provider event id) is a no-op', async () => {
    const k = createSubscriptionsKit();
    const { started, first } = await k.subscribed();
    const before = structuredClone(k.row(started.subscriptionId));
    // Replay the stored `charged` event under the same id, after the gateway moved on.
    k.provider.simulateRenewal(started.providerSubscriptionId);
    const eventIds = [...k.repo.webhookEvents.keys()];
    const charged = [...k.repo.webhookEvents.values()].find(
      (e) => e.eventType === 'subscription.charged',
    )!;
    const r = await k.hook('charged', started.providerSubscriptionId, {
      eventId: charged.eventId,
      payment: first.payment,
    });
    expect(r.receipt.status).toBe('duplicate');
    expect(k.row(started.subscriptionId)).toEqual(before);
    expect([...k.repo.webhookEvents.keys()]).toEqual(eventIds);
    expect(k.repo.charges.size).toBe(1);
  });

  it('the handler itself dedupes a provider event id that reaches it twice (replay of a processed event)', async () => {
    const k = createSubscriptionsKit();
    const { started, first } = await k.subscribed();
    const charged = [...k.repo.webhookEvents.values()].find(
      (e) => e.eventType === 'subscription.charged',
    )!;
    const note = await k.registry.dispatch({
      kind: 'subscription',
      event: 'subscription.charged',
      eventId: charged.eventId,
      createdAt: 1,
      subscription: k.provider.webhookEntity(started.providerSubscriptionId) as never,
      payment: k.provider.paymentEntity(first.payment) as never,
    });
    expect(note).toBe('duplicate_event');
    expect(k.repo.charges.size).toBe(1);
  });

  it('out of order: charged before activated before authenticated ends in the same state', async () => {
    const k = createSubscriptionsKit();
    await k.syncPlans();
    const u = k.user();
    const s = await k.checkout(u);
    const t0 = Math.floor(k.time.now.getTime() / 1000);
    const first = k.provider.simulateFirstCharge(s.providerSubscriptionId);
    // Delivered in the WRONG order: charged (t0+2), activated (t0+1), authenticated (t0).
    await k.hook('charged', s.providerSubscriptionId, {
      payment: first.payment,
      createdAt: t0 + 2,
    });
    // Older snapshots are produced from the same gateway state; make them look older by status/time only.
    await k.hook('activated', s.providerSubscriptionId, {
      payment: first.payment,
      createdAt: t0 + 1,
    });
    k.provider.simulateStatus(s.providerSubscriptionId, 'authenticated');
    await k.hook('authenticated', s.providerSubscriptionId, { createdAt: t0 });
    k.provider.simulateStatus(s.providerSubscriptionId, 'authenticated'); // keep the fake in step
    const row = k.row(s.subscriptionId);
    expect(row.status).toBe('active');
    expect(row.paidCount).toBe(1);
    expect(row.currentPeriodEnd).not.toBeNull();
    expect(k.repo.charges.size).toBe(1);
    expect((await k.subscriptions.me(u)).premium).toBe(true);
  });

  it('a late stale event never shrinks the paid period', async () => {
    const k = createSubscriptionsKit();
    const { started } = await k.subscribed();
    const end1 = k.row(started.subscriptionId).currentPeriodEnd!;
    await k.advance(31 * DAY);
    const renewal = k.provider.simulateRenewal(started.providerSubscriptionId);
    await k.hook('charged', started.providerSubscriptionId, { payment: renewal.payment });
    const end2 = k.row(started.subscriptionId).currentPeriodEnd!;
    expect(end2.getTime()).toBeGreaterThan(end1.getTime());
    // An old `activated` (created_at long ago) with the first period arrives now.
    await k.deliver(
      'subscription.activated',
      {
        subscription: {
          entity: {
            ...k.provider.webhookEntity(started.providerSubscriptionId),
            current_end: Math.floor(end1.getTime() / 1000),
            paid_count: 1,
          },
        },
      },
      undefined,
      1,
    );
    expect(k.row(started.subscriptionId).currentPeriodEnd).toEqual(end2);
    expect(k.row(started.subscriptionId).paidCount).toBe(2);
    expect(k.repo.charges.size).toBe(2);
  });

  it('pending -> halted -> charged brings it back; halted keeps the paid period only', async () => {
    const k = createSubscriptionsKit();
    const { u, started } = await k.subscribed();
    const id = started.providerSubscriptionId;
    await k.advance(31 * DAY); // the paid period is over, the renewal fails
    k.provider.simulateStatus(id, 'pending');
    await k.hook('pending', id);
    expect(k.row(started.subscriptionId).status).toBe('pending');
    expect((await k.subscriptions.me(u)).premium).toBe(false);
    await k.advance(60_000);
    k.provider.simulateStatus(id, 'halted');
    await k.hook('halted', id);
    expect(k.row(started.subscriptionId).status).toBe('halted');
    await k.advance(60_000);
    const renewal = k.provider.simulateRenewal(id);
    await k.hook('charged', id, { payment: renewal.payment });
    expect(k.row(started.subscriptionId).status).toBe('active');
    expect((await k.subscriptions.me(u)).premium).toBe(true);
  });

  it('events for a subscription we do not know are acknowledged and finished, not retried or dead-lettered', async () => {
    const k = createSubscriptionsKit();
    const r = await k.deliver('subscription.charged', {
      subscription: { entity: { id: 'sub_not_ours', status: 'active' } },
    });
    expect(r.receipt.status).toBe('accepted');
    const phase5 = await k.repo_bookings_event(r.eventId);
    // A processed event keeps its note in `lastError` (Phase 5 behaviour for events that needed no action).
    expect(phase5).toMatchObject({ lastError: 'unknown_subscription', deadLetteredAt: null });
    expect(phase5?.processedAt).not.toBeNull();
    // Nothing of ours was claimed or stored.
    expect(k.repo.webhookEvents.size).toBe(0);
    expect(k.repo.subscriptions.size).toBe(0);
  });

  it('stores no card data, contact details or notes of the subscription entity', async () => {
    const k = createSubscriptionsKit();
    const { started } = await k.subscribed();
    await k.deliver('subscription.updated', {
      subscription: {
        entity: {
          ...k.provider.webhookEntity(started.providerSubscriptionId),
          customer_email: 'x@example.com',
          customer_contact: '+919999999999',
          notes: { secret: 'v' },
        },
      },
    });
    const stored = JSON.stringify([...k.repo.webhookEvents.values()]);
    expect(stored).not.toContain('example.com');
    expect(stored).not.toContain('9999999999');
  });

  it('a signature that does not verify is refused and changes nothing', async () => {
    const k = createSubscriptionsKit();
    const { started } = await k.subscribed();
    const before = structuredClone(k.row(started.subscriptionId));
    const body = Buffer.from(
      JSON.stringify({
        event: 'subscription.cancelled',
        payload: {
          subscription: { entity: { id: started.providerSubscriptionId, status: 'cancelled' } },
        },
      }),
    );
    await expect(
      k.webhooks.receive(body, { signature: 'bad', eventId: 'evt_forged' }),
    ).rejects.toBeInstanceOf(HttpException);
    expect(k.row(started.subscriptionId)).toEqual(before);
  });
});

describe('cancel', () => {
  it('cancel at cycle end keeps premium and the status until the gateway says cancelled', async () => {
    const k = createSubscriptionsKit();
    const { u, started } = await k.subscribed();
    const view = await k.subscriptions.cancel(u, started.subscriptionId, { atCycleEnd: true });
    expect(view).toMatchObject({ status: 'active', cancelAtCycleEnd: true, nextChargeAt: null });
    expect(k.provider.cancelRequests).toEqual([
      { subscriptionId: started.providerSubscriptionId, atCycleEnd: true },
    ]);
    expect((await k.subscriptions.me(u)).premium).toBe(true);

    // Idempotent: asking again does not call the gateway again.
    await k.subscriptions.cancel(u, started.subscriptionId, { atCycleEnd: true });
    expect(k.provider.cancelRequests).toHaveLength(1);

    // The paid cycle ends: Razorpay cancels; access runs to the end of the period, then stops.
    k.provider.simulateCycleEnd(started.providerSubscriptionId);
    await k.hook('cancelled', started.providerSubscriptionId);
    expect(k.row(started.subscriptionId)).toMatchObject({ status: 'cancelled' });
    expect((await k.subscriptions.me(u)).premium).toBe(true);
    await k.advance(31 * DAY);
    expect((await k.subscriptions.me(u)).premium).toBe(false);
  });

  it('cancelling immediately still honours the paid period; a new subscription is then possible', async () => {
    const k = createSubscriptionsKit();
    const { u, started } = await k.subscribed();
    const view = await k.subscriptions.cancel(u, started.subscriptionId, { atCycleEnd: false });
    expect(view.status).toBe('cancelled');
    expect((await k.subscriptions.me(u)).premium).toBe(true);
    await expect(k.checkout(u, 'premium_yearly')).resolves.toBeDefined();
  });

  it('is owner-only: somebody else gets 404 and nothing happens', async () => {
    const k = createSubscriptionsKit();
    const { started } = await k.subscribed();
    const other = k.user();
    await rejectsWith(
      k.subscriptions.cancel(other, started.subscriptionId, { atCycleEnd: true }),
      'SUBSCRIPTION_NOT_FOUND',
    );
    await rejectsWith(
      k.subscriptions.verify(other, started.subscriptionId, {
        razorpayPaymentId: 'pay_x',
        razorpaySignature: 'sig',
      }),
      'SUBSCRIPTION_NOT_FOUND',
    );
    expect(k.provider.cancelRequests).toHaveLength(0);
  });

  it('a created or authenticated subscription is cancelled immediately (cycle end is refused by the gateway)', async () => {
    const k = createSubscriptionsKit();
    await k.syncPlans();
    const u = k.user();
    const s = await k.checkout(u);
    const view = await k.subscriptions.cancel(u, s.subscriptionId, { atCycleEnd: true });
    expect(view.status).toBe('cancelled');
    expect(k.provider.cancelRequests[0]!.atCycleEnd).toBe(false);
  });

  it('a gateway failure leaves the subscription as it was', async () => {
    const k = createSubscriptionsKit();
    const { u, started } = await k.subscribed();
    k.provider.failNext = 'cancelSubscription';
    await rejectsWith(
      k.subscriptions.cancel(u, started.subscriptionId, { atCycleEnd: false }),
      'SUBSCRIPTION_NOT_CANCELLABLE',
    );
    expect(k.row(started.subscriptionId).status).toBe('active');
  });

  it('an admin cancel is audited with the reason in the same step', async () => {
    const k = createSubscriptionsKit();
    const { started } = await k.subscribed();
    const before = k.repo.audits.length;
    const detail = await k.admin.cancel(
      ADMIN_USER,
      started.subscriptionId,
      { atCycleEnd: false, reason: 'chargeback dispute' },
      META,
    );
    expect(detail.subscription.status).toBe('cancelled');
    expect(detail.entitlement.premium).toBe(true);
    const audit = k.repo.audits.slice(before);
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({
      action: 'subscription.cancel',
      targetType: 'subscription',
      targetId: started.subscriptionId,
      actorId: ADMIN_USER.id,
    });
    expect(JSON.stringify(audit[0]!.after)).toContain('chargeback dispute');
    expect(k.row(started.subscriptionId).cancelledBy).toBe(ADMIN_USER.id);
  });
});

describe('verify (browser callback hint)', () => {
  it('checks HMAC(payment|subscription) with OUR subscription id, then reads the gateway', async () => {
    const k = createSubscriptionsKit();
    await k.syncPlans();
    const u = k.user();
    const s = await k.checkout(u);
    const first = k.provider.simulateFirstCharge(s.providerSubscriptionId);
    const view = await k.subscriptions.verify(u, s.subscriptionId, {
      razorpayPaymentId: first.payment.paymentId,
      razorpaySubscriptionId: s.providerSubscriptionId,
      razorpaySignature: first.signature,
    });
    // The gateway said active: the page does not have to wait for the webhook.
    expect(view.status).toBe('active');
    expect((await k.subscriptions.me(u)).premium).toBe(true);
  });

  it('a forged signature, or a subscription id that is not ours, is a 400 and changes nothing', async () => {
    const k = createSubscriptionsKit();
    await k.syncPlans();
    const u = k.user();
    const s = await k.checkout(u);
    const first = k.provider.simulateFirstCharge(s.providerSubscriptionId);
    await rejectsWith(
      k.subscriptions.verify(u, s.subscriptionId, {
        razorpayPaymentId: first.payment.paymentId,
        razorpaySignature: 'f'.repeat(64),
      }),
      'PAYMENT_SIGNATURE_INVALID',
    );
    await rejectsWith(
      k.subscriptions.verify(u, s.subscriptionId, {
        razorpayPaymentId: first.payment.paymentId,
        razorpaySubscriptionId: 'sub_someone_elses',
        razorpaySignature: first.signature,
      }),
      'PAYMENT_SIGNATURE_INVALID',
    );
    expect(k.row(s.subscriptionId).status).toBe('created');
    expect(k.provider.calls.filter((c) => c === 'fetchSubscription')).toHaveLength(0);
  });

  it('a gateway outage during verify is not an error (the webhook catches up)', async () => {
    const k = createSubscriptionsKit();
    await k.syncPlans();
    const u = k.user();
    const s = await k.checkout(u);
    const first = k.provider.simulateFirstCharge(s.providerSubscriptionId);
    k.provider.failNext = 'fetchSubscription';
    const view = await k.subscriptions.verify(u, s.subscriptionId, {
      razorpayPaymentId: first.payment.paymentId,
      razorpaySignature: first.signature,
    });
    expect(view.status).toBe('created');
  });
});

describe('reconcile', () => {
  it('repairs a subscription whose webhook never came, and leaves recent ones alone', async () => {
    const k = createSubscriptionsKit();
    await k.syncPlans();
    const u = k.user();
    const s = await k.checkout(u);
    k.provider.simulateFirstCharge(s.providerSubscriptionId); // no webhook delivered

    const early = await k.sync.reconcile();
    expect(early.checked).toBe(0);

    await k.advance(25 * 3_600_000);
    const r = await k.sync.reconcile();
    expect(r).toMatchObject({ checked: 1, repaired: 1, errors: 0 });
    expect(k.row(s.subscriptionId).status).toBe('active');
    expect((await k.subscriptions.me(u)).premium).toBe(true);
    // Just synced: not fetched again.
    expect((await k.sync.reconcile()).checked).toBe(0);
  });

  it('an unfinished checkout the gateway expired frees the user', async () => {
    const k = createSubscriptionsKit();
    await k.syncPlans();
    const u = k.user();
    const s = await k.checkout(u);
    k.provider.simulateStatus(s.providerSubscriptionId, 'expired');
    await k.advance(25 * 3_600_000);
    await k.sync.reconcile();
    expect(k.row(s.subscriptionId).status).toBe('expired');
    await expect(k.checkout(u)).resolves.toBeDefined();
  });

  it('counts a gateway error and keeps going; requeues a lost receipt e-mail', async () => {
    const k = createSubscriptionsKit();
    const { started } = await k.subscribed();
    await k.pump();
    expect(k.recorder.sent).toHaveLength(1);
    // A receipt that never went out (the job was lost).
    const charge = [...k.repo.charges.values()][0]!;
    charge.receiptEmailedAt = null;
    await k.advance(25 * 3_600_000);
    k.provider.failNext = 'fetchSubscription';
    const r = await k.sync.reconcile();
    expect(r.errors).toBe(1);
    expect(r.receiptsRequeued).toBe(1);
    await k.pump();
    expect(k.recorder.sent).toHaveLength(2);
    expect(k.row(started.subscriptionId).status).toBe('active');
  });

  it('the hourly job is scheduled with the other reconcile passes', async () => {
    const k = createSubscriptionsKit();
    const repeated: [string, number][] = [];
    await new SubscriptionsHandlers(k.receipts, k.sync).schedule({
      repeat: (name: string, ms: number) => {
        repeated.push([name, ms]);
        return Promise.resolve();
      },
    } as never);
    expect(repeated).toEqual([['subscriptions.reconcile', 3_600_000]]);
  });
});

describe('premium grants', () => {
  const future = (days: number, k: ReturnType<typeof createSubscriptionsKit>) =>
    new Date(k.time.now.getTime() + days * DAY);

  it('a grant gives premium until it expires; revoking ends it; both are audited', async () => {
    const k = createSubscriptionsKit();
    const u = k.user();
    const g = await k.admin.createGrant(
      ADMIN_USER,
      { userId: u.id, until: future(10, k), reason: 'press partner' },
      META,
    );
    expect(g).toMatchObject({ userId: u.id, grantedBy: ADMIN_USER.id, revokedAt: null });
    const me = await k.subscriptions.me(u);
    expect(me).toMatchObject({ premium: true, source: 'grant', subscription: null });
    expect(me.currentPeriodEnd).toBe(future(10, k).toISOString());
    expect(await k.entitlement.hasPremium(u.id)).toBe(true);

    await k.admin.revokeGrant(ADMIN_USER, g.id, META);
    expect(await k.entitlement.hasPremium(u.id)).toBe(false);
    expect(k.repo.audits.map((a) => a.action)).toEqual([
      'premium_grant.create',
      'premium_grant.revoke',
    ]);
    expect(JSON.stringify(k.repo.audits[0]!.after)).toContain('press partner');
    // Revoking twice is fine; the row is kept.
    await k.admin.revokeGrant(ADMIN_USER, g.id, META);
    expect(k.repo.grants.size).toBe(1);

    const u2 = k.user();
    await k.admin.createGrant(
      ADMIN_USER,
      { userId: u2.id, until: future(1, k), reason: 'short trial' },
      META,
    );
    await k.advance(2 * DAY);
    expect(await k.entitlement.hasPremium(u2.id)).toBe(false);
  });

  it('rejects a past or absurdly far date, an unknown user and an unknown grant', async () => {
    const k = createSubscriptionsKit();
    const u = k.user();
    await rejectsWith(
      k.admin.createGrant(ADMIN_USER, { userId: u.id, until: future(-1, k), reason: 'abc' }, META),
      'VALIDATION_ERROR',
    );
    await rejectsWith(
      k.admin.createGrant(
        ADMIN_USER,
        { userId: u.id, until: future(365 * 6, k), reason: 'abc' },
        META,
      ),
      'VALIDATION_ERROR',
    );
    await rejectsWith(
      k.admin.createGrant(
        ADMIN_USER,
        { userId: '00000000-0000-4000-8000-0000000000ff', until: future(5, k), reason: 'abc' },
        META,
      ),
      'USER_NOT_FOUND',
    );
    await rejectsWith(
      k.admin.revokeGrant(ADMIN_USER, '00000000-0000-4000-8000-0000000000ee', META),
      'PREMIUM_GRANT_NOT_FOUND',
    );
    expect(k.repo.audits).toHaveLength(0);
  });
});

describe('admin list and detail', () => {
  it('lists with filters and shows the charges and entitlement of one subscription', async () => {
    const k = createSubscriptionsKit();
    const a = await k.subscribed('premium_monthly');
    const b = await k.subscribed('premium_yearly');
    await k.subscriptions.cancel(b.u, b.started.subscriptionId, { atCycleEnd: false });

    const all = await k.admin.list({ limit: 20 });
    expect(all.items).toHaveLength(2);
    const active = await k.admin.list({ status: 'active', limit: 20 });
    expect(active.items.map((s) => s.id)).toEqual([a.started.subscriptionId]);
    const yearly = await k.admin.list({ plan: 'premium_yearly', limit: 20 });
    expect(yearly.items.map((s) => s.id)).toEqual([b.started.subscriptionId]);
    const paged = await k.admin.list({ limit: 1 });
    expect(paged.items).toHaveLength(1);
    expect(paged.nextCursor).toBeTruthy();

    const detail = await k.admin.get(a.started.subscriptionId);
    expect(detail.charges).toHaveLength(1);
    expect(detail.entitlement).toMatchObject({ premium: true, source: 'subscription' });
    await rejectsWith(
      k.admin.get('00000000-0000-4000-8000-0000000000dd'),
      'SUBSCRIPTION_NOT_FOUND',
    );
  });
});

describe('charges (my receipts)', () => {
  it('lists my recurring payments newest first, owner only, as receipts', async () => {
    const k = createSubscriptionsKit();
    const { u, started } = await k.subscribed();
    await k.advance(31 * DAY);
    const renewal = k.provider.simulateRenewal(started.providerSubscriptionId);
    await k.hook('charged', started.providerSubscriptionId, { payment: renewal.payment });

    const page = await k.subscriptions.charges(u, { limit: 20 });
    expect(page.items).toHaveLength(2);
    expect(page.items[0]!.paidAt > page.items[1]!.paidAt).toBe(true);
    expect(page.items.every((c) => c.documentKind === 'receipt' && c.amountPaise === 9900)).toBe(
      true,
    );
    expect((await k.subscriptions.charges(k.user(), { limit: 20 })).items).toHaveLength(0);
  });
});
