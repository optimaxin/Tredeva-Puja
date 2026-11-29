import { randomUUID } from 'node:crypto';
import type { AuthUser } from '../../auth/auth.types.js';
import { type FakePaymentProvider } from '../../bookings/payments/fake-payment.provider.js';
import { PaymentWebhookProcessor } from '../../bookings/payments/payment-webhook.processor.js';
import { PROCESS_WEBHOOK_JOB } from '../../bookings/payments/payment-webhook.service.js';
import { RefundEventRegistry } from '../../bookings/payments/refund-event-handler.js';
import { TempleOrderEventRegistry } from '../../bookings/payments/temple-order-events.js';
import { type InMemoryInvoiceStorage } from '../../bookings/invoices/invoice-storage.js';
import { createBookingsKit, type KitOptions } from '../../bookings/testing/kit.js';
import { TestQueue } from '../../dispatch/testing/test-queue.js';
import { InMemoryFileStorage } from '../../pandits/storage/in-memory-file-storage.js';
import { FakeRouteProvider } from '../../temples/route/fake-route.provider.js';
import { SplitPaymentService } from '../../temples/split/split-payment.service.js';
import { TempleLinkedAccountService } from '../../temples/temple-linked-account.service.js';
import { TempleOnboardingService } from '../../temples/temple-onboarding.service.js';
import { TemplesAdminService } from '../../temples/temples-admin.service.js';
import { TemplesEventHandler } from '../../temples/temples-event.handler.js';
import { TemplesPublicService } from '../../temples/temples-public.service.js';
import { InMemoryTemplesRepository } from '../../temples/testing/in-memory.js';
import type { TempleRecord } from '../../temples/repositories/temples.repository.js';
import { ChadawaAdminService } from '../chadawa-admin.service.js';
import { ChadawaConfigService } from '../chadawa-config.service.js';
import { ChadawaEventHandler } from '../chadawa-event.handler.js';
import { ChadawaOfferingsAdminService } from '../chadawa-offerings-admin.service.js';
import { ChadawaPaymentStore } from '../chadawa-payment.store.js';
import { ChadawaReceiptService } from '../chadawa-receipt.service.js';
import { ChadawaReconciliationService } from '../chadawa-reconciliation.service.js';
import { ChadawaRefundService } from '../chadawa-refund.service.js';
import { ChadawaTransferService } from '../chadawa-transfer.service.js';
import { ChadawaHandlers } from '../chadawa.handlers.js';
import { ChadawaService } from '../chadawa.service.js';
import type { ChadawaConfigData } from '../config.js';
import type { OfferingRecord } from '../repositories/chadawa.repository.js';
import { InMemoryChadawaRepository } from './in-memory.js';

import { ADMIN_USER } from '../../bookings/testing/kit.js';

export { ADMIN_USER, META } from '../../bookings/testing/kit.js';

const ADMIN_ID = ADMIN_USER.id;

/** Business-confirmed numbers for tests (the seed in 0014 is a placeholder). */
export const TEST_CONFIG: ChadawaConfigData = {
  feeBps: 300,
  feeMinPaise: 1000,
  feeMaxPaise: 50_000,
  gstOnFeeBps: 1800,
  minOfferingPaise: 10_000,
  maxOfferingPaise: 10_000_000,
};

