import { Injectable } from '@nestjs/common';
import {
  and,
  gt,
  asc,
  desc,
  eq,
  getTableColumns,
  gte,
  inArray,
  isNotNull,
  isNull,
  like,
  lt,
  lte,
  ne,
  notInArray,
  or,
  sql,
  type AnyColumn,
  type SQL,
} from 'drizzle-orm';
import { PgDatabase } from 'drizzle-orm/pg-core';
import type { PostgresJsQueryResultHKT } from 'drizzle-orm/postgres-js';
import { DbService } from '../../../db/db.module.js';
import { adminAuditLog } from '../../../db/schema/admin-audit-log.js';
import { sellerProfile } from '../../../db/schema/seller.js';
import {
  bookingEvents,
  bookings,
  cityBands,
  creditNoteCounters,
  creditNotes,
  festivalSurges,
  shubhMuhurats,
  invoiceCounters,
  invoices,
  outbox,
  paymentWebhookEvents,
  payments,
  pricingConfig,
  reconciliationRuns,
  refundPolicy,
  refunds,
  type BookingRow,
  type BookingStatus,
} from '../../../db/schema/bookings.js';
import {
  panditProfiles,
  panditBlockedDates,
  panditWeeklyAvailability,
} from '../../../db/schema/pandits.js';
import type * as schema from '../../../db/schema/index.js';
import { redactPii } from '../../admin/pii-mask.js';
import { escapeLike } from '../../catalog/text.js';
import {
  isForeignKeyViolation,
  pgErrorCode,
  uniqueViolationConstraint,
} from '../../catalog/drizzle/pg-errors.js';
import { quoteTimerAt } from '../constants.js';
import {
  normaliseCity,
  pricingConfigDataSchema,
  refundPolicyDataSchema,
  type CityBandInput,
  type FestivalSurgeInput,
  type ShubhMuhuratInput,
  type PricingConfigData,
  type RefundPolicyData,
} from '../pricing/config.js';
import type { PricingConfigSnapshot, Quote } from '../pricing/price-quote.js';
import {
  BookingNotFoundError,
  CreditNoteCapError,
  CreditNoteRefundError,
  PanditOverlapError,
  RefundCapError,
  type AuditBuilder,
  type BookingsRepository,
  type BookingTx,
  type CreateBookingInput,
  type CreateBookingResult,
  type CrudResult,
  type HoldingQuery,
  type NewPayment,
  type OutboxHandler,
  type PaymentAuthorizedInput,
  type PaymentCaptureInput,
  type PaymentFailureInput,
  type ProviderRefundOutcome,
  type PricingSaveInput,
  type ReconRunFinish,
  type RefundCreateExtras,
  type RefundDecision,
  type SlotCandidateQuery,
  type SlotReads,
} from '../repositories/bookings.repository.js';
import type {
  AdminBookingListQuery,
  BookingEventRecord,
  BookingListQuery,
  BookingListRow,
  BookingPatch,
  BookingRecord,
  CityBandRecord,
  CreditNoteDraft,
  CreditNoteIssueContext,
  CreditNoteRecord,
  FestivalSurgeRecord,
  ShubhMuhuratRecord,
  HoldingBooking,
  InvoiceDraft,
  InvoiceRecord,
  NewBookingEvent,
  NewRefund,
  OutboxDraft,
  NewWebhookEvent,
  OutboxRecord,
  OutboxStats,
  PanditForAssign,
  PaymentRecord,
  PaymentSummary,
  PricingConfigRecord,
  ReconMismatch,
  ReconRunRecord,
  ReconSnapshot,
  RefundListQuery,
  RefundListRow,
  RefundMissingCreditNote,
  RefundPatch,
  RefundPolicyRecord,
  RefundRecord,
  SellerProfileInput,
  SellerProfileRecord,
  SlotCandidate,
  TxAudit,
  WebhookEventRecord,
  WebhookListQuery,
  WebhookListRow,
} from '../repositories/records.js';

/** The Drizzle client or a transaction of it: both expose the same query builders. */
type Q = PgDatabase<PostgresJsQueryResultHKT, typeof schema>;
type Tx = Parameters<Parameters<DbService['client']['transaction']>[0]>[0];

