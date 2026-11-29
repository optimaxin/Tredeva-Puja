import { randomUUID } from 'node:crypto';
import type { AuthUser } from '../../auth/auth.types.js';
import { type FakePaymentProvider } from '../../bookings/payments/fake-payment.provider.js';
import { PaymentWebhookProcessor } from '../../bookings/payments/payment-webhook.processor.js';
import { PROCESS_WEBHOOK_JOB } from '../../bookings/payments/payment-webhook.service.js';
import { RefundEventRegistry } from '../../bookings/payments/refund-event-handler.js';
import { SubscriptionEventRegistry } from '../../bookings/payments/subscription-events.js';
import { TempleOrderEventRegistry } from '../../bookings/payments/temple-order-events.js';
import { createBookingsKit, type KitOptions } from '../../bookings/testing/kit.js';
import { TestQueue } from '../../dispatch/testing/test-queue.js';
import { PremiumEntitlementService } from '../entitlement.service.js';
import { FakeSubscriptionProvider } from '../provider/fake-subscription.provider.js';
import type { SubscriptionRecord } from '../repositories/subscriptions.repository.js';
import { SubscriptionsEventHandler } from '../subscription-event.handler.js';
import { SubscriptionReceiptService } from '../subscription-receipt.service.js';
import { SubscriptionSyncService } from '../subscription-sync.service.js';
import { SubscriptionsAdminService } from '../subscriptions-admin.service.js';
import { SubscriptionsHandlers } from '../subscriptions.handlers.js';
import { SubscriptionsService } from '../subscriptions.service.js';
import { InMemorySubscriptionsRepository } from './in-memory.js';

export { ADMIN_USER, META } from '../../bookings/testing/kit.js';

/** Everything subscriptions needs, wired in memory on top of the bookings kit (one fake clock, one outbox, one queue). */
export function createSubscriptionsKit(opts: KitOptions = {}) {
  const holder: { kit?: ReturnType<typeof createBookingsKit> } = {};
  const queue = new TestQueue(() => holder.kit!.time.now);
  const base = createBookingsKit({ ...opts, queue });
  holder.kit = base;
  const gateway = base.provider as FakePaymentProvider;
  gateway.clock = base.clock;
  const provider = new FakeSubscriptionProvider();
  provider.clock = base.clock;

  const repo = new InMemorySubscriptionsRepository(base.repo);
  repo.now = base.clock;

  const sync = new SubscriptionSyncService(repo, provider, base.clock);
  const subscriptions = new SubscriptionsService(repo, provider, sync, base.clock);
  const admin = new SubscriptionsAdminService(
    repo,
    provider,
    base.identity.users,
    subscriptions,
    base.clock,
  );
  const receipts = new SubscriptionReceiptService(
    repo,
    base.identity.users,
    base.crypto,
    base.emailSender,
    base.metrics,
    base.clock,
  );
  const entitlement = new PremiumEntitlementService(repo, base.clock);

  // The same registrations the modules make in production.
  const subscriptionEvents = new SubscriptionEventRegistry();
  new SubscriptionsEventHandler(subscriptionEvents, sync).onModuleInit();
  const processor = new PaymentWebhookProcessor(
    base.repo,
    base.provider,
    base.payments,
    new RefundEventRegistry([base.completion]),
    base.metrics,
    new TempleOrderEventRegistry(),
    subscriptionEvents,
  );
  // The bookings kit registered a processor WITHOUT the registry: the real one replaces it (same job name).
  base.queue.process(PROCESS_WEBHOOK_JOB, (d: { eventId: string }, ctx) =>
    processor.run(d.eventId, ctx),
  );
  new SubscriptionsHandlers(receipts, sync).register({
    queue: base.queue,
    counted: <T>(_job: string, handler: T) => handler,
  });

  const user = (over: Partial<AuthUser> = {}) => base.withEmail(base.user(over));

  /** Marks both plans synced through the admin action (the Razorpay plans are created in the fake gateway). */
  async function syncPlans() {
    return admin.syncPlans(base.withEmail(base.user({ roles: ['admin'] })), {
      requestId: 'req-sync',
      ip: null,
    });
  }

  /** The customer starts checkout. Requires synced plans. */
  const checkout = (u: AuthUser, planCode = 'premium_monthly') =>
    subscriptions.create(u, { planCode });

  /** Delivers a signed Razorpay webhook through the real intake (HMAC, dedupe, queue) and runs the jobs that are due. */
  async function deliver(
    event: string,
    payload: Record<string, unknown>,
    eventId = `evt_${randomUUID()}`,
    createdAt = Math.floor(base.time.now.getTime() / 1000),
  ) {
    const body = Buffer.from(JSON.stringify({ event, created_at: createdAt, payload }));
    const receipt = await base.webhooks.receive(body, {
      signature: gateway.signWebhook(body),
      eventId,
    });
    await queue.runDue();
    return { receipt, eventId };
  }

  /** `subscription.<name>` with the CURRENT state of the fake gateway's subscription (and a payment, when given). */
  const hook = (
    name: string,
    providerSubscriptionId: string,
    over: {
      payment?: Parameters<FakeSubscriptionProvider['paymentEntity']>[0];
      eventId?: string;
      createdAt?: number;
    } = {},
  ) =>
    deliver(
      `subscription.${name}`,
      {
        subscription: { entity: provider.webhookEntity(providerSubscriptionId) },
        ...(over.payment ? { payment: { entity: provider.paymentEntity(over.payment) } } : {}),
      },
      over.eventId,
      over.createdAt,
    );

  /** The customer completes checkout: the gateway captures the first charge, then `authenticated`, `activated`, `charged` arrive. */
  async function payFirstCharge(sub: { providerSubscriptionId: string }) {
    const first = provider.simulateFirstCharge(sub.providerSubscriptionId);
    await hook('authenticated', sub.providerSubscriptionId);
    await hook('activated', sub.providerSubscriptionId, { payment: first.payment });
    await hook('charged', sub.providerSubscriptionId, { payment: first.payment });
    return first;
  }

  /** A signed-up premium user in one call: synced plans, checkout, first charge delivered. */
  async function subscribed(planCode = 'premium_monthly') {
    await syncPlans();
    const u = user();
    const started = await checkout(u, planCode);
    const first = await payFirstCharge(started);
    const record = repo.subscriptions.get(started.subscriptionId)!;
    return { u, started, first, record };
  }

  /** Runs the outbox drainer and every job it queues until nothing is left (bounded). */
  async function pump(rounds = 8): Promise<void> {
    for (let i = 0; i < rounds; i++) {
      const drained = await base.drainer.tick();
      const ran = await queue.runDue();
      if (drained.processed === 0 && ran === 0) return;
    }
  }

  const advance = async (ms: number) => {
    base.time.now = new Date(base.time.now.getTime() + ms);
    await pump();
  };

  const row = (id: string): SubscriptionRecord => repo.subscriptions.get(id)!;

  return {
    ...base,
    queue,
    gateway,
    provider,
    repo,
    sync,
    subscriptions,
    admin,
    receipts,
    entitlement,
    registry: subscriptionEvents,
    processor,
    user,
    syncPlans,
    checkout,
    deliver,
    hook,
    payFirstCharge,
    subscribed,
    pump,
    advance,
    row,
    /** The Phase 5 intake row of a delivered event (processed / failed / dead-lettered). */
    repo_bookings_event: (eventId: string) => base.repo.findWebhookEvent(eventId),
  };
}
export type SubscriptionsKit = ReturnType<typeof createSubscriptionsKit>;