/** Everything chadawa needs, wired in memory on top of the bookings kit (one fake clock, one outbox, one queue). */
export function createChadawaKit(opts: KitOptions & { config?: ChadawaConfigData | false } = {}) {
  // A queue driven by the kit's fake clock (retries and backoff are deterministic): `pump()` runs what is due.
  const holder: { kit?: ReturnType<typeof createBookingsKit> } = {};
  const queue = new TestQueue(() => holder.kit!.time.now);
  const base = createBookingsKit({ ...opts, queue });
  holder.kit = base;
  const gateway = base.provider as FakePaymentProvider;
  gateway.clock = base.clock;
  const route = new FakeRouteProvider(gateway);

  const temples = new InMemoryTemplesRepository();
  temples.now = base.clock;
  const chadawaRepo = new InMemoryChadawaRepository(base.repo);
  chadawaRepo.now = base.clock;
  if (opts.config !== false) chadawaRepo.seedConfig(opts.config ?? TEST_CONFIG);

  const split = new SplitPaymentService(base.provider, route);
  const store = new ChadawaPaymentStore(chadawaRepo, base.clock);
  const config = new ChadawaConfigService(chadawaRepo, base.env);
  const chadawa = new ChadawaService(
    chadawaRepo,
    temples,
    config,
    split,
    store,
    base.identity.users,
    base.crypto,
    base.clock,
  );
  const receipts = new ChadawaReceiptService(
    chadawaRepo,
    base.invoiceStorage,
    base.identity.users,
    base.crypto,
    base.emailSender,
    base.metrics,
    base.clock,
  );
  const refunds = new ChadawaRefundService(chadawaRepo, route, base.provider, base.clock);
  const transfers = new ChadawaTransferService(chadawaRepo, split, store);
  const reconciliation = new ChadawaReconciliationService(
    chadawaRepo,
    base.provider,
    split,
    store,
    base.clock,
  );
  const adminList = new ChadawaAdminService(chadawaRepo);
  const offeringsAdmin = new ChadawaOfferingsAdminService(chadawaRepo, temples);

  const files = new InMemoryFileStorage();
  const templesAdmin = new TemplesAdminService(temples);
  const onboarding = new TempleOnboardingService(temples, base.crypto, files, base.clock);
  const linked = new TempleLinkedAccountService(temples, route, onboarding, base.clock);
  const templesPublic = new TemplesPublicService(temples);

  // The same registrations the modules make in production.
  const registry = new TempleOrderEventRegistry();
  new ChadawaEventHandler(
    registry,
    chadawaRepo,
    split,
    store,
    base.provider,
    base.clock,
  ).onModuleInit();
  new TemplesEventHandler(registry, linked).onModuleInit();
  const processor = new PaymentWebhookProcessor(
    base.repo,
    base.provider,
    base.payments,
    new RefundEventRegistry([base.completion]),
    base.metrics,
    registry,
  );
  // The bookings kit registered a processor WITHOUT the registry: the real one replaces it (same job name).
  base.queue.process(PROCESS_WEBHOOK_JOB, (d: { eventId: string }, ctx) =>
    processor.run(d.eventId, ctx),
  );
  new ChadawaHandlers(receipts, transfers, reconciliation).register({
    queue: base.queue,
    counted: <T>(_job: string, handler: T) => handler,
  });

  const user = (over: Partial<AuthUser> = {}) => base.withEmail(base.user(over));

  /** A temple that can take money, with one fixed (INR 501) and one custom (INR 100 to 1,00,000) offering. */
  async function bookableTemple(over: Partial<TempleRecord> = {}, accountId?: string) {
    const temple = temples.seedBookable(over, accountId);
    const fixed = (await chadawaRepo.createOffering(
      {
        templeId: temple.id,
        slug: 'prasad',
        name: 'Prasad seva',
        nameHi: 'प्रसाद सेवा',
        description: null,
        descriptionHi: null,
        amountPaise: 50_100,
        minPaise: 50_100,
        maxPaise: 50_100,
        isActive: true,
        sort: 1,
      },
      ADMIN_ID,
      () => ({
        action: 'seed',
        targetType: 'x',
        targetId: 'x',
        requestId: null,
        ip: null,
        before: null,
        after: null,
      }),
    ))!;
    const custom = (await chadawaRepo.createOffering(
      {
        templeId: temple.id,
        slug: 'daan',
        name: 'Daan',
        nameHi: 'दान',
        description: null,
        descriptionHi: null,
        amountPaise: null,
        minPaise: 10_000,
        maxPaise: 10_000_000,
        isActive: true,
        sort: 2,
      },
      ADMIN_ID,
      () => ({
        action: 'seed',
        targetType: 'x',
        targetId: 'x',
        requestId: null,
        ip: null,
        before: null,
        after: null,
      }),
    ))!;
    return { temple, fixed, custom };
  }

  /** The devotee takes the quote, pays the order and the gateway captures it. Returns every step. */
  async function pay(
    u: AuthUser,
    offering: OfferingRecord,
    over: { amountPaise?: number; sankalpNames?: string } = {},
  ) {
    const quote = await chadawa.quote(u, {
      templeId: offering.templeId,
      offeringId: offering.id,
      ...over,
    });
    const order = await chadawa.pay(u, quote.quoteId);
    const { payment, signature } = gateway.simulateCapture(order.orderId);
    return { quote, order, payment, signature };
  }

  /** `pay` + the browser callback. */
  async function paidAndVerified(u: AuthUser, offering: OfferingRecord, over = {}) {
    const p = await pay(u, offering, over);
    const view = await chadawa.verify(u, {
      quoteId: p.quote.quoteId,
      razorpayOrderId: p.order.orderId,
      razorpayPaymentId: p.payment.paymentId,
      razorpaySignature: p.signature,
    });
    return { ...p, view };
  }

  /** Delivers a signed Razorpay webhook through the real intake (HMAC, dedupe, queue). */
  async function deliver(
    event: string,
    payload: Record<string, unknown>,
    eventId = `evt_${randomUUID()}`,
  ) {
    const body = Buffer.from(JSON.stringify({ event, created_at: 1, payload }));
    const receipt = await base.webhooks.receive(body, {
      signature: gateway.signWebhook(body),
      eventId,
    });
    await queue.runDue();
    return { receipt, eventId };
  }

  const capturedHook = (p: {
    payment: { paymentId: string; orderId: string; amountPaise: number };
  }) =>
    deliver('payment.captured', {
      payment: {
        entity: {
          id: p.payment.paymentId,
          order_id: p.payment.orderId,
          status: 'captured',
          amount: p.payment.amountPaise,
          currency: 'INR',
          method: 'upi',
          created_at: Math.floor(base.time.now.getTime() / 1000),
        },
      },
    });

  const transferHook = (
    event: 'transfer.processed' | 'transfer.failed' | 'transfer.reversed',
    t: { id: string; source: string; recipient: string; amount: number; reference?: string },
    eventId?: string,
  ) =>
    deliver(
      event,
      {
        transfer: {
          entity: {
            id: t.id,
            source: t.source,
            recipient: t.recipient,
            amount: t.amount,
            currency: 'INR',
            status: event.slice('transfer.'.length),
            ...(t.reference ? { notes: { reference: t.reference } } : {}),
          },
        },
      },
      eventId,
    );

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

  return {
    ...base,
    queue,
    /** The kit's invoice storage is an in-memory one: receipts live in it too. */
    invoiceStorage: base.invoiceStorage as InMemoryInvoiceStorage,
    gateway,
    route,
    temples,
    chadawaRepo,
    split,
    store,
    config,
    chadawa,
    receipts,
    refunds,
    transfers,
    reconciliation,
    adminList,
    offeringsAdmin,
    files,
    templesAdmin,
    onboarding,
    linked,
    templesPublic,
    registry,
    processor,
    user,
    bookableTemple,
    pay,
    paidAndVerified,
    deliver,
    capturedHook,
    transferHook,
    pump,
    advance,
  };
}
export type ChadawaKit = ReturnType<typeof createChadawaKit>;