const { location: _location, ...bookingColumns } = getTableColumns(bookings);
void _location;
const HOLDING: BookingStatus[] = [
  'payment_pending',
  'confirmed',
  'pandit_assigned',
  'pandit_en_route',
  'pandit_arrived',
  'in_progress',
];
const CAPTURED = ['captured', 'partially_refunded', 'refunded'] as const;
const CURSOR_TS = (col: SQL | AnyColumn) =>
  sql<string>`to_char((${col}) at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;

const toBooking = (r: Omit<BookingRow, 'location'>): BookingRecord => ({
  ...r,
  quote: r.quote as unknown as Quote,
});
const strip = <T extends object>(obj: T): Partial<T> =>
  Object.fromEntries(Object.entries(obj).filter(([, v]) => v !== undefined)) as Partial<T>;
const hhmm = (t: string): string => t.slice(0, 5);

const toPayment = (r: typeof payments.$inferSelect): PaymentRecord => ({
  id: r.id,
  bookingId: r.bookingId,
  provider: r.provider,
  providerOrderId: r.providerOrderId,
  providerPaymentId: r.providerPaymentId,
  amountPaise: r.amountPaise,
  currency: 'INR',
  status: r.status,
  method: r.method,
  failureCode: r.failureCode,
  failureReason: r.failureReason,
  capturedAt: r.capturedAt,
  raw: r.raw,
  createdAt: r.createdAt,
});

const errorText = (err: unknown): string =>
  (err instanceof Error ? err.message : String(err)).slice(0, 500);

const toOutbox = (r: typeof outbox.$inferSelect): OutboxRecord => ({
  id: r.id,
  topic: r.topic,
  payload: r.payload,
  dedupeKey: r.dedupeKey ?? undefined,
  availableAt: r.availableAt,
  createdAt: r.createdAt,
  processedAt: r.processedAt,
  attempts: r.attempts,
  lastError: r.lastError,
});

const toRefund = (r: typeof refunds.$inferSelect): RefundRecord => ({
  id: r.id,
  paymentId: r.paymentId,
  bookingId: r.bookingId,
  amountPaise: r.amountPaise,
  reason: r.reason,
  status: r.status,
  providerRefundId: r.providerRefundId,
  policySnapshot: r.policySnapshot,
  requestedBy: r.requestedBy,
  approvedBy: r.approvedBy,
  idempotencyKey: r.idempotencyKey,
  createdAt: r.createdAt,
  updatedAt: r.updatedAt,
});

const toInvoice = (r: typeof invoices.$inferSelect): InvoiceRecord => ({
  id: r.id,
  bookingId: r.bookingId,
  number: r.number,
  storageKey: r.storageKey,
  taxablePaise: r.taxablePaise,
  gstPaise: r.gstPaise,
  cgstPaise: r.cgstPaise,
  sgstPaise: r.sgstPaise,
  igstPaise: r.igstPaise,
  issuedAt: r.issuedAt,
  emailedAt: r.emailedAt,
  sellerSnapshot: r.sellerSnapshot,
});

const toCreditNote = (r: typeof creditNotes.$inferSelect, bookingId: string): CreditNoteRecord => ({
  id: r.id,
  invoiceId: r.invoiceId,
  bookingId,
  refundId: r.refundId,
  number: r.number,
  amountPaise: r.amountPaise,
  taxablePaise: r.taxablePaise,
  gstPaise: r.gstPaise,
  cgstPaise: r.cgstPaise,
  sgstPaise: r.sgstPaise,
  igstPaise: r.igstPaise,
  supply: r.supply,
  storageKey: r.storageKey,
  sellerSnapshot: r.sellerSnapshot,
  issuedAt: r.issuedAt,
  emailedAt: r.emailedAt,
});

const toSeller = (r: typeof sellerProfile.$inferSelect): SellerProfileRecord => ({
  legalName: r.legalName,
  gstin: r.gstin,
  address: r.address,
  state: r.state,
  updatedBy: r.updatedBy,
  updatedAt: r.updatedAt,
});

/** A check violation raised by one of our triggers, identified by its constraint name (or its message as a fallback). */
function triggerViolation(err: unknown, constraint: string, message: string): boolean {
  for (let e: unknown = err, depth = 0; e && typeof e === 'object' && depth < 4; depth++) {
    const rec = e as {
      code?: unknown;
      constraint_name?: unknown;
      message?: unknown;
      cause?: unknown;
    };
    if (
      rec.code === '23514' &&
      (rec.constraint_name === constraint ||
        (typeof rec.message === 'string' && rec.message.includes(message)))
    ) {
      return true;
    }
    e = rec.cause;
  }
  return false;
}

const toReconRun = (r: typeof reconciliationRuns.$inferSelect): ReconRunRecord => ({
  ...r,
  mismatches: r.mismatches as ReconMismatch[],
});

/** The SQL cap trigger (`refunds_enforce_cap`) raises a check violation named `refunds_cap_check`. */
function isRefundCapViolation(err: unknown): boolean {
  for (let e: unknown = err, depth = 0; e && typeof e === 'object' && depth < 4; depth++) {
    const rec = e as {
      code?: unknown;
      constraint_name?: unknown;
      message?: unknown;
      cause?: unknown;
    };
    if (
      rec.code === '23514' &&
      (rec.constraint_name === 'refunds_cap_check' ||
        (typeof rec.message === 'string' && rec.message.includes('refunds exceed captured')))
    ) {
      return true;
    }
    e = rec.cause;
  }
  return false;
}

/** The outbox row that makes a worker execute a refund (dedupe: one per refund cause). */
const refundProcessDraft = (r: {
  id: string;
  bookingId: string;
  idempotencyKey: string;
}): OutboxDraft => ({
  topic: 'refund.process',
  payload: { refundId: r.id, bookingId: r.bookingId },
  dedupeKey: `refund:${r.idempotencyKey}`,
});

const toWebhook = (r: typeof paymentWebhookEvents.$inferSelect): WebhookEventRecord => ({ ...r });

const toPricing = (r: typeof pricingConfig.$inferSelect): PricingConfigRecord => {
  const parsed = pricingConfigDataSchema.safeParse(r.data);
  if (!parsed.success) {
    throw new Error(`pricing_config v${r.version} holds invalid data: ${parsed.error.message}`);
  }
  return {
    version: r.version,
    isActive: r.isActive,
    isPlaceholder: r.isPlaceholder,
    data: parsed.data,
    createdBy: r.createdBy,
    createdAt: r.createdAt,
    note: r.note,
  };
};

const toPolicy = (r: typeof refundPolicy.$inferSelect): RefundPolicyRecord => {
  const parsed = refundPolicyDataSchema.safeParse(r.data);
  if (!parsed.success) {
    throw new Error(`refund_policy v${r.version} holds invalid data: ${parsed.error.message}`);
  }
  return {
    version: r.version,
    isActive: r.isActive,
    isPlaceholder: r.isPlaceholder,
    data: parsed.data,
    createdBy: r.createdBy,
    createdAt: r.createdAt,
    note: r.note,
  };
};

const toBand = (r: typeof cityBands.$inferSelect): CityBandRecord => ({
  id: r.id,
  matchType: r.matchType,
  matchValue: r.matchValue,
  band: r.band,
  multiplierBps: r.multiplierBps,
  active: r.active,
});

const toSurge = (r: typeof festivalSurges.$inferSelect): FestivalSurgeRecord => ({
  id: r.id,
  name: r.name,
  startsOn: r.startsOn,
  endsOn: r.endsOn,
  multiplierBps: r.multiplierBps,
  pujaTypeId: r.pujaTypeId,
  categoryId: r.categoryId,
  active: r.active,
});

const toMuhurat = (r: typeof shubhMuhurats.$inferSelect): ShubhMuhuratRecord => ({
  id: r.id,
  pujaTypeId: r.pujaTypeId,
  nameEn: r.nameEn,
  nameHi: r.nameHi,
  startsAt: r.startsAt.toISOString(),
  endsAt: r.endsAt.toISOString(),
  premiumBps: r.premiumBps,
  active: r.active,
});

const toEvent = (r: typeof bookingEvents.$inferSelect): BookingEventRecord => ({ ...r });

const lockKeyOf = (key: string) => sql`select pg_advisory_xact_lock(hashtext(${key}))`;

@Injectable()
export class DrizzleBookingsRepository implements BookingsRepository {
  constructor(private readonly dbService: DbService) {}

  private get db() {
    return this.dbService.client;
  }

  private async insertAudit(tx: Tx, actorId: string, a: TxAudit): Promise<void> {
    await tx.insert(adminAuditLog).values({
      actorUserId: actorId,
      action: a.action,
      targetType: a.targetType,
      targetId: a.targetId,
      before: redactPii(a.before),
      after: redactPii(a.after),
      requestId: a.requestId,
      ip: a.ip,
    });
  }

  private async enqueueIn(q: Q, drafts: OutboxDraft[]): Promise<void> {
    if (drafts.length === 0) return;
    await q
      .insert(outbox)
      .values(
        drafts.map((d) => ({
          topic: d.topic,
          payload: d.payload,
          dedupeKey: d.dedupeKey ?? null,
          ...(d.availableAt ? { availableAt: d.availableAt } : {}),
        })),
      )
      .onConflictDoNothing();
  }

  // ===================================================================== bookings

  async createBooking(
    input: CreateBookingInput,
    guard: (reads: SlotReads) => Promise<boolean>,
  ): Promise<CreateBookingResult> {
    const b = input.booking;
    try {
      return await this.db.transaction(async (tx) => {
        // Serialises concurrent creates for the same slot day; the guard then sees every committed booking.
        await tx.execute(lockKeyOf(`booking-slots:${input.lockKey}`));
        // The guard reads on THIS transaction's connection: a pool query while the lock is held would wait behind
        // the lock holders that already took every pool connection (DB_POOL_MAX concurrent creates = deadlock).
        if (!(await guard(this.slotReadsOn(tx)))) {
          return { ok: false as const, reason: 'slot_unavailable' as const };
        }
        const [row] = await tx
          .insert(bookings)
          .values({
            ...b,
            quote: b.quote as unknown as Record<string, unknown>,
            status: 'payment_pending',
            location:
              b.latitude !== null && b.longitude !== null
                ? { latitude: b.latitude, longitude: b.longitude }
                : null,
          })
          .returning(bookingColumns);
        if (!row) throw new Error('booking insert returned no row');
        const base = {
          bookingId: row.id,
          actorUserId: input.actor.userId,
          actorRole: input.actor.role,
          requestId: input.requestId,
        };
        await tx.insert(bookingEvents).values([
          {
            ...base,
            fromStatus: null,
            toStatus: 'created' as const,
            event: 'create',
            idempotencyKey: input.idempotencyKey ? `create:${input.idempotencyKey}` : null,
          },
          {
            ...base,
            fromStatus: 'created' as const,
            toStatus: 'payment_pending' as const,
            event: 'request_payment',
            idempotencyKey: input.idempotencyKey ? `pay-request:${input.idempotencyKey}` : null,
          },
        ]);
        if (b.quoteExpiresAt) {
          await this.enqueueIn(tx, [
            {
              topic: 'booking.expire-quote',
              payload: { bookingId: row.id },
              dedupeKey: `expire-quote:${row.id}`,
              availableAt: quoteTimerAt(b.quoteExpiresAt),
            },
          ]);
        }
        return { ok: true as const, booking: toBooking(row) };
      });
    } catch (err) {
      if (uniqueViolationConstraint(err) === 'bookings_code_key') {
        return { ok: false, reason: 'code_taken' };
      }
      throw err;
    }
  }

  async findById(id: string) {
    const [row] = await this.db.select(bookingColumns).from(bookings).where(eq(bookings.id, id));
    return row ? toBooking(row) : null;
  }

  async findOwned(customerId: string, id: string) {
    const [row] = await this.db
      .select(bookingColumns)
      .from(bookings)
      .where(and(eq(bookings.id, id), eq(bookings.customerId, customerId)));
    return row ? toBooking(row) : null;
  }

  private async listWhere(where: SQL | undefined, q: BookingListQuery): Promise<BookingListRow[]> {
    const cursor = q.after
      ? sql`(${bookings.createdAt}, ${bookings.id}) < (${q.after.ts}::timestamptz, ${q.after.id}::uuid)`
      : undefined;
    const rows = await this.db
      .select({ ...bookingColumns, cursorTs: CURSOR_TS(bookings.createdAt) })
      .from(bookings)
      .where(and(where, q.status ? eq(bookings.status, q.status) : undefined, cursor))
      .orderBy(desc(bookings.createdAt), desc(bookings.id))
      .limit(q.limit);
    return rows.map(({ cursorTs, ...record }) => ({ record: toBooking(record), cursorTs }));
  }

  listForCustomer(customerId: string, q: BookingListQuery) {
    return this.listWhere(eq(bookings.customerId, customerId), q);
  }

  adminList(q: AdminBookingListQuery) {
    const prefix = q.q?.trim().toUpperCase();
    return this.listWhere(
      and(
        prefix ? like(bookings.code, `${escapeLike(prefix)}%`) : undefined,
        q.from ? gte(bookings.scheduledFor, q.from) : undefined,
        q.to ? lt(bookings.scheduledFor, q.to) : undefined,
      ),
      q,
    );
  }

  async listEvents(bookingId: string) {
    const rows = await this.db
      .select()
      .from(bookingEvents)
      .where(eq(bookingEvents.bookingId, bookingId))
      .orderBy(asc(bookingEvents.id));
    return rows.map(toEvent);
  }

  async withBookingLock<T>(bookingId: string, fn: (tx: BookingTx) => Promise<T>): Promise<T> {
    return this.db.transaction(async (tx) => {
      const [locked] = await tx
        .select(bookingColumns)
        .from(bookings)
        .where(eq(bookings.id, bookingId))
        .for('update');
      if (!locked) throw new BookingNotFoundError();
      const bookingTx: BookingTx = {
        booking: toBooking(locked),
        findEventByKey: async (key) => {
          const [e] = await tx
            .select()
            .from(bookingEvents)
            .where(
              and(eq(bookingEvents.bookingId, bookingId), eq(bookingEvents.idempotencyKey, key)),
            );
          return e ? toEvent(e) : null;
        },
        update: async (patch: BookingPatch) => {
          try {
            const [row] = await tx
              .update(bookings)
              .set(strip(patch))
              .where(eq(bookings.id, bookingId))
              .returning(bookingColumns);
            if (!row) throw new BookingNotFoundError();
            return toBooking(row);
          } catch (err) {
            // 23P01 = exclusion_violation: bookings_no_pandit_overlap.
            if (pgErrorCode(err) === '23P01') throw new PanditOverlapError();
            throw err;
          }
        },
        insertEvent: async (e: NewBookingEvent) => {
          const [row] = await tx
            .insert(bookingEvents)
            .values({ ...e, bookingId })
            .returning();
          if (!row) throw new Error('event insert returned no row');
          return toEvent(row);
        },
        enqueue: (drafts) => this.enqueueIn(tx, drafts),
        audit: (actorId, a) => this.insertAudit(tx, actorId, a),
        insertRefund: (input) => this.insertRefundIn(tx, input),
        paymentSummary: () => this.paymentSummaryIn(tx, bookingId),
      };
      return fn(bookingTx);
    });
  }

  async repriceBooking(
    bookingId: string,
    quote: Quote,
    configVersion: number,
    quoteExpiresAt: Date,
  ): Promise<BookingRecord | null> {
    return this.db.transaction(async (tx) => {
      const [locked] = await tx
        .select({ status: bookings.status })
        .from(bookings)
        .where(eq(bookings.id, bookingId))
        .for('update');
      if (!locked || locked.status !== 'payment_pending') return null;
      const [row] = await tx
        .update(bookings)
        .set({
          quote: quote as unknown as Record<string, unknown>,
          totalPaise: quote.totalPaise,
          configVersion,
          quoteExpiresAt,
        })
        .where(eq(bookings.id, bookingId))
        .returning(bookingColumns);
      // An open order for the old amount can no longer be paid.
      await tx
        .update(payments)
        .set({ status: 'failed', failureCode: 'QUOTE_EXPIRED' })
        .where(
          and(
            eq(payments.bookingId, bookingId),
            inArray(payments.status, ['created', 'authorized']),
            ne(payments.amountPaise, quote.totalPaise),
          ),
        );
      return row ? toBooking(row) : null;
    });
  }

  // ===================================================================== payments / refunds

  async findOpenPayment(bookingId: string) {
    const [row] = await this.db
      .select()
      .from(payments)
      .where(
        and(eq(payments.bookingId, bookingId), inArray(payments.status, ['created', 'authorized'])),
      );
    return row ? toPayment(row) : null;
  }

  async createPayment(input: NewPayment) {
    try {
      const [row] = await this.db
        .insert(payments)
        .values({
          bookingId: input.bookingId,
          provider: input.provider,
          providerOrderId: input.providerOrderId,
          amountPaise: input.amountPaise,
        })
        .returning();
      if (!row) throw new Error('payment insert returned no row');
      return { payment: toPayment(row), created: true };
    } catch (err) {
      if (uniqueViolationConstraint(err) === 'payments_one_open_per_booking_key') {
        const existing = await this.findOpenPayment(input.bookingId);
        if (existing) return { payment: existing, created: false };
      }
      throw err;
    }
  }

  async findPayment(id: string) {
    const [row] = await this.db.select().from(payments).where(eq(payments.id, id));
    return row ? toPayment(row) : null;
  }

  async findPaymentByOrderId(orderId: string) {
    const [row] = await this.db
      .select()
      .from(payments)
      .where(eq(payments.providerOrderId, orderId));
    return row ? toPayment(row) : null;
  }

  async listPayments(bookingId: string) {
    const rows = await this.db
      .select()
      .from(payments)
      .where(eq(payments.bookingId, bookingId))
      .orderBy(asc(payments.createdAt), asc(payments.id));
    return rows.map(toPayment);
  }

  async markPaymentCaptured(paymentId: string, input: PaymentCaptureInput) {
    const [updated] = await this.db
      .update(payments)
      .set({
        status: 'captured',
        providerPaymentId: input.providerPaymentId,
        method: input.method,
        capturedAt: input.capturedAt,
        raw: input.raw,
      })
      .where(
        and(
          eq(payments.id, paymentId),
          inArray(payments.status, ['created', 'authorized', 'failed']),
        ),
      )
      .returning();
    if (updated) return { payment: toPayment(updated), changed: true };
    const current = await this.findPayment(paymentId);
    return current && (CAPTURED as readonly string[]).includes(current.status)
      ? { payment: current, changed: false }
      : null;
  }

  async findPaymentByProviderPaymentId(providerPaymentId: string) {
    const [row] = await this.db
      .select()
      .from(payments)
      .where(eq(payments.providerPaymentId, providerPaymentId));
    return row ? toPayment(row) : null;
  }

  async markPaymentAuthorized(paymentId: string, input: PaymentAuthorizedInput) {
    const [row] = await this.db
      .update(payments)
      .set({
        status: 'authorized',
        providerPaymentId: input.providerPaymentId,
        method: input.method,
      })
      .where(and(eq(payments.id, paymentId), eq(payments.status, 'created')))
      .returning();
    if (row) return { payment: toPayment(row), changed: true };
    const current = await this.findPayment(paymentId);
    return current ? { payment: current, changed: false } : null;
  }

  async markPaymentFailed(paymentId: string, input: PaymentFailureInput) {
    const [row] = await this.db
      .update(payments)
      .set({
        status: 'failed',
        // A retry inside the same order can fail more than once: keep the latest attempt.
        providerPaymentId: input.providerPaymentId ?? undefined,
        method: input.method,
        failureCode: input.code,
        failureReason: input.reason,
      })
      .where(
        and(
          eq(payments.id, paymentId),
          inArray(payments.status, ['created', 'authorized', 'failed']),
        ),
      )
      .returning();
    return row ? { payment: toPayment(row), changed: true } : null;
  }

  paymentSummary(bookingId: string): Promise<PaymentSummary> {
    return this.paymentSummaryIn(this.db, bookingId);
  }

  private async paymentSummaryIn(q: Q, bookingId: string): Promise<PaymentSummary> {
    // The payment that still holds money: a fully refunded duplicate must not hide the one still captured.
    const [held] = await q
      .select({ id: payments.id, amount: payments.amountPaise })
      .from(payments)
      .where(and(eq(payments.bookingId, bookingId), inArray(payments.status, [...CAPTURED])))
      .orderBy(sql`(${payments.status} = 'refunded')`, asc(payments.capturedAt), asc(payments.id))
      .limit(1);
    if (!held) return { paymentId: null, capturedPaise: 0, refundedPaise: 0 };
    const [refunded] = await q
      .select({ total: sql<number>`coalesce(sum(${refunds.amountPaise}), 0)::int` })
      .from(refunds)
      .where(
        and(eq(refunds.paymentId, held.id), notInArray(refunds.status, ['failed', 'rejected'])),
      );
    return {
      paymentId: held.id,
      capturedPaise: held.amount,
      refundedPaise: Number(refunded?.total ?? 0),
    };
  }

  async listRefunds(bookingId: string): Promise<RefundRecord[]> {
    const rows = await this.db
      .select()
      .from(refunds)
      .where(eq(refunds.bookingId, bookingId))
      .orderBy(asc(refunds.createdAt), asc(refunds.id));
    return rows.map(toRefund);
  }

  async applyProviderRefundOutcome(providerRefundId: string, outcome: ProviderRefundOutcome) {
    // processed wins over failed; failed never overwrites processed.
    const from =
      outcome === 'processed'
        ? (['approved', 'processing', 'failed'] as const)
        : (['approved', 'processing'] as const);
    const [row] = await this.db
      .update(refunds)
      .set({ status: outcome })
      .where(
        and(eq(refunds.providerRefundId, providerRefundId), inArray(refunds.status, [...from])),
      )
      .returning();
    if (row) return { refund: toRefund(row), changed: true };
    const [current] = await this.db
      .select()
      .from(refunds)
      .where(eq(refunds.providerRefundId, providerRefundId));
    return current ? { refund: toRefund(current), changed: false } : null;
  }

  // ----------------------------------------------------------------- refunds (5c)

  /** Select-first so an idempotent retry never trips the cap trigger (it would count the existing row twice). */
  private async insertRefundIn(
    q: Q,
    input: NewRefund,
  ): Promise<{ refund: RefundRecord; created: boolean }> {
    const find = async () => {
      const [row] = await q
        .select()
        .from(refunds)
        .where(eq(refunds.idempotencyKey, input.idempotencyKey));
      return row ? toRefund(row) : null;
    };
    const existing = await find();
    if (existing) return { refund: existing, created: false };
    try {
      const [row] = await q
        .insert(refunds)
        .values({
          paymentId: input.paymentId,
          bookingId: input.bookingId,
          amountPaise: input.amountPaise,
          reason: input.reason,
          status: input.status,
          policySnapshot: input.policySnapshot,
          requestedBy: input.requestedBy,
          idempotencyKey: input.idempotencyKey,
        })
        .onConflictDoNothing({ target: refunds.idempotencyKey })
        .returning();
      if (!row) {
        const raced = await find();
        if (!raced) throw new Error('refund vanished after a conflict');
        return { refund: raced, created: false };
      }
      const refund = toRefund(row);
      if (input.status === 'requested') await this.enqueueIn(q, [refundProcessDraft(refund)]);
      return { refund, created: true };
    } catch (err) {
      if (isRefundCapViolation(err)) throw new RefundCapError();
      throw err;
    }
  }

  async findRefund(id: string) {
    const [row] = await this.db.select().from(refunds).where(eq(refunds.id, id));
    return row ? toRefund(row) : null;
  }

  async createRefund(input: NewRefund, extras: RefundCreateExtras = {}) {
    try {
      return await this.db.transaction(async (tx) => {
        const result = await this.insertRefundIn(tx, input);
        if (result.created && extras.audit) {
          await this.insertAudit(tx, extras.audit.actorId, extras.audit.build(result.refund));
        }
        return result;
      });
    } catch (err) {
      if (!(err instanceof RefundCapError)) throw err;
      // Two identical requests racing: the loser's insert is stopped by the cap trigger (it runs before the unique
      // check and already sees the winner's row). It is a duplicate, not an over-refund: return the winner's refund.
      const [winner] = await this.db
        .select()
        .from(refunds)
        .where(eq(refunds.idempotencyKey, input.idempotencyKey));
      if (winner) return { refund: toRefund(winner), created: false };
      throw err;
    }
  }

  async listRefundsAdmin(q: RefundListQuery): Promise<RefundListRow[]> {
    const rows = await this.db
      .select({ row: refunds, code: bookings.code, cursorTs: CURSOR_TS(refunds.createdAt) })
      .from(refunds)
      .innerJoin(bookings, eq(bookings.id, refunds.bookingId))
      .where(
        and(
          q.status ? eq(refunds.status, q.status) : undefined,
          q.after
            ? sql`(${refunds.createdAt}, ${refunds.id}) < (${q.after.ts}::timestamptz, ${q.after.id}::uuid)`
            : undefined,
        ),
      )
      .orderBy(desc(refunds.createdAt), desc(refunds.id))
      .limit(q.limit);
    return rows.map((r) => ({
      record: toRefund(r.row),
      bookingCode: r.code,
      cursorTs: r.cursorTs,
    }));
  }

  async transitionRefund(id: string, from: readonly RefundRecord['status'][], patch: RefundPatch) {
    try {
      const [row] = await this.db
        .update(refunds)
        .set({
          updatedAt: sql`now()`,
          ...(patch.status ? { status: patch.status } : {}),
          ...(patch.providerRefundId ? { providerRefundId: patch.providerRefundId } : {}),
          ...(patch.approvedBy ? { approvedBy: patch.approvedBy } : {}),
          ...(patch.snapshotMerge
            ? {
                policySnapshot: sql`${refunds.policySnapshot} || ${JSON.stringify(patch.snapshotMerge)}::jsonb`,
              }
            : {}),
        })
        .where(and(eq(refunds.id, id), inArray(refunds.status, [...from])))
        .returning();
      return row ? toRefund(row) : null;
    } catch (err) {
      if (isRefundCapViolation(err)) throw new RefundCapError();
      throw err;
    }
  }

  async decideRefund(id: string, decision: RefundDecision, audit: AuditBuilder<RefundRecord>) {
    return this.db.transaction(async (tx) => {
      const [cur] = await tx.select().from(refunds).where(eq(refunds.id, id)).for('update');
      if (!cur) return { ok: false as const, reason: 'not_found' as const };
      if (cur.status !== 'pending_approval')
        return { ok: false as const, reason: 'not_pending' as const };
      const before = toRefund(cur);
      let after: RefundRecord;
      if (decision.kind === 'approve') {
        const [row] = await tx
          .update(refunds)
          .set({ status: 'approved', approvedBy: decision.actorId })
          .where(eq(refunds.id, id))
          .returning();
        after = toRefund(row!);
        await this.enqueueIn(tx, [refundProcessDraft(after)]);
      } else {
        const rejection = {
          reason: decision.reason,
          by: decision.actorId,
          at: new Date().toISOString(),
        };
        const [row] = await tx
          .update(refunds)
          .set({
            status: 'rejected',
            policySnapshot: sql`${refunds.policySnapshot} || ${JSON.stringify({ rejection })}::jsonb`,
          })
          .where(eq(refunds.id, id))
          .returning();
        after = toRefund(row!);
        const [booking] = await tx
          .select({ status: bookings.status })
          .from(bookings)
          .where(eq(bookings.id, before.bookingId));
        if (booking) {
          await tx.insert(bookingEvents).values({
            bookingId: before.bookingId,
            fromStatus: booking.status,
            toStatus: booking.status,
            event: 'refund_rejected',
            actorUserId: decision.actorId,
            actorRole: 'admin',
            reason: decision.reason,
            meta: { refundId: id, amountPaise: before.amountPaise },
            idempotencyKey: `refund-rejected:${id}`,
            requestId: decision.requestId,
          });
        }
      }
      await this.insertAudit(tx, decision.actorId, audit(before, after));
      return { ok: true as const, value: after };
    });
  }

  async listStuckRefunds(before: Date, limit: number) {
    const rows = await this.db
      .select()
      .from(refunds)
      .where(and(eq(refunds.status, 'processing'), lt(refunds.updatedAt, before)))
      .orderBy(asc(refunds.updatedAt), asc(refunds.id))
      .limit(limit);
    return rows.map(toRefund);
  }

  async listStaleOpenRefunds(before: Date, limit: number) {
    const rows = await this.db
      .select()
      .from(refunds)
      .where(and(inArray(refunds.status, ['requested', 'approved']), lt(refunds.updatedAt, before)))
      .orderBy(asc(refunds.updatedAt), asc(refunds.id))
      .limit(limit);
    return rows.map(toRefund);
  }

  async claimRefund(id: string, staleBefore: Date) {
    // One conditional UPDATE: under READ COMMITTED a concurrent claimer re-checks the WHERE after the first commits (the
    // `updated_at` trigger refreshed the row), finds no match and gets null.
    const [row] = await this.db
      .update(refunds)
      .set({ status: 'processing' })
      .where(
        and(
          eq(refunds.id, id),
          or(
            inArray(refunds.status, ['requested', 'approved']),
            and(eq(refunds.status, 'processing'), lt(refunds.updatedAt, staleBefore)),
          ),
        ),
      )
      .returning();
    return row ? toRefund(row) : null;
  }

  async listConfirmedWithoutInvoice(since: Date, before: Date, limit: number) {
    const rows = await this.db
      .select(bookingColumns)
      .from(bookings)
      .where(
        and(
          gte(bookings.confirmedAt, since),
          lt(bookings.confirmedAt, before),
          notInArray(bookings.status, ['cancelled', 'failed', 'refunded']),
          sql`not exists (select 1 from ${invoices} i where i.booking_id = ${bookings.id})`,
        ),
      )
      .orderBy(asc(bookings.confirmedAt), asc(bookings.id))
      .limit(limit);
    return rows.map(toBooking);
  }

  async setPaymentRefundStatus(paymentId: string, status: 'refunded' | 'partially_refunded') {
    const [row] = await this.db
      .update(payments)
      .set({ status })
      .where(and(eq(payments.id, paymentId), inArray(payments.status, [...CAPTURED])))
      .returning();
    return row ? toPayment(row) : null;
  }

  // ----------------------------------------------------------------- invoices (5c)

  async findInvoice(bookingId: string) {
    const [row] = await this.db.select().from(invoices).where(eq(invoices.bookingId, bookingId));
    return row ? toInvoice(row) : null;
  }

  async issueInvoice(
    bookingId: string,
    fiscalYear: string,
    issuedAt: Date,
    produce: (number: string) => Promise<InvoiceDraft>,
  ) {
    const quick = await this.findInvoice(bookingId);
    if (quick) return { invoice: quick, created: false };
    return this.db.transaction(async (tx) => {
      // Serialises numbering for this fiscal year (and two jobs racing on one booking). Held until commit.
      await tx.execute(lockKeyOf(`invoice-number:${fiscalYear}`));
      const [again] = await tx.select().from(invoices).where(eq(invoices.bookingId, bookingId));
      if (again) return { invoice: toInvoice(again), created: false };
      const [counter] = await tx
        .insert(invoiceCounters)
        .values({ fiscalYear, lastNumber: 1 })
        .onConflictDoUpdate({
          target: invoiceCounters.fiscalYear,
          set: { lastNumber: sql`${invoiceCounters.lastNumber} + 1` },
        })
        .returning();
      const number = `TP/${fiscalYear}/${String(counter!.lastNumber).padStart(6, '0')}`;
      // Renders and stores the PDF. If it throws, the counter bump rolls back with this transaction: no gap.
      const draft = await produce(number);
      const [row] = await tx
        .insert(invoices)
        .values({ bookingId, number, issuedAt, ...draft })
        .returning();
      return { invoice: toInvoice(row!), created: true };
    });
  }

  async markInvoiceEmailed(bookingId: string, at: Date) {
    await this.db
      .update(invoices)
      .set({ emailedAt: at })
      .where(and(eq(invoices.bookingId, bookingId), isNull(invoices.emailedAt)));
  }

  // ----------------------------------------------------------------- credit notes (0011)

  private async creditNoteRows(where: SQL | undefined): Promise<CreditNoteRecord[]> {
    const rows = await this.db
      .select({ note: creditNotes, bookingId: invoices.bookingId })
      .from(creditNotes)
      .innerJoin(invoices, eq(invoices.id, creditNotes.invoiceId))
      .where(where)
      .orderBy(asc(creditNotes.issuedAt), asc(creditNotes.number));
    return rows.map((r) => toCreditNote(r.note, r.bookingId));
  }

  async findCreditNote(id: string) {
    return (await this.creditNoteRows(eq(creditNotes.id, id)))[0] ?? null;
  }

  async findCreditNoteByRefund(refundId: string) {
    return (await this.creditNoteRows(eq(creditNotes.refundId, refundId)))[0] ?? null;
  }

  async listCreditNotes(bookingId: string) {
    return this.creditNoteRows(eq(invoices.bookingId, bookingId));
  }

  async issueCreditNote(
    input: { invoiceId: string; refundId: string; fiscalYear: string; issuedAt: Date },
    produce: (ctx: CreditNoteIssueContext) => Promise<CreditNoteDraft>,
  ) {
    const quick = await this.findCreditNoteByRefund(input.refundId);
    if (quick) return { creditNote: quick, created: false };
    try {
      return await this.db.transaction((tx) => this.issueCreditNoteIn(tx, input, produce));
    } catch (err) {
      if (triggerViolation(err, 'credit_notes_cap_check', 'credit notes exceed')) {
        throw new CreditNoteCapError();
      }
      if (triggerViolation(err, 'credit_notes_refund_check', 'needs a processed refund')) {
        throw new CreditNoteRefundError();
      }
      throw err;
    }
  }

  private async issueCreditNoteIn(
    tx: Tx,
    input: { invoiceId: string; refundId: string; fiscalYear: string; issuedAt: Date },
    produce: (ctx: CreditNoteIssueContext) => Promise<CreditNoteDraft>,
  ): Promise<{ creditNote: CreditNoteRecord; created: boolean }> {
    // Invoice row first (serialises every credit note of this invoice), then the numbering lock of the fiscal year.
    const [invoice] = await tx
      .select()
      .from(invoices)
      .where(eq(invoices.id, input.invoiceId))
      .for('update');
    if (!invoice) throw new CreditNoteRefundError();
    await tx.execute(lockKeyOf(`credit-note-number:${input.fiscalYear}`));
    const [again] = await tx
      .select()
      .from(creditNotes)
      .where(eq(creditNotes.refundId, input.refundId));
    if (again) return { creditNote: toCreditNote(again, invoice.bookingId), created: false };
    const [refund] = await tx.select().from(refunds).where(eq(refunds.id, input.refundId));
    if (refund?.status !== 'processed' || refund.bookingId !== invoice.bookingId) {
      throw new CreditNoteRefundError();
    }
    const [sum] = await tx
      .select({ total: sql<number>`coalesce(sum(${creditNotes.amountPaise}), 0)::int` })
      .from(creditNotes)
      .where(eq(creditNotes.invoiceId, invoice.id));
    const creditedSoFarPaise = sum?.total ?? 0;
    if (creditedSoFarPaise + refund.amountPaise > invoice.taxablePaise + invoice.gstPaise) {
      throw new CreditNoteCapError();
    }
    const [counter] = await tx
      .insert(creditNoteCounters)
      .values({ fiscalYear: input.fiscalYear, lastNumber: 1 })
      .onConflictDoUpdate({
        target: creditNoteCounters.fiscalYear,
        set: { lastNumber: sql`${creditNoteCounters.lastNumber} + 1` },
      })
      .returning();
    const number = `TPCN/${input.fiscalYear}/${String(counter!.lastNumber).padStart(6, '0')}`;
    // Renders and stores the PDF. If it throws, the counter bump rolls back with this transaction: no gap.
    const draft = await produce({ number, creditedSoFarPaise });
    if (draft.amountPaise !== refund.amountPaise) {
      throw new Error('credit note amount must equal the refund amount');
    }
    const [row] = await tx
      .insert(creditNotes)
      .values({
        invoiceId: invoice.id,
        refundId: refund.id,
        number,
        issuedAt: input.issuedAt,
        ...draft,
      })
      .returning();
    return { creditNote: toCreditNote(row!, invoice.bookingId), created: true };
  }

  async markCreditNoteEmailed(id: string, at: Date) {
    await this.db
      .update(creditNotes)
      .set({ emailedAt: at })
      .where(and(eq(creditNotes.id, id), isNull(creditNotes.emailedAt)));
  }

  async listRefundsMissingCreditNote(
    since: Date,
    before: Date,
    limit: number,
  ): Promise<RefundMissingCreditNote[]> {
    // Only refunds of the payment that confirmed the booking (the one the invoice covers): a duplicate-payment refund
    // returns money that bought nothing and is not a GST event.
    const rows = await this.db
      .select({ id: refunds.id, bookingId: refunds.bookingId, processedAt: refunds.updatedAt })
      .from(refunds)
      .where(
        and(
          eq(refunds.status, 'processed'),
          gte(refunds.updatedAt, since),
          lt(refunds.updatedAt, before),
          sql`exists (select 1 from ${invoices} i where i.booking_id = ${refunds.bookingId})`,
          sql`exists (select 1 from ${bookingEvents} e where e.booking_id = ${refunds.bookingId}
                and e.event = 'payment_captured' and e.meta ->> 'paymentId' = ${refunds.paymentId}::text)`,
          sql`not exists (select 1 from ${creditNotes} c where c.refund_id = ${refunds.id})`,
        ),
      )
      .orderBy(asc(refunds.updatedAt), asc(refunds.id))
      .limit(limit);
    return rows.map((r) => ({
      refundId: r.id,
      bookingId: r.bookingId,
      processedAt: r.processedAt,
    }));
  }

  // ----------------------------------------------------------------- seller profile (0011)

  async getSellerProfile() {
    const [row] = await this.db.select().from(sellerProfile).where(eq(sellerProfile.id, 1));
    return row ? toSeller(row) : null;
  }

  async saveSellerProfileAudited(
    input: SellerProfileInput,
    actorId: string,
    audit: AuditBuilder<SellerProfileRecord>,
  ) {
    return this.db.transaction(async (tx) => {
      const [old] = await tx
        .select()
        .from(sellerProfile)
        .where(eq(sellerProfile.id, 1))
        .for('update');
      const values = { ...input, updatedBy: actorId, updatedAt: new Date() };
      const [row] = await tx
        .insert(sellerProfile)
        .values({ id: 1, ...values })
        .onConflictDoUpdate({ target: sellerProfile.id, set: values })
        .returning();
      if (!row) throw new Error('seller_profile upsert returned no row');
      const after = toSeller(row);
      await this.insertAudit(tx, actorId, audit(old ? toSeller(old) : null, after));
      return after;
    });
  }

  // ----------------------------------------------------------------- reconciliation (5c)

  async startReconRun(windowFrom: Date, windowTo: Date) {
    const [row] = await this.db
      .insert(reconciliationRuns)
      .values({ windowFrom, windowTo })
      .returning();
    return toReconRun(row!);
  }

  async finishReconRun(id: string, result: ReconRunFinish) {
    const [row] = await this.db
      .update(reconciliationRuns)
      .set({ ...result, finishedAt: sql`now()` })
      .where(eq(reconciliationRuns.id, id))
      .returning();
    if (!row) throw new Error('reconciliation run not found');
    return toReconRun(row);
  }

  async listReconRuns(limit: number) {
    const rows = await this.db
      .select()
      .from(reconciliationRuns)
      .orderBy(desc(reconciliationRuns.startedAt), desc(reconciliationRuns.id))
      .limit(limit);
    return rows.map(toReconRun);
  }

  async reconciliationSnapshot(
    window: { from: Date; to: Date },
    orderIds: readonly string[],
    staleBefore: Date,
  ): Promise<ReconSnapshot> {
    const t = payments;
    const paymentRows = await this.db
      .select()
      .from(t)
      .where(
        or(
          and(gte(t.createdAt, window.from), lt(t.createdAt, window.to)),
          and(gte(t.capturedAt, window.from), lt(t.capturedAt, window.to)),
          orderIds.length > 0 ? inArray(t.providerOrderId, [...orderIds]) : undefined,
        ),
      );
    const stale = await this.db
      .select()
      .from(paymentWebhookEvents)
      .where(
        and(
          isNull(paymentWebhookEvents.processedAt),
          lt(paymentWebhookEvents.receivedAt, staleBefore),
        ),
      )
      .orderBy(asc(paymentWebhookEvents.receivedAt))
      .limit(200);
    const paymentIds = paymentRows.map((p) => p.id);
    const bookingIds = [...new Set(paymentRows.map((p) => p.bookingId))];
    const [bookingRows, refundRows] =
      paymentIds.length === 0
        ? [[], []]
        : await Promise.all([
            this.db.select(bookingColumns).from(bookings).where(inArray(bookings.id, bookingIds)),
            this.db.select().from(refunds).where(inArray(refunds.paymentId, paymentIds)),
          ]);
    const cancelledIds = bookingRows.filter((b) => b.status === 'cancelled').map((b) => b.id);
    const cancelEvents =
      cancelledIds.length === 0
        ? []
        : await this.db
            .select({ bookingId: bookingEvents.bookingId, meta: bookingEvents.meta })
            .from(bookingEvents)
            .where(
              and(
                inArray(bookingEvents.bookingId, cancelledIds),
                eq(bookingEvents.event, 'cancel'),
              ),
            );
    const cancelRefundDue: Record<string, number> = {};
    for (const e of cancelEvents) {
      const preview = (e.meta as { refundPreview?: { amountPaise?: unknown } }).refundPreview;
      cancelRefundDue[e.bookingId] =
        typeof preview?.amountPaise === 'number' ? preview.amountPaise : 0;
    }
    return {
      payments: paymentRows.map(toPayment),
      bookings: bookingRows.map(toBooking),
      refunds: refundRows.map(toRefund),
      staleWebhooks: stale.map(toWebhook),
      cancelRefundDue,
    };
  }

  // ===================================================================== outbox

  enqueueOutbox(drafts: OutboxDraft[]) {
    return this.enqueueIn(this.db, drafts);
  }

  async listOutbox(filter?: { topic?: string }): Promise<OutboxRecord[]> {
    const rows = await this.db
      .select()
      .from(outbox)
      .where(filter?.topic ? eq(outbox.topic, filter.topic) : undefined)
      .orderBy(asc(outbox.id));
    return rows.map(toOutbox);
  }

  async drainOutbox(
    topics: readonly string[],
    limit: number,
    handler: OutboxHandler,
    backoffMs: (attempts: number) => number,
  ) {
    if (topics.length === 0) return { processed: 0, failed: 0 };
    return this.db.transaction(async (tx) => {
      const due = await tx
        .select()
        .from(outbox)
        .where(
          and(
            isNull(outbox.processedAt),
            lte(outbox.availableAt, sql`now()`),
            inArray(outbox.topic, [...topics]),
          ),
        )
        .orderBy(asc(outbox.availableAt), asc(outbox.id))
        .limit(limit)
        // Another drainer holding a row simply skips it: two workers never process the same row.
        .for('update', { skipLocked: true });
      let processed = 0;
      let failed = 0;
      for (const row of due) {
        try {
          await handler(toOutbox(row));
          await tx
            .update(outbox)
            .set({ processedAt: sql`now()` })
            .where(eq(outbox.id, row.id));
          processed++;
        } catch (err) {
          const attempts = row.attempts + 1;
          await tx
            .update(outbox)
            .set({
              attempts,
              lastError: errorText(err),
              availableAt: sql`now() + ${backoffMs(attempts)} * interval '1 millisecond'`,
            })
            .where(eq(outbox.id, row.id));
          failed++;
        }
      }
      return { processed, failed };
    });
  }

  async outboxStats(topics: readonly string[]): Promise<OutboxStats> {
    if (topics.length === 0) return { due: 0, oldestDueSeconds: 0 };
    const [row] = await this.db
      .select({
        due: sql<number>`count(*)::int`,
        oldest: sql<number>`coalesce(extract(epoch from (now() - min(${outbox.availableAt}))), 0)::float8`,
      })
      .from(outbox)
      .where(
        and(
          isNull(outbox.processedAt),
          lte(outbox.availableAt, sql`now()`),
          inArray(outbox.topic, [...topics]),
        ),
      );
    return { due: Number(row?.due ?? 0), oldestDueSeconds: Math.max(0, Number(row?.oldest ?? 0)) };
  }

  // ===================================================================== webhook events

  async insertWebhookEvent(event: NewWebhookEvent) {
    const [row] = await this.db
      .insert(paymentWebhookEvents)
      .values({ ...event, signatureOk: true })
      .onConflictDoNothing({ target: paymentWebhookEvents.eventId })
      .returning();
    if (row) return { inserted: true, event: toWebhook(row) };
    const existing = await this.findWebhookEvent(event.eventId);
    if (!existing) throw new Error('webhook event vanished after a conflict');
    return { inserted: false, event: existing };
  }

  async findWebhookEvent(eventId: string) {
    const [row] = await this.db
      .select()
      .from(paymentWebhookEvents)
      .where(eq(paymentWebhookEvents.eventId, eventId));
    return row ? toWebhook(row) : null;
  }

  async listWebhookEvents(q: WebhookListQuery): Promise<WebhookListRow[]> {
    const t = paymentWebhookEvents;
    const status =
      q.status === 'dead'
        ? isNotNull(t.deadLetteredAt)
        : q.status === 'failed'
          ? and(isNull(t.processedAt), isNull(t.deadLetteredAt), sql`${t.attempts} > 0`)
          : q.status === 'pending'
            ? and(isNull(t.processedAt), isNull(t.deadLetteredAt), sql`${t.attempts} = 0`)
            : undefined;
    const ts = CURSOR_TS(t.receivedAt);
    const rows = await this.db
      .select({ row: t, cursorTs: ts })
      .from(t)
      .where(
        and(
          status,
          q.after
            ? sql`(${t.receivedAt}, ${t.eventId}) < (${q.after.ts}::timestamptz, ${q.after.id})`
            : undefined,
        ),
      )
      .orderBy(desc(t.receivedAt), desc(t.eventId))
      .limit(q.limit);
    return rows.map((r) => ({ record: toWebhook(r.row), cursorTs: r.cursorTs }));
  }

  async markWebhookProcessed(eventId: string, note: string | null = null) {
    await this.db
      .update(paymentWebhookEvents)
      .set({
        processedAt: sql`now()`,
        attempts: sql`${paymentWebhookEvents.attempts} + 1`,
        lastError: note,
      })
      .where(eq(paymentWebhookEvents.eventId, eventId));
  }

  async markWebhookFailed(eventId: string, error: string, dead: boolean) {
    await this.db
      .update(paymentWebhookEvents)
      .set({
        attempts: sql`${paymentWebhookEvents.attempts} + 1`,
        lastError: error.slice(0, 500),
        ...(dead ? { deadLetteredAt: sql`now()` } : {}),
      })
      .where(eq(paymentWebhookEvents.eventId, eventId));
  }

  async resetWebhookEvent(eventId: string) {
    const [row] = await this.db
      .update(paymentWebhookEvents)
      .set({ processedAt: null, deadLetteredAt: null, attempts: 0 })
      .where(eq(paymentWebhookEvents.eventId, eventId))
      .returning();
    return row ? toWebhook(row) : null;
  }

  // ===================================================================== availability

  /** The slot reads on one connection (a transaction), for the guard that runs under the slot-day lock. */
  private slotReadsOn(db: Q): SlotReads {
    return {
      getActivePricing: () => this.activePricingOn(db),
      findSlotCandidates: (q) => this.slotCandidatesOn(db, q),
      listHoldingBookings: (q) => this.holdingBookingsOn(db, q),
    };
  }

  findSlotCandidates(q: SlotCandidateQuery): Promise<SlotCandidate[]> {
    return this.slotCandidatesOn(this.db, q);
  }

  private async slotCandidatesOn(db: Q, q: SlotCandidateQuery): Promise<SlotCandidate[]> {
    const near = q.point
      ? sql`and p.service_location is not null
            and ST_DWithin(p.service_location,
                           ST_SetSRID(ST_MakePoint(${q.point.longitude}, ${q.point.latitude}), 4326)::geography,
                           p.service_radius_km * 1000)`
      : sql``;
    const found = (await db.execute(
      sql`select p.id from ${panditProfiles} p
           where p.status = 'approved'
             and p.specializations @> array[${q.specializationSlug}]::text[]
             ${near}`,
    )) as unknown as { id: string }[];
    const ids = found.map((r) => r.id);
    if (ids.length === 0) return [];
    const [weekly, blocked] = await Promise.all([
      db
        .select({
          panditId: panditWeeklyAvailability.panditId,
          weekday: panditWeeklyAvailability.weekday,
          start: panditWeeklyAvailability.startTime,
          end: panditWeeklyAvailability.endTime,
        })
        .from(panditWeeklyAvailability)
        .where(inArray(panditWeeklyAvailability.panditId, ids)),
      db
        .select({ panditId: panditBlockedDates.panditId, date: panditBlockedDates.blockedOn })
        .from(panditBlockedDates)
        .where(
          and(
            inArray(panditBlockedDates.panditId, ids),
            sql`${panditBlockedDates.blockedOn} between ${q.fromDate}::date and ${q.toDate}::date`,
          ),
        ),
    ]);
    return ids.map((panditId) => ({
      panditId,
      weekly: weekly
        .filter((w) => w.panditId === panditId)
        .map((w) => ({ weekday: w.weekday, start: hhmm(w.start), end: hhmm(w.end) })),
      blockedDates: blocked.filter((b) => b.panditId === panditId).map((b) => b.date),
    }));
  }

  listHoldingBookings(q: HoldingQuery): Promise<HoldingBooking[]> {
    return this.holdingBookingsOn(this.db, q);
  }

  private async holdingBookingsOn(db: Q, q: HoldingQuery): Promise<HoldingBooking[]> {
    const rows = await db
      .select({
        id: bookings.id,
        panditId: bookings.panditId,
        status: bookings.status,
        pujaTypeId: bookings.pujaTypeId,
        mode: bookings.mode,
        city: bookings.city,
        scheduledFor: bookings.scheduledFor,
        durationMinutes: bookings.durationMinutes,
        bufferMinutes: bookings.bufferMinutes,
        quoteExpiresAt: bookings.quoteExpiresAt,
      })
      .from(bookings)
      .where(
        and(
          inArray(bookings.status, HOLDING),
          lt(bookings.scheduledFor, q.to),
          // Index-friendly lower bound (a booking lasts well under 2 days), then the exact overlap test.
          gte(bookings.scheduledFor, new Date(q.from.getTime() - 2 * 86_400_000)),
          sql`${bookings.scheduledFor} + make_interval(mins => ${bookings.durationMinutes} + ${bookings.bufferMinutes}) > ${q.from.toISOString()}::timestamptz`,
          q.excludeBookingId ? ne(bookings.id, q.excludeBookingId) : undefined,
        ),
      );
    return rows.map((r) => ({ ...r, city: r.city ? normaliseCity(r.city) : null }));
  }

  async findPanditForAssign(panditId: string): Promise<PanditForAssign | null> {
    const [row] = await this.db
      .select({
        id: panditProfiles.id,
        status: panditProfiles.status,
        fullName: panditProfiles.fullName,
      })
      .from(panditProfiles)
      .where(eq(panditProfiles.id, panditId));
    return row ?? null;
  }

  async findPanditFirstName(panditId: string) {
    const [row] = await this.db
      .select({ fullName: panditProfiles.fullName })
      .from(panditProfiles)
      .where(eq(panditProfiles.id, panditId));
    const name = row?.fullName?.trim();
    return name ? (name.split(/\s+/)[0] ?? null) : null;
  }

  // ===================================================================== config

  getActivePricingRecord() {
    return this.activePricingRecordOn(this.db);
  }

  private async activePricingRecordOn(db: Q) {
    const [row] = await db.select().from(pricingConfig).where(eq(pricingConfig.isActive, true));
    if (!row) throw new Error('no active pricing_config row (run migration 0010)');
    return toPricing(row);
  }

  getActivePricing(): Promise<PricingConfigSnapshot> {
    return this.activePricingOn(this.db);
  }

  private async activePricingOn(db: Q): Promise<PricingConfigSnapshot> {
    const [record, bands, surges, muhurats] = await Promise.all([
      this.activePricingRecordOn(db),
      db.select().from(cityBands).where(eq(cityBands.active, true)),
      db.select().from(festivalSurges).where(eq(festivalSurges.active, true)),
      // Only muhurats that have not ended yet: past ones can never match a bookable slot.
      db
        .select()
        .from(shubhMuhurats)
        .where(and(eq(shubhMuhurats.active, true), gt(shubhMuhurats.endsAt, sql`now()`))),
    ]);
    return {
      version: record.version,
      isPlaceholder: record.isPlaceholder,
      data: record.data,
      cityBands: bands.map(toBand),
      festivalSurges: surges.map(toSurge),
      shubhMuhurats: muhurats.map(toMuhurat),
    };
  }

  async listPricingVersions(limit: number) {
    const rows = await this.db
      .select()
      .from(pricingConfig)
      .orderBy(desc(pricingConfig.version))
      .limit(limit);
    return rows.map(toPricing);
  }

  async savePricingConfigAudited(
    input: PricingSaveInput<PricingConfigData>,
    actorId: string,
    audit: AuditBuilder<PricingConfigRecord>,
  ) {
    return this.db.transaction(async (tx) => {
      await tx.execute(lockKeyOf('pricing_config'));
      const [old] = await tx.select().from(pricingConfig).where(eq(pricingConfig.isActive, true));
      await tx
        .update(pricingConfig)
        .set({ isActive: false })
        .where(eq(pricingConfig.isActive, true));
      const [row] = await tx
        .insert(pricingConfig)
        .values({
          isActive: true,
          isPlaceholder: input.isPlaceholder,
          data: input.data,
          createdBy: actorId,
          note: input.note,
        })
        .returning();
      if (!row) throw new Error('pricing_config insert returned no row');
      const after = toPricing(row);
      await this.insertAudit(tx, actorId, audit(old ? toPricing(old) : null, after));
      return after;
    });
  }

  async getActiveRefundPolicy() {
    const [row] = await this.db.select().from(refundPolicy).where(eq(refundPolicy.isActive, true));
    if (!row) throw new Error('no active refund_policy row (run migration 0010)');
    return toPolicy(row);
  }

  async listRefundPolicyVersions(limit: number) {
    const rows = await this.db
      .select()
      .from(refundPolicy)
      .orderBy(desc(refundPolicy.version))
      .limit(limit);
    return rows.map(toPolicy);
  }

  async saveRefundPolicyAudited(
    input: PricingSaveInput<RefundPolicyData>,
    actorId: string,
    audit: AuditBuilder<RefundPolicyRecord>,
  ) {
    return this.db.transaction(async (tx) => {
      await tx.execute(lockKeyOf('refund_policy'));
      const [old] = await tx.select().from(refundPolicy).where(eq(refundPolicy.isActive, true));
      await tx.update(refundPolicy).set({ isActive: false }).where(eq(refundPolicy.isActive, true));
      const [row] = await tx
        .insert(refundPolicy)
        .values({
          isActive: true,
          isPlaceholder: input.isPlaceholder,
          data: input.data,
          createdBy: actorId,
          note: input.note,
        })
        .returning();
      if (!row) throw new Error('refund_policy insert returned no row');
      const after = toPolicy(row);
      await this.insertAudit(tx, actorId, audit(old ? toPolicy(old) : null, after));
      return after;
    });
  }

  // ----------------------------------------------------------------- city bands
  async listCityBands() {
    const rows = await this.db
      .select()
      .from(cityBands)
      .orderBy(asc(cityBands.matchType), asc(cityBands.matchValue));
    return rows.map(toBand);
  }

  async createCityBandAudited(
    input: CityBandInput,
    actorId: string,
    audit: AuditBuilder<CityBandRecord>,
  ): Promise<CrudResult<CityBandRecord, 'duplicate'>> {
    const matchValue =
      input.matchType === 'city' ? normaliseCity(input.matchValue) : input.matchValue;
    try {
      return await this.db.transaction(async (tx) => {
        const [row] = await tx
          .insert(cityBands)
          .values({
            matchType: input.matchType,
            matchValue,
            band: input.band,
            multiplierBps: input.multiplierBps,
          })
          .returning();
        if (!row) throw new Error('city band insert returned no row');
        const after = toBand(row);
        await this.insertAudit(tx, actorId, audit(null, after));
        return { ok: true as const, value: after };
      });
    } catch (err) {
      if (uniqueViolationConstraint(err) === 'city_bands_match_key') {
        return { ok: false, reason: 'duplicate' };
      }
      throw err;
    }
  }

  async updateCityBandAudited(
    id: string,
    patch: { band?: CityBandRecord['band']; multiplierBps?: number; active?: boolean },
    actorId: string,
    audit: AuditBuilder<CityBandRecord>,
  ): Promise<CrudResult<CityBandRecord, 'not_found' | 'duplicate'>> {
    try {
      return await this.db.transaction(async (tx) => {
        const [before] = await tx
          .select()
          .from(cityBands)
          .where(eq(cityBands.id, id))
          .for('update');
        if (!before) return { ok: false as const, reason: 'not_found' as const };
        const set = strip(patch);
        const [row] =
          Object.keys(set).length > 0
            ? await tx.update(cityBands).set(set).where(eq(cityBands.id, id)).returning()
            : [before];
        const after = toBand(row!);
        await this.insertAudit(tx, actorId, audit(toBand(before), after));
        return { ok: true as const, value: after };
      });
    } catch (err) {
      if (uniqueViolationConstraint(err) === 'city_bands_match_key') {
        return { ok: false, reason: 'duplicate' };
      }
      throw err;
    }
  }

  async deleteCityBandAudited(
    id: string,
    actorId: string,
    audit: AuditBuilder<CityBandRecord>,
  ): Promise<CrudResult<CityBandRecord, 'not_found'>> {
    return this.db.transaction(async (tx) => {
      const [row] = await tx.delete(cityBands).where(eq(cityBands.id, id)).returning();
      if (!row) return { ok: false as const, reason: 'not_found' as const };
      const before = toBand(row);
      await this.insertAudit(tx, actorId, audit(before, null));
      return { ok: true as const, value: before };
    });
  }

  // ----------------------------------------------------------------- festival surges
  async listFestivalSurges() {
    const rows = await this.db
      .select()
      .from(festivalSurges)
      .orderBy(asc(festivalSurges.startsOn), asc(festivalSurges.id));
    return rows.map(toSurge);
  }

  async createFestivalSurgeAudited(
    input: FestivalSurgeInput,
    actorId: string,
    audit: AuditBuilder<FestivalSurgeRecord>,
  ): Promise<CrudResult<FestivalSurgeRecord, 'bad_reference'>> {
    try {
      return await this.db.transaction(async (tx) => {
        const [row] = await tx.insert(festivalSurges).values(input).returning();
        if (!row) throw new Error('festival surge insert returned no row');
        const after = toSurge(row);
        await this.insertAudit(tx, actorId, audit(null, after));
        return { ok: true as const, value: after };
      });
    } catch (err) {
      if (isForeignKeyViolation(err)) return { ok: false, reason: 'bad_reference' };
      throw err;
    }
  }

  async updateFestivalSurgeAudited(
    id: string,
    patch: Partial<FestivalSurgeInput> & { active?: boolean },
    actorId: string,
    audit: AuditBuilder<FestivalSurgeRecord>,
  ): Promise<CrudResult<FestivalSurgeRecord, 'not_found' | 'bad_reference'>> {
    try {
      return await this.db.transaction(async (tx) => {
        const [before] = await tx
          .select()
          .from(festivalSurges)
          .where(eq(festivalSurges.id, id))
          .for('update');
        if (!before) return { ok: false as const, reason: 'not_found' as const };
        const set = strip(patch);
        const [row] =
          Object.keys(set).length > 0
            ? await tx.update(festivalSurges).set(set).where(eq(festivalSurges.id, id)).returning()
            : [before];
        const after = toSurge(row!);
        await this.insertAudit(tx, actorId, audit(toSurge(before), after));
        return { ok: true as const, value: after };
      });
    } catch (err) {
      if (isForeignKeyViolation(err)) return { ok: false, reason: 'bad_reference' };
      throw err;
    }
  }

  async deleteFestivalSurgeAudited(
    id: string,
    actorId: string,
    audit: AuditBuilder<FestivalSurgeRecord>,
  ): Promise<CrudResult<FestivalSurgeRecord, 'not_found'>> {
    return this.db.transaction(async (tx) => {
      const [row] = await tx.delete(festivalSurges).where(eq(festivalSurges.id, id)).returning();
      if (!row) return { ok: false as const, reason: 'not_found' as const };
      const before = toSurge(row);
      await this.insertAudit(tx, actorId, audit(before, null));
      return { ok: true as const, value: before };
    });
  }

  // ----------------------------------------------------------------- Shubh Muhurat
  async listShubhMuhurats(pujaTypeId?: string) {
    const rows = await this.db
      .select()
      .from(shubhMuhurats)
      .where(pujaTypeId ? eq(shubhMuhurats.pujaTypeId, pujaTypeId) : undefined)
      .orderBy(asc(shubhMuhurats.startsAt), asc(shubhMuhurats.id));
    return rows.map(toMuhurat);
  }

  async createShubhMuhuratAudited(
    input: ShubhMuhuratInput,
    actorId: string,
    audit: AuditBuilder<ShubhMuhuratRecord>,
  ): Promise<CrudResult<ShubhMuhuratRecord, 'bad_reference'>> {
    try {
      return await this.db.transaction(async (tx) => {
        const [row] = await tx
          .insert(shubhMuhurats)
          .values({
            ...input,
            startsAt: new Date(input.startsAt),
            endsAt: new Date(input.endsAt),
          })
          .returning();
        if (!row) throw new Error('shubh muhurat insert returned no row');
        const after = toMuhurat(row);
        await this.insertAudit(tx, actorId, audit(null, after));
        return { ok: true as const, value: after };
      });
    } catch (err) {
      if (isForeignKeyViolation(err)) return { ok: false, reason: 'bad_reference' };
      throw err;
    }
  }

  async updateShubhMuhuratAudited(
    id: string,
    patch: Partial<Omit<ShubhMuhuratInput, 'pujaTypeId'>> & { active?: boolean },
    actorId: string,
    audit: AuditBuilder<ShubhMuhuratRecord>,
  ): Promise<CrudResult<ShubhMuhuratRecord, 'not_found'>> {
    return this.db.transaction(async (tx) => {
      const [before] = await tx
        .select()
        .from(shubhMuhurats)
        .where(eq(shubhMuhurats.id, id))
        .for('update');
      if (!before) return { ok: false as const, reason: 'not_found' as const };
      const { startsAt, endsAt, ...rest } = strip(patch);
      const set = {
        ...rest,
        ...(startsAt ? { startsAt: new Date(startsAt) } : {}),
        ...(endsAt ? { endsAt: new Date(endsAt) } : {}),
      };
      const [row] =
        Object.keys(set).length > 0
          ? await tx
              .update(shubhMuhurats)
              .set({ ...set, updatedAt: new Date() })
              .where(eq(shubhMuhurats.id, id))
              .returning()
          : [before];
      const after = toMuhurat(row!);
      await this.insertAudit(tx, actorId, audit(toMuhurat(before), after));
      return { ok: true as const, value: after };
    });
  }

  async deleteShubhMuhuratAudited(
    id: string,
    actorId: string,
    audit: AuditBuilder<ShubhMuhuratRecord>,
  ): Promise<CrudResult<ShubhMuhuratRecord, 'not_found'>> {
    return this.db.transaction(async (tx) => {
      const [row] = await tx.delete(shubhMuhurats).where(eq(shubhMuhurats.id, id)).returning();
      if (!row) return { ok: false as const, reason: 'not_found' as const };
      const before = toMuhurat(row);
      await this.insertAudit(tx, actorId, audit(before, null));
      return { ok: true as const, value: before };
    });
  }
}
