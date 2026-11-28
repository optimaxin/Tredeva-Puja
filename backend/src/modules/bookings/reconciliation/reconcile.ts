import { CREDIT_NOTE_ALERT_MINUTES, REFUND_OPEN_ALERT_MINUTES } from '../constants.js';
import type { PaymentProviderName } from '../../../db/schema/bookings.js';
import type { ProviderPayment, ProviderRefund } from '../payments/payment-provider.js';
import type {
  BookingRecord,
  PaymentRecord,
  ReconMismatch,
  RefundMissingCreditNote,
  RefundRecord,
  WebhookEventRecord,
} from '../repositories/records.js';

/** What a run knows, already fetched: this function does no I/O. */
export interface ReconInput {
  providerName: PaymentProviderName;
  window: { from: Date; to: Date };
  now: Date;
  /** The gateway's payments created in the window. */
  providerPayments: ProviderPayment[];
  payments: PaymentRecord[];
  bookings: BookingRecord[];
  /** Our refunds with the gateway's view of each (null = no provider id or not fetched). */
  refunds: { record: RefundRecord; provider: ProviderRefund | null }[];
  staleWebhooks: WebhookEventRecord[];
  /** Bookings that were cancelled with a refund due (policy amount > 0 at cancel time), by booking id. */
  cancelRefundDue?: Record<string, number>;
  /** Processed refunds of an invoiced booking that still have no credit note (any age: this function applies the 60 min rule). */
  missingCreditNotes?: RefundMissingCreditNote[];
}

/** The one repair a run may do itself: replay the idempotent capture path. */
export type ReconFix =
  | { kind: 'apply_provider_capture'; paymentId: string; observed: ProviderPayment }
  | { kind: 'apply_captured'; paymentId: string };

export interface ReconFinding {
  mismatch: ReconMismatch;
  fix: ReconFix | null;
}

const HOLDS_MONEY = ['captured', 'partially_refunded', 'refunded'];
/** A refund that settled less than this long ago may legitimately not have propagated everywhere yet. */
const SETTLE_GRACE_MS = 10 * 60_000;
const NO_PROVIDER_ID_MS = 60 * 60_000;

const mismatch = (
  kind: ReconMismatch['kind'],
  ids: Partial<Omit<ReconMismatch, 'kind' | 'detail'>>,
  detail: ReconMismatch['detail'],
): ReconMismatch => ({
  kind,
  bookingId: ids.bookingId ?? null,
  paymentId: ids.paymentId ?? null,
  refundId: ids.refundId ?? null,
  providerId: ids.providerId ?? null,
  detail,
});

/** Provider says `captured` for a payment we have not captured, or an amount that differs. */
function checkProviderPayments(input: ReconInput, out: ReconFinding[]): void {
  const byPaymentId = new Map(input.payments.map((p) => [p.providerPaymentId, p]));
  const byOrderId = new Map(input.payments.map((p) => [p.providerOrderId, p]));
  for (const pp of input.providerPayments) {
    if (pp.status !== 'captured') continue;
    const db = byPaymentId.get(pp.paymentId) ?? byOrderId.get(pp.orderId);
    if (!db) {
      out.push({
        mismatch: mismatch(
          'captured_at_provider_not_in_db',
          { providerId: pp.paymentId },
          { orderId: pp.orderId, amountPaise: pp.amountPaise, row: 'none' },
        ),
        fix: null,
      });
      continue;
    }
    if (db.amountPaise !== pp.amountPaise) {
      out.push({
        mismatch: mismatch(
          'amount_mismatch',
          { paymentId: db.id, bookingId: db.bookingId, providerId: pp.paymentId },
          { providerPaise: pp.amountPaise, dbPaise: db.amountPaise, dbStatus: db.status },
        ),
        fix: null,
      });
    } else if (!HOLDS_MONEY.includes(db.status)) {
      out.push({
        mismatch: mismatch(
          'captured_at_provider_not_in_db',
          { paymentId: db.id, bookingId: db.bookingId, providerId: pp.paymentId },
          { dbStatus: db.status, amountPaise: pp.amountPaise },
        ),
        fix: { kind: 'apply_provider_capture', paymentId: db.id, observed: pp },
      });
    }
  }
}

