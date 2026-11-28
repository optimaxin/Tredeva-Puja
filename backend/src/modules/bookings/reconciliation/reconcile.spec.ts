import type { ProviderPayment, ProviderRefund } from '../payments/payment-provider.js';
import type {
  BookingRecord,
  PaymentRecord,
  RefundRecord,
  WebhookEventRecord,
} from '../repositories/records.js';
import { newBooking } from '../testing/fixtures.js';
import { compare, type ReconInput } from './reconcile.js';

const NOW = new Date('2026-12-01T12:00:00Z');
const WINDOW = { from: new Date('2026-11-29T12:00:00Z'), to: NOW };
const ago = (minutes: number) => new Date(NOW.getTime() - minutes * 60_000);

const booking = (over: Partial<BookingRecord> = {}): BookingRecord => ({
  ...newBooking(),
  id: 'b1',
  status: 'confirmed',
  panditId: null,
  cancelledBy: null,
  cancelReason: null,
  confirmedAt: ago(100),
  completedAt: null,
  cancelledAt: null,
  createdAt: ago(200),
  updatedAt: ago(100),
  ...over,
});
const payment = (over: Partial<PaymentRecord> = {}): PaymentRecord => ({
  id: 'p1',
  bookingId: 'b1',
  provider: 'razorpay',
  providerOrderId: 'order_1',
  providerPaymentId: 'pay_1',
  amountPaise: 100_000,
  currency: 'INR',
  status: 'captured',
  method: 'upi',
  failureCode: null,
  failureReason: null,
  capturedAt: ago(100),
  raw: {},
  createdAt: ago(110),
  ...over,
});
const seen = (over: Partial<ProviderPayment> = {}): ProviderPayment => ({
  paymentId: 'pay_1',
  orderId: 'order_1',
  status: 'captured',
  amountPaise: 100_000,
  method: 'upi',
  capturedAt: ago(100),
  errorCode: null,
  errorDescription: null,
  ...over,
});
const refund = (over: Partial<RefundRecord> = {}): RefundRecord => ({
  id: 'r1',
  paymentId: 'p1',
  bookingId: 'b1',
  amountPaise: 100_000,
  reason: null,
  status: 'processed',
  providerRefundId: 'rfnd_1',
  policySnapshot: {},
  requestedBy: null,
  approvedBy: null,
  idempotencyKey: 'cancel:b1',
  createdAt: ago(60),
  updatedAt: ago(50),
  ...over,
});
const hook = (over: Partial<WebhookEventRecord> = {}): WebhookEventRecord => ({
  eventId: 'evt_1',
  provider: 'razorpay',
  eventType: 'payment.captured',
  payload: {},
  signatureOk: true,
  receivedAt: ago(30),
  processedAt: null,
  attempts: 2,
  lastError: 'boom',
  deadLetteredAt: null,
  ...over,
});

const input = (over: Partial<ReconInput> = {}): ReconInput => ({
  providerName: 'razorpay',
  window: WINDOW,
  now: NOW,
  providerPayments: [seen()],
  payments: [payment()],
  bookings: [booking()],
  refunds: [],
  staleWebhooks: [],
  ...over,
});
const kinds = (i: ReconInput) => compare(i).findings.map((f) => f.mismatch.kind);

