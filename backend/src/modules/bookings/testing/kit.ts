import { randomUUID } from 'node:crypto';
import type { Redis } from 'ioredis';
import { PII_FIELDS } from '../../../common/crypto/pii-crypto.js';
import { validateEnv } from '../../../config/env.js';
import type { Env } from '../../../config/env.schema.js';
import { PERMISSIONS } from '../../../db/schema/permissions.js';
import type { AuditMeta } from '../../admin/audit/audit-context.js';
import type { AuthUser } from '../../auth/auth.types.js';
import { InMemoryCatalogRepository } from '../../catalog/testing/in-memory.js';
import { InMemoryImageStorage } from '../../catalog/storage/image-storage.js';
import { createTestCrypto } from '../../users/testing/test-crypto.js';
import { createInMemoryIdentity } from '../../users/testing/in-memory.js';
import type { SellerSnapshot } from '../repositories/records.js';
import type { AddressRecord } from '../../users/repositories/records.js';
import { MetricsService } from '../../../metrics/metrics.service.js';
import { InlineQueue } from '../../../queue/inline-queue.js';
import type { JobQueue } from '../../../queue/job-queue.js';
import { BookingExpiryHandlers } from '../../../workers/booking-expiry.handlers.js';
import { OutboxDrainer } from '../../../workers/outbox-drainer.js';
import { OpsHandlers } from '../../../workers/ops.handlers.js';
import { WorkerRunner } from '../../../workers/worker-runner.js';
import type { DbService } from '../../../db/db.module.js';
import { AdminBookingsService } from '../admin-bookings.service.js';
import { BookingCancellationService } from '../booking-cancellation.service.js';
import { BookingQuoteService } from '../booking-quote.service.js';
import { BookingTransitions } from '../booking-transitions.service.js';
import { BookingViewService } from '../booking-view.service.js';
import { BookingsService } from '../bookings.service.js';
import { BookingMailer } from '../email/booking-mailer.js';
import { RecordingEmailSender, type EmailSender } from '../email/email-sender.js';
import { CreditNoteService } from '../credit-notes/credit-note.service.js';
import { InvoiceService } from '../invoices/invoice.service.js';
import { InMemoryInvoiceStorage, type InvoiceStorage } from '../invoices/invoice-storage.js';
import { ReconciliationService } from '../reconciliation/reconciliation.service.js';
import { AdminRefundsService } from '../refunds/admin-refunds.service.js';
import { RefundCompletion } from '../refunds/refund-completion.service.js';
import { RefundProcessor } from '../refunds/refund-processor.service.js';
import { FakePaymentProvider } from '../payments/fake-payment.provider.js';
import type { PaymentProvider } from '../payments/payment-provider.js';
import { AdminPaymentsService } from '../payments/admin-payments.service.js';
import { PaymentWebhookProcessor } from '../payments/payment-webhook.processor.js';
import { PaymentWebhookService } from '../payments/payment-webhook.service.js';
import { PaymentsService } from '../payments/payments.service.js';
import { RefundEventRegistry, type RefundEventHandler } from '../payments/refund-event-handler.js';
import { PricingAdminService } from '../pricing-admin.service.js';
import { SellerProfileService } from '../seller/seller-profile.service.js';
import { SlotAvailabilityService } from '../slots/slot-availability.service.js';
import { InMemoryBookingsRepository } from './in-memory.js';

export const SLUG = 'satyanarayan-katha';
/** 2026-12-01 05:30 IST (a Tuesday). */
export const START = new Date('2026-12-01T00:00:00Z');
/** 2026-12-03 10:00 IST, Thursday: inside every pandit's default window, no time-of-day premium, > 24 h away. */
export const SLOT_ISO = '2026-12-03T04:30:00.000Z';

export const ADMIN_USER: AuthUser = {
  id: '00000000-0000-4000-8000-0000000000a1',
  firebaseUid: 'admin-uid',
  roles: ['admin'],
  permissions: [...PERMISSIONS],
  phoneVerified: true,
  mustChangePassword: false,
};
export const META: AuditMeta = { requestId: 'req-1', ip: '203.0.113.9' };