/** We say captured, the gateway does not know of it (or says otherwise). */
function checkDbCaptures(input: ReconInput, out: ReconFinding[]): void {
  const seen = new Map(input.providerPayments.map((p) => [p.paymentId, p]));
  const { from, to } = input.window;
  for (const p of input.payments) {
    if (p.provider !== input.providerName || !HOLDS_MONEY.includes(p.status)) continue;
    if (!p.capturedAt || p.capturedAt < from || p.capturedAt >= to) continue;
    const pp = p.providerPaymentId ? seen.get(p.providerPaymentId) : undefined;
    if (pp?.status === 'captured') continue;
    out.push({
      mismatch: mismatch(
        'db_captured_not_at_provider',
        { paymentId: p.id, bookingId: p.bookingId, providerId: p.providerPaymentId },
        { dbStatus: p.status, providerStatus: pp?.status ?? 'absent' },
      ),
      fix: null,
    });
  }
}

/** Money is held but the booking never got confirmed (or failed with nothing queued to give it back). */
function checkBookings(input: ReconInput, out: ReconFinding[]): void {
  const bookings = new Map(input.bookings.map((b) => [b.id, b]));
  for (const p of input.payments) {
    if (!HOLDS_MONEY.includes(p.status)) continue;
    const b = bookings.get(p.bookingId);
    if (!b) continue;
    const hasRefund = input.refunds.some((r) => r.record.paymentId === p.id);
    // A refund of that payment (late capture, amount mismatch, duplicate) means the money is already on its way back.
    const neverConfirmedClosed =
      (b.status === 'failed' || b.status === 'cancelled') && !b.confirmedAt && !hasRefund;
    const stuck = (b.status === 'payment_pending' && !hasRefund) || neverConfirmedClosed;
    if (!stuck) {
      checkCancelledKeptMoney(input, p, b, hasRefund, out);
      continue;
    }
    out.push({
      mismatch: mismatch(
        'booking_not_confirmed_but_paid',
        { paymentId: p.id, bookingId: b.id },
        { bookingStatus: b.status, paymentStatus: p.status, amountPaise: p.amountPaise },
      ),
      fix: { kind: 'apply_captured', paymentId: p.id },
    });
  }
}

/** Cancelled after confirmation, the policy owed money back, yet no refund exists: the customer's money was kept. */
function checkCancelledKeptMoney(
  input: ReconInput,
  p: PaymentRecord,
  b: BookingRecord,
  hasRefund: boolean,
  out: ReconFinding[],
): void {
  const due = input.cancelRefundDue?.[b.id] ?? 0;
  if (b.status !== 'cancelled' || !b.confirmedAt || hasRefund || due <= 0) return;
  out.push({
    mismatch: mismatch(
      'cancelled_paid_no_refund',
      { paymentId: p.id, bookingId: b.id },
      {
        bookingStatus: b.status,
        paymentStatus: p.status,
        amountPaise: p.amountPaise,
        dueByPolicy: due,
      },
    ),
    fix: null,
  });
}

const REFUND_VIEW_OK: Record<ProviderRefund['status'], RefundRecord['status'][]> = {
  processed: ['processed'],
  failed: ['failed'],
  pending: ['approved', 'processing'],
};