describe('compare (pure)', () => {
  it('a clean state has no findings, and counts what it looked at', () => {
    const r = compare(input());
    expect(r.findings).toEqual([]);
    expect(r.checked).toBe(2);
  });

  it('a processed refund of an invoiced booking with no credit note is flagged only after 60 minutes', () => {
    const missing = (minutes: number) => [
      { refundId: 'r1', bookingId: 'b1', processedAt: ago(minutes) },
    ];
    expect(kinds(input({ missingCreditNotes: missing(59) }))).toEqual([]);
    expect(kinds(input({ missingCreditNotes: missing(60) }))).toEqual([]);
    const flagged = compare(input({ missingCreditNotes: missing(75) })).findings;
    expect(flagged).toHaveLength(1);
    expect(flagged[0]).toMatchObject({
      fix: null,
      mismatch: {
        kind: 'credit_note_missing',
        refundId: 'r1',
        bookingId: 'b1',
        detail: { processedMinutesAgo: 75 },
      },
    });
  });

  it('a clean state after a full refund is also clean', () => {
    const r = compare(
      input({
        payments: [payment({ status: 'refunded' })],
        bookings: [booking({ status: 'refunded' })],
        refunds: [
          {
            record: refund(),
            provider: {
              refundId: 'rfnd_1',
              paymentId: 'pay_1',
              amountPaise: 100_000,
              status: 'processed',
            },
          },
        ],
      }),
    );
    expect(r.findings).toEqual([]);
  });

  it('captured_at_provider_not_in_db: the gateway captured it, our row is still open -> fixable by the capture path', () => {
    const r = compare(
      input({
        payments: [payment({ status: 'created', providerPaymentId: null, capturedAt: null })],
        bookings: [booking({ status: 'payment_pending', confirmedAt: null })],
      }),
    );
    const f = r.findings.find((x) => x.mismatch.kind === 'captured_at_provider_not_in_db')!;
    expect(f.mismatch).toMatchObject({
      paymentId: 'p1',
      bookingId: 'b1',
      providerId: 'pay_1',
      detail: { dbStatus: 'created' },
    });
    expect(f.fix).toMatchObject({ kind: 'apply_provider_capture', paymentId: 'p1' });
  });

  it('captured_at_provider_not_in_db: no row for that order at all -> reported, not fixable', () => {
    const r = compare(
      input({
        payments: [],
        bookings: [],
        providerPayments: [seen({ orderId: 'order_unknown', paymentId: 'pay_x' })],
      }),
    );
    expect(r.findings).toHaveLength(1);
    expect(r.findings[0]).toMatchObject({
      mismatch: {
        kind: 'captured_at_provider_not_in_db',
        providerId: 'pay_x',
        detail: { row: 'none' },
      },
      fix: null,
    });
  });

  it('a payment the gateway has only authorized or failed is not drift', () => {
    expect(
      kinds(
        input({
          providerPayments: [seen({ status: 'authorized' })],
          payments: [payment({ status: 'authorized', capturedAt: null })],
          bookings: [booking({ status: 'payment_pending', confirmedAt: null })],
        }),
      ),
    ).toEqual([]);
  });

  it('db_captured_not_at_provider: we hold a capture the gateway does not list (or lists as failed)', () => {
    const absent = compare(input({ providerPayments: [] }));
    expect(absent.findings.map((f) => f.mismatch)).toMatchObject([
      {
        kind: 'db_captured_not_at_provider',
        paymentId: 'p1',
        detail: { providerStatus: 'absent' },
      },
    ]);
    expect(absent.findings[0]!.fix).toBeNull();
    expect(kinds(input({ providerPayments: [seen({ status: 'failed' })] }))).toEqual([
      'db_captured_not_at_provider',
    ]);
  });

  it('db_captured_not_at_provider ignores captures outside the window and other providers', () => {
    expect(
      kinds(
        input({
          providerPayments: [],
          payments: [payment({ capturedAt: new Date('2026-11-20T00:00:00Z') })],
        }),
      ),
    ).toEqual([]);
    expect(
      kinds(input({ providerPayments: [], payments: [payment({ provider: 'fake' })] })),
    ).toEqual([]);
  });

  it('amount_mismatch: same payment, different amounts (never fixed)', () => {
    const r = compare(input({ providerPayments: [seen({ amountPaise: 99_000 })] }));
    expect(r.findings).toHaveLength(1);
    expect(r.findings[0]).toMatchObject({
      mismatch: { kind: 'amount_mismatch', detail: { providerPaise: 99_000, dbPaise: 100_000 } },
      fix: null,
    });
  });

  it('booking_not_confirmed_but_paid: captured money on a payment_pending booking -> fixable', () => {
    const r = compare(
      input({ bookings: [booking({ status: 'payment_pending', confirmedAt: null })] }),
    );
    expect(r.findings).toHaveLength(1);
    expect(r.findings[0]).toMatchObject({
      mismatch: {
        kind: 'booking_not_confirmed_but_paid',
        bookingId: 'b1',
        detail: { bookingStatus: 'payment_pending' },
      },
      fix: { kind: 'apply_captured', paymentId: 'p1' },
    });
  });

  it('booking_not_confirmed_but_paid: a failed booking holding money with no refund -> fixable; with a refund -> fine', () => {
    const failed = booking({ status: 'failed', confirmedAt: null });
    expect(kinds(input({ bookings: [failed] }))).toEqual(['booking_not_confirmed_but_paid']);
    expect(
      kinds(
        input({
          bookings: [failed],
          refunds: [
            { record: refund({ status: 'requested', providerRefundId: null }), provider: null },
          ],
        }),
      ),
    ).toEqual([]);
  });

  it('a cancelled booking with no refund row is NOT drift (a 0 % policy)', () => {
    expect(kinds(input({ bookings: [booking({ status: 'cancelled' })] }))).toEqual([]);
  });

  it.each([
    ['processed', 'processing', true],
    ['processed', 'failed', true],
    ['failed', 'processed', true],
    ['failed', 'processing', true],
    ['pending', 'processed', true],
    ['pending', 'processing', false],
    ['processed', 'processed', false],
    ['failed', 'failed', false],
  ] as const)(
    'refund_state_mismatch: gateway says %s, we say %s -> drift %s',
    (providerStatus, ours, drift) => {
      const provider: ProviderRefund = {
        refundId: 'rfnd_1',
        paymentId: 'pay_1',
        amountPaise: 100_000,
        status: providerStatus,
      };
      const r = compare(
        input({
          // keep the payment status consistent with our refund so only the refund comparison can fire
          payments: [payment({ status: ours === 'processed' ? 'refunded' : 'captured' })],
          refunds: [{ record: refund({ status: ours }), provider }],
        }),
      );
      expect(r.findings.some((f) => f.mismatch.kind === 'refund_state_mismatch')).toBe(drift);
      if (drift)
        expect(r.findings.find((f) => f.mismatch.kind === 'refund_state_mismatch')!.fix).toBeNull();
    },
  );

  it('refund_state_mismatch: processing for over an hour with no gateway id; the payment status disagreeing with settled refunds', () => {
    expect(
      kinds(
        input({
          refunds: [
            {
              record: refund({ status: 'processing', providerRefundId: null, updatedAt: ago(90) }),
              provider: null,
            },
          ],
        }),
      ),
    ).toEqual(['refund_state_mismatch']);
    expect(
      kinds(
        input({
          refunds: [
            {
              record: refund({ status: 'processing', providerRefundId: null, updatedAt: ago(20) }),
              provider: null,
            },
          ],
        }),
      ),
    ).toEqual([]);
    const stale = compare(
      input({
        payments: [payment({ status: 'captured' })],
        refunds: [{ record: refund({ updatedAt: ago(30) }), provider: null }],
      }),
    );
    expect(stale.findings.map((f) => f.mismatch)).toMatchObject([
      {
        kind: 'refund_state_mismatch',
        detail: { paymentStatus: 'captured', expectedPaymentStatus: 'refunded' },
      },
    ]);
    // ...but a refund that settled a minute ago may not have propagated yet.
    expect(
      kinds(
        input({
          payments: [payment({ status: 'captured' })],
          refunds: [{ record: refund({ updatedAt: ago(1) }), provider: null }],
        }),
      ),
    ).toEqual([]);
    // partial
    expect(
      kinds(
        input({
          payments: [payment({ status: 'partially_refunded' })],
          refunds: [
            { record: refund({ amountPaise: 25_000, updatedAt: ago(30) }), provider: null },
          ],
        }),
      ),
    ).toEqual([]);
  });

  it('webhook_unprocessed_over_10m: every stale event is reported with its state', () => {
    const r = compare(
      input({ staleWebhooks: [hook(), hook({ eventId: 'evt_2', deadLetteredAt: ago(5) })] }),
    );
    expect(r.findings.map((f) => f.mismatch)).toMatchObject([
      {
        kind: 'webhook_unprocessed_over_10m',
        providerId: 'evt_1',
        detail: { eventType: 'payment.captured', attempts: 2, dead: false, lastError: 'boom' },
      },
      { kind: 'webhook_unprocessed_over_10m', providerId: 'evt_2', detail: { dead: true } },
    ]);
  });

  it('is pure: the same input gives the same findings', () => {
    const i = input({ providerPayments: [], staleWebhooks: [hook()] });
    expect(compare(i)).toEqual(compare(i));
  });
});