export interface KitOptions {
  env?: Record<string, string>;
  redis?: Redis | null;
  provider?: PaymentProvider;
  queue?: JobQueue;
  /** Extra handlers next to the real `RefundCompletion`. */
  refundHandlers?: RefundEventHandler[];
  invoiceStorage?: InvoiceStorage;
  emailSender?: EmailSender;
  /**
   * The admin-managed seller profile the kit starts with. Default: a complete Karnataka seller (so invoices and credit
   * notes work out of the box). `false` = never configured (nothing may be issued).
   */
  seller?: SellerSnapshot | false;
}

export const TEST_SELLER: SellerSnapshot = {
  legalName: 'Tredeva Test Pvt Ltd',
  gstin: '29ABCDE1234F1Z5',
  address: '1 Test Street, Bengaluru',
  state: 'Karnataka',
};

/** Everything the booking services need, wired against in-memory repositories and a controllable clock. */
export function createBookingsKit(opts: KitOptions = {}) {
  const time = { now: new Date(START) };
  const clock = () => new Date(time.now);
  const env: Env = validateEnv({ APP_ENV: 'dev', NODE_ENV: 'test', ...opts.env });
  const repo = new InMemoryBookingsRepository();
  repo.clock = clock;
  const sellerSeed = opts.seller === undefined ? TEST_SELLER : opts.seller;
  if (sellerSeed) {
    repo.sellerRow = { ...sellerSeed, updatedBy: null, updatedAt: new Date(START) };
  }
  const catalog = new InMemoryCatalogRepository();
  const storage = new InMemoryImageStorage();
  const identity = createInMemoryIdentity();
  const crypto = createTestCrypto();
  const provider = opts.provider ?? new FakePaymentProvider();

  const puja = catalog.seedPuja(
    { slug: SLUG, nameEn: 'Satyanarayan Katha', nameHi: 'सत्यनारायण कथा' },
    {
      modes: [
        { mode: 'offline', durationMinutes: 120, basePricePaise: 100_000 },
        { mode: 'online', durationMinutes: 60, basePricePaise: 50_000 },
      ],
    },
  );

  const transitions = new BookingTransitions(repo, clock);
  const quotes = new BookingQuoteService(repo, catalog, env, clock);
  const slots = new SlotAvailabilityService(repo, opts.redis ?? null, clock);
  const view = new BookingViewService(repo, catalog, storage, identity.familyMembers, crypto);
  const cancellation = new BookingCancellationService(repo, transitions, clock);
  const bookings = new BookingsService(
    repo,
    quotes,
    slots,
    view,
    cancellation,
    identity.addresses,
    identity.familyMembers,
    crypto,
    clock,
  );
  const metrics = new MetricsService();
  const payments = new PaymentsService(
    repo,
    provider,
    quotes,
    transitions,
    slots,
    view,
    identity.users,
    crypto,
    clock,
    metrics,
  );
  const inline = opts.queue ? null : new InlineQueue();
  const queue: JobQueue = opts.queue ?? inline!;
  /** Waits for in-process jobs (webhook processing, retries with zero delay) to finish. */
  const settle = (): Promise<void> => inline?.idle() ?? Promise.resolve();
  const webhooks = new PaymentWebhookService(repo, provider, queue, metrics);
  const completion = new RefundCompletion(repo, transitions, metrics);
  const refundProcessor = new RefundProcessor(repo, provider, completion, clock);
  const webhookProcessor = new PaymentWebhookProcessor(
    repo,
    provider,
    payments,
    new RefundEventRegistry([completion, ...(opts.refundHandlers ?? [])]),
    metrics,
  );
  const expiry = new BookingExpiryHandlers(repo, transitions, provider, clock);
  const invoiceStorage = opts.invoiceStorage ?? new InMemoryInvoiceStorage();
  const recorder = new RecordingEmailSender();
  const emailSender = opts.emailSender ?? recorder;
  const sellers = new SellerProfileService(repo, env, clock);
  const invoices = new InvoiceService(
    repo,
    invoiceStorage,
    identity.users,
    identity.addresses,
    catalog,
    env,
    sellers,
    metrics,
    clock,
  );
  const creditNotes = new CreditNoteService(
    repo,
    invoiceStorage,
    identity.users,
    identity.addresses,
    catalog,
    env,
    sellers,
    metrics,
    clock,
  );
  const mailer = new BookingMailer(
    repo,
    identity.users,
    crypto,
    catalog,
    emailSender,
    invoiceStorage,
    metrics,
    clock,
  );
  const reconciliation = new ReconciliationService(repo, provider, payments, metrics, clock);
  const adminRefunds = new AdminRefundsService(repo, clock);
  const ops = new OpsHandlers(
    refundProcessor,
    invoices,
    creditNotes,
    mailer,
    reconciliation,
    expiry,
  );
  const drainer = new OutboxDrainer(repo, queue, metrics, env);
  const adminPayments = new AdminPaymentsService(repo, webhooks);
  // Registers the real job handlers (no DB: the interval drainer is never started in tests; call drainer.tick()).
  new WorkerRunner(
    env,
    queue,
    { db: null } as unknown as DbService,
    metrics,
    webhookProcessor,
    expiry,
    drainer,
    ops,
  ).register();
  const admin = new AdminBookingsService(repo, transitions, cancellation, view);
  const pricing = new PricingAdminService(repo);

  const user = (over: Partial<AuthUser> = {}): AuthUser => {
    const row = identity.users.seedUser(`uid-${randomUUID()}`, ['customer'], {
      phoneVerifiedAt: new Date(),
    });
    return {
      id: row.id,
      firebaseUid: row.firebaseUid,
      roles: ['customer'],
      permissions: [],
      phoneVerified: true,
      mustChangePassword: false,
      ...over,
    };
  };

  /** Gives a seeded customer an email address and a name (users start with neither). */
  const withEmail = (
    u: AuthUser,
    email = 'customer@example.com',
    name = 'Asha Verma',
  ): AuthUser => {
    const row = identity.store.users.find((x) => x.id === u.id)!;
    row.emailEnc = crypto.encrypt(PII_FIELDS.userEmail, email);
    row.displayName = name;
    return u;
  };

  const address = (
    userId: string,
    over: Partial<AddressRecord> = {},
    lines: { line1: string } = { line1: '12 MG Road' },
  ): AddressRecord => {
    const rec: AddressRecord = {
      id: randomUUID(),
      userId,
      label: 'Home',
      line1Enc: crypto.encrypt(PII_FIELDS.addressLine1, lines.line1),
      line2Enc: crypto.encrypt(PII_FIELDS.addressLine2, 'Flat 4'),
      landmarkEnc: null,
      city: 'Bengaluru',
      state: 'Karnataka',
      pincode: '560001',
      latitude: 12.9716,
      longitude: 77.5946,
      isDefault: true,
      createdAt: new Date(),
      ...over,
    };
    identity.store.addresses.push(rec);
    return rec;
  };

  const offlineBody = (addressId: string, over: Record<string, unknown> = {}) => ({
    pujaTypeId: puja.id,
    mode: 'offline' as const,
    scheduledFor: new Date(SLOT_ISO),
    addressId,
    tier: 'standard' as const,
    language: 'hi',
    ...over,
  });

  /** A customer with an address, one approved pandit nearby, and a booking created for the default slot. */
  async function booked(over: Record<string, unknown> = {}) {
    const u = user();
    const a = address(u.id);
    const pandit = repo.pandits.size
      ? [...repo.pandits.values()][0]!
      : repo.seedPandit({ specializations: [SLUG] });
    const detail = await bookings.create(u, offlineBody(a.id, over), {
      idempotencyKey: `k-${randomUUID()}`,
    });
    return { u, a, pandit, detail };
  }

  /** Pays the booking through the fake provider. */
  async function pay(u: AuthUser, bookingId: string) {
    await payments.createOrder(u, bookingId);
    return payments.fakeCapture(u, { bookingId });
  }

  return {
    time,
    clock,
    env,
    repo,
    catalog,
    storage,
    identity,
    crypto,
    provider,
    puja,
    transitions,
    quotes,
    slots,
    view,
    cancellation,
    bookings,
    payments,
    metrics,
    queue,
    settle,
    webhooks,
    webhookProcessor,
    expiry,
    drainer,
    adminPayments,
    admin,
    pricing,
    completion,
    refundProcessor,
    adminRefunds,
    invoices,
    creditNotes,
    sellers,
    invoiceStorage,
    mailer,
    emailSender,
    /** Every email the default sender "sent". */
    recorder,
    reconciliation,
    ops,
    user,
    withEmail,
    address,
    offlineBody,
    booked,
    pay,
  };
}
export type BookingsKit = ReturnType<typeof createBookingsKit>;