function checkRefunds(input: ReconInput, out: ReconFinding[]): void {
  const now = input.now.getTime();
  for (const { record: r, provider } of input.refunds) {
    const base = { refundId: r.id, bookingId: r.bookingId, paymentId: r.paymentId };
    if (provider && !REFUND_VIEW_OK[provider.status].includes(r.status)) {
      out.push({
        mismatch: mismatch(
          'refund_state_mismatch',
          { ...base, providerId: r.providerRefundId },
          {
            dbStatus: r.status,
            providerStatus: provider.status,
          },
        ),
        fix: null,
      });
    } else if (
      !provider &&
      (r.status === 'requested' || r.status === 'approved') &&
      now - r.updatedAt.getTime() > REFUND_OPEN_ALERT_MINUTES * 60_000
    ) {
      // Its queue job was lost and the sweep did not get it going: someone has to look.
      out.push({
        mismatch: mismatch('refund_state_mismatch', base, {
          dbStatus: r.status,
          providerStatus: 'not_started',
        }),
        fix: null,
      });
    } else if (!provider && r.status === 'processing' && !r.providerRefundId) {
      if (now - r.updatedAt.getTime() > NO_PROVIDER_ID_MS) {
        out.push({
          mismatch: mismatch('refund_state_mismatch', base, {
            dbStatus: r.status,
            providerStatus: 'no_provider_refund_id',
          }),
          fix: null,
        });
      }
    }
  }
  // The payment's own status must agree with the refunds that settled on it.
  for (const p of input.payments) {
    if (!HOLDS_MONEY.includes(p.status)) continue;
    const settled = input.refunds.filter(
      (r) => r.record.paymentId === p.id && r.record.status === 'processed',
    );
    const done = settled.reduce((sum, r) => sum + r.record.amountPaise, 0);
    const recent = settled.some((r) => now - r.record.updatedAt.getTime() < SETTLE_GRACE_MS);
    const want =
      done === 0 ? 'captured' : done >= p.amountPaise ? 'refunded' : 'partially_refunded';
    if (p.status !== want && !recent) {
      out.push({
        mismatch: mismatch(
          'refund_state_mismatch',
          { paymentId: p.id, bookingId: p.bookingId },
          {
            paymentStatus: p.status,
            expectedPaymentStatus: want,
            processedRefundsPaise: done,
          },
        ),
        fix: null,
      });
    }
  }
}

/** A GST credit note is owed for every processed refund of an invoiced booking; still missing after an hour = the sweep failed. */
function checkCreditNotes(input: ReconInput, out: ReconFinding[]): void {
  const now = input.now.getTime();
  for (const m of input.missingCreditNotes ?? []) {
    const ageMinutes = Math.floor((now - m.processedAt.getTime()) / 60_000);
    if (ageMinutes <= CREDIT_NOTE_ALERT_MINUTES) continue;
    out.push({
      mismatch: mismatch(
        'credit_note_missing',
        { refundId: m.refundId, bookingId: m.bookingId },
        { processedMinutesAgo: ageMinutes },
      ),
      fix: null,
    });
  }
}

function checkWebhooks(input: ReconInput, out: ReconFinding[]): void {
  for (const e of input.staleWebhooks) {
    out.push({
      mismatch: mismatch(
        'webhook_unprocessed_over_10m',
        { providerId: e.eventId },
        {
          eventType: e.eventType,
          attempts: e.attempts,
          dead: e.deadLetteredAt !== null,
          lastError: e.lastError?.slice(0, 120) ?? null,
        },
      ),
      fix: null,
    });
  }
}

/**
 * Compares the gateway's view with ours (docs/PHASE5_CONTRACT.md, "Reconciliation"). Pure: same input, same findings.
 * `checked` counts the gateway payments, our captured payments and our refunds that were looked at.
 */
export function compare(input: ReconInput): { checked: number; findings: ReconFinding[] } {
  const findings: ReconFinding[] = [];
  checkProviderPayments(input, findings);
  checkDbCaptures(input, findings);
  checkBookings(input, findings);
  checkRefunds(input, findings);
  checkCreditNotes(input, findings);
  checkWebhooks(input, findings);
  const checked =
    input.providerPayments.length +
    input.payments.filter((p) => HOLDS_MONEY.includes(p.status)).length +
    input.refunds.length;
  return { checked, findings };
}
