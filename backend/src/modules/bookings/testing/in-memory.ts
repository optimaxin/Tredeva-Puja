/* eslint-disable @typescript-eslint/require-await -- in-memory fake: async only to satisfy the repository interface */
import { randomUUID } from 'node:crypto';
import { PANDIT_ACTIVE_STATUSES, type BookingStatus } from '../../../db/schema/bookings.js';
import { redactPii } from '../../admin/pii-mask.js';
import { quoteTimerAt } from '../constants.js';
import { addMinutes } from '../ist.js';
import {
  normaliseCity,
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
  WeeklyWindow,
} from '../repositories/records.js';
import { placeholderPricingData, placeholderRefundPolicyData } from './fixtures.js';

export interface TestPandit {
  id: string;
  status: string;
  fullName: string | null;
  specializations: string[];
  /** null = no service area (never matches an offline address). */
  latitude: number | null;
  longitude: number | null;
  radiusKm: number;
  weekly: WeeklyWindow[];
  blocked: string[];
  /** Phase 6a (dispatch): the pandit's user account, languages, online flag and travel preference. */
  userId: string;
  languages: string[];
  isOnline: boolean;
  travelOutsideCity: boolean;
  travelRadiusKm: number | null;
}

const HOLDING: readonly BookingStatus[] = [
  'payment_pending',
  'confirmed',
  'pandit_assigned',
  'pandit_en_route',
  'pandit_arrived',
  'in_progress',
];
const ACTIVE = PANDIT_ACTIVE_STATUSES as readonly BookingStatus[];

function haversineKm(a: [number, number], b: [number, number]): number {
  const rad = (d: number) => (d * Math.PI) / 180;
  const dLat = rad(b[0] - a[0]);
  const dLon = rad(b[1] - a[1]);
  const h =
    Math.sin(dLat / 2) ** 2 + Math.cos(rad(a[0])) * Math.cos(rad(b[0])) * Math.sin(dLon / 2) ** 2;
  return 6371 * 2 * Math.asin(Math.sqrt(h));
}

/** `refundPreview.amountPaise` of a `cancel` event (0 when absent). */
const cancelPreviewPaise = (meta: Record<string, unknown>): number => {
  const preview = meta['refundPreview'] as { amountPaise?: unknown } | undefined;
  return typeof preview?.amountPaise === 'number' ? preview.amountPaise : 0;
};

const busyEnd = (b: { scheduledFor: Date; durationMinutes: number; bufferMinutes: number }) =>
  addMinutes(b.scheduledFor, b.durationMinutes + b.bufferMinutes);

/** In-memory BookingsRepository with the same semantics as the Drizzle one (tests only). */
export class InMemoryBookingsRepository implements BookingsRepository {
  readonly bookings = new Map<string, BookingRecord>();
  events: BookingEventRecord[] = [];
  readonly payments = new Map<string, PaymentRecord>();
  readonly refundRows = new Map<string, RefundRecord>();
  readonly webhookEvents = new Map<string, WebhookEventRecord>();
  readonly invoiceRows = new Map<string, InvoiceRecord>();
  readonly invoiceCounters = new Map<string, number>();
  readonly creditNoteRows = new Map<string, CreditNoteRecord>();
  readonly creditNoteCounters = new Map<string, number>();
  /** The singleton seller profile (null = never saved). */
  sellerRow: SellerProfileRecord | null = null;
  reconRuns: ReconRunRecord[] = [];
  /** Throw from the next `issueInvoice` after the number was taken (proves the number is given back). */
  invoiceFault: Error | null = null;
  /** Same for `issueCreditNote`. */
  creditNoteFault: Error | null = null;
  outbox: OutboxRecord[] = [];
  readonly pandits = new Map<string, TestPandit>();
  readonly audits: (TxAudit & { actorId: string })[] = [];
  pricingVersions: PricingConfigRecord[] = [];
  refundVersions: RefundPolicyRecord[] = [];
  cityBands: CityBandRecord[] = [];
  surges: FestivalSurgeRecord[] = [];
  muhurats: ShubhMuhuratRecord[] = [];
  /** Throw from the next audited write (to prove nothing is half-applied). */
  auditFault: Error | null = null;
  clock: () => Date = () => new Date();
  /**
   * Slot-day locks currently held by `createBooking`, and how many reads went through the SHARED path (the pool in the
   * Drizzle implementation) while one was held. Must stay 0: the guard gets its own `reads` (see `SlotReads`).
   */
  slotLocksHeld = 0;
  poolReadsUnderSlotLock = 0;
  private eventSeq = 0;
  private invoiceSeq = 0;
  private outboxSeq = 0;
  private versionSeq = 0;
  private readonly chains = new Map<string, Promise<void>>();

  constructor() {
    this.pricingVersions.push({
      version: ++this.versionSeq,
      isActive: true,
      isPlaceholder: true,
      data: placeholderPricingData(),
      createdBy: null,
      createdAt: this.clock(),
      note: 'PLACEHOLDER',
    });
    this.refundVersions.push({
      version: 1,
      isActive: true,
      isPlaceholder: true,
      data: placeholderRefundPolicyData(),
      createdBy: null,
      createdAt: this.clock(),
      note: 'PLACEHOLDER',
    });
    this.cityBands.push({
      id: randomUUID(),
      matchType: 'default',
      matchValue: '*',
      band: 'B',
      multiplierBps: 10_000,
      active: true,
    });
  }

  // ------------------------------------------------------------------ test helpers
  seedPandit(p: Partial<TestPandit> & { specializations: string[] }): TestPandit {
    const pandit: TestPandit = {
      id: randomUUID(),
      status: 'approved',
      fullName: 'Ramesh Sharma',
      latitude: 12.9716,
      longitude: 77.5946,
      radiusKm: 25,
      weekly: [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, start: '05:00', end: '21:00' })),
      blocked: [],
      userId: randomUUID(),
      languages: ['hi', 'en'],
      isOnline: true,
      travelOutsideCity: false,
      travelRadiusKm: null,
      ...p,
    };
    this.pandits.set(pandit.id, pandit);
    return pandit;
  }

  /** Marks the active pricing / refund config as confirmed by the business. */
  confirmConfigs(): void {
    for (const r of [...this.pricingVersions, ...this.refundVersions]) r.isPlaceholder = false;
  }

  // ------------------------------------------------------------------ concurrency
  private async serial<T>(key: string, fn: () => Promise<T>): Promise<T> {
    const prev = this.chains.get(key) ?? Promise.resolve();
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    this.chains.set(
      key,
      prev.then(() => gate),
    );
    await prev;
    try {
      return await fn();
    } finally {
      release();
    }
  }

  private audit(actorId: string, a: TxAudit): void {
    if (this.auditFault) throw this.auditFault;
    this.audits.push({
      ...structuredClone(a),
      before: redactPii(a.before),
      after: redactPii(a.after),
      actorId,
    });
  }

  // ------------------------------------------------------------------ bookings
  async createBooking(
    input: CreateBookingInput,
    guard: (reads: SlotReads) => Promise<boolean>,
  ): Promise<CreateBookingResult> {
    return this.serial(`slot:${input.lockKey}`, async () => {
      if ([...this.bookings.values()].some((b) => b.code === input.booking.code)) {
        return { ok: false, reason: 'code_taken' } as const;
      }
      this.slotLocksHeld++;
      let ok: boolean;
      try {
        ok = await guard({
          getActivePricing: () => this.pricingRead(),
          findSlotCandidates: (q) => this.candidatesRead(q),
          listHoldingBookings: (q) => this.holdingRead(q),
        });
      } finally {
        this.slotLocksHeld--;
      }
      if (!ok) return { ok: false, reason: 'slot_unavailable' } as const;
      const now = this.clock();
      const row: BookingRecord = {
        ...structuredClone(input.booking),
        id: randomUUID(),
        status: 'payment_pending',
        panditId: null,
        cancelledBy: null,
        cancelReason: null,
        confirmedAt: null,
        completedAt: null,
        cancelledAt: null,
        createdAt: now,
        updatedAt: now,
      };
      this.bookings.set(row.id, row);
      const base = {
        actorUserId: input.actor.userId,
        actorRole: input.actor.role,
        reason: null,
        meta: {},
        requestId: input.requestId,
      };
      this.pushEvent(row.id, {
        ...base,
        fromStatus: null,
        toStatus: 'created',
        event: 'create',
        idempotencyKey: input.idempotencyKey ? `create:${input.idempotencyKey}` : null,
      });
      this.pushEvent(row.id, {
        ...base,
        fromStatus: 'created',
        toStatus: 'payment_pending',
        event: 'request_payment',
        idempotencyKey: input.idempotencyKey ? `pay-request:${input.idempotencyKey}` : null,
      });
      if (row.quoteExpiresAt) {
        this.pushOutbox({
          topic: 'booking.expire-quote',
          payload: { bookingId: row.id },
          dedupeKey: `expire-quote:${row.id}`,
          availableAt: quoteTimerAt(row.quoteExpiresAt),
        });
      }
      return { ok: true, booking: structuredClone(row) } as const;
    });
  }

  private pushEvent(bookingId: string, e: NewBookingEvent): BookingEventRecord {
    const rec: BookingEventRecord = {
      ...structuredClone(e),
      id: ++this.eventSeq,
      bookingId,
      createdAt: this.clock(),
    };
    this.events.push(rec);
    return rec;
  }

  private pushOutbox(d: OutboxDraft): void {
    if (
      d.dedupeKey &&
      this.outbox.some((o) => o.topic === d.topic && o.dedupeKey === d.dedupeKey)
    ) {
      return;
    }
    this.outbox.push({
      ...structuredClone(d),
      availableAt: d.availableAt ?? this.clock(),
      id: ++this.outboxSeq,
      createdAt: this.clock(),
      processedAt: null,
      attempts: 0,
      lastError: null,
    });
  }

  async findById(id: string) {
    const b = this.bookings.get(id);
    return b ? structuredClone(b) : null;
  }

  async findOwned(customerId: string, id: string) {
    const b = this.bookings.get(id);
    return b && b.customerId === customerId ? structuredClone(b) : null;
  }

  private page(
    rows: BookingRecord[],
    after: { ts: string; id: string } | undefined,
    limit: number,
  ) {
    const sorted = rows
      .map((record): BookingListRow => ({ record, cursorTs: record.createdAt.toISOString() }))
      .sort((a, b) =>
        a.cursorTs === b.cursorTs
          ? b.record.id.localeCompare(a.record.id)
          : b.cursorTs.localeCompare(a.cursorTs),
      )
      .filter(
        ({ record, cursorTs }) =>
          !after ||
          cursorTs < after.ts ||
          (cursorTs === after.ts && record.id.localeCompare(after.id) < 0),
      );
    return sorted.slice(0, limit).map((r) => ({ ...r, record: structuredClone(r.record) }));
  }

  async listForCustomer(customerId: string, q: BookingListQuery) {
    const rows = [...this.bookings.values()].filter(
      (b) => b.customerId === customerId && (!q.status || b.status === q.status),
    );
    return this.page(rows, q.after, q.limit);
  }

  async adminList(q: AdminBookingListQuery) {
    const prefix = q.q?.trim().toUpperCase();
    const rows = [...this.bookings.values()].filter(
      (b) =>
        (!q.status || b.status === q.status) &&
        (!prefix || b.code.startsWith(prefix)) &&
        (!q.from || b.scheduledFor >= q.from) &&
        (!q.to || b.scheduledFor < q.to),
    );
    return this.page(rows, q.after, q.limit);
  }

  async listEvents(bookingId: string) {
    return this.events.filter((e) => e.bookingId === bookingId).map((e) => structuredClone(e));
  }

  /** Mirrors the exclusion constraint: same pandit, both active, overlapping busy ranges. */
  private assertNoOverlap(row: BookingRecord): void {
    if (!row.panditId || !ACTIVE.includes(row.status)) return;
    for (const other of this.bookings.values()) {
      if (
        other.id === row.id ||
        other.panditId !== row.panditId ||
        !ACTIVE.includes(other.status)
      ) {
        continue;
      }
      if (row.scheduledFor < busyEnd(other) && other.scheduledFor < busyEnd(row)) {
        throw new PanditOverlapError();
      }
    }
  }

  async withBookingLock<T>(bookingId: string, fn: (tx: BookingTx) => Promise<T>): Promise<T> {
    return this.serial(`booking:${bookingId}`, async () => {
      const row = this.bookings.get(bookingId);
      if (!row) throw new BookingNotFoundError();
      const snapshot = {
        row: structuredClone(row),
        events: this.events.length,
        outbox: this.outbox.length,
        audits: this.audits.length,
        refunds: new Map([...this.refundRows].map(([k, v]) => [k, structuredClone(v)])),
      };
      const tx: BookingTx = {
        booking: structuredClone(row),
        findEventByKey: async (key) => {
          const e = this.events.find((x) => x.bookingId === bookingId && x.idempotencyKey === key);
          return e ? structuredClone(e) : null;
        },
        update: async (patch: BookingPatch) => {
          const live = this.bookings.get(bookingId)!;
          Object.assign(live, patch, { updatedAt: this.clock() });
          this.assertNoOverlap(live);
          return structuredClone(live);
        },
        insertEvent: async (e) => {
          if (
            e.idempotencyKey &&
            this.events.some(
              (x) => x.bookingId === bookingId && x.idempotencyKey === e.idempotencyKey,
            )
          ) {
            throw new Error('unique violation: booking_events_idempotency_key');
          }
          return structuredClone(this.pushEvent(bookingId, e));
        },
        enqueue: async (drafts) => {
          for (const d of drafts) this.pushOutbox(d);
        },
        audit: async (actorId, a) => this.audit(actorId, a),
        insertRefund: async (input) => this.insertRefundNow(input),
        paymentSummary: () => this.paymentSummary(bookingId),
      };
      try {
        return await fn(tx);
      } catch (err) {
        this.refundRows.clear();
        for (const [k, v] of snapshot.refunds) this.refundRows.set(k, v);
        this.bookings.set(bookingId, snapshot.row);
        this.events.length = snapshot.events;
        this.outbox.length = snapshot.outbox;
        this.audits.length = snapshot.audits;
        throw err;
      }
    });
  }

  async repriceBooking(
    bookingId: string,
    quote: Quote,
    configVersion: number,
    quoteExpiresAt: Date,
  ) {
    return this.serial(`booking:${bookingId}`, async () => {
      const b = this.bookings.get(bookingId);
      if (!b || b.status !== 'payment_pending') return null;
      Object.assign(b, {
        quote: structuredClone(quote),
        totalPaise: quote.totalPaise,
        configVersion,
        quoteExpiresAt,
        updatedAt: this.clock(),
      });
      for (const p of this.payments.values()) {
        if (p.bookingId === bookingId && (p.status === 'created' || p.status === 'authorized')) {
          if (p.amountPaise !== quote.totalPaise) {
            p.status = 'failed';
            p.failureCode = 'QUOTE_EXPIRED';
          }
        }
      }
      return structuredClone(b);
    });
  }

  // ------------------------------------------------------------------ payments
  async findOpenPayment(bookingId: string) {
    const p = [...this.payments.values()].find(
      (x) => x.bookingId === bookingId && (x.status === 'created' || x.status === 'authorized'),
    );
    return p ? structuredClone(p) : null;
  }

  async createPayment(input: NewPayment) {
    const existing = await this.findOpenPayment(input.bookingId);
    if (existing) return { payment: existing, created: false };
    const payment: PaymentRecord = {
      id: randomUUID(),
      bookingId: input.bookingId,
      provider: input.provider,
      providerOrderId: input.providerOrderId,
      providerPaymentId: null,
      amountPaise: input.amountPaise,
      currency: 'INR',
      status: 'created',
      method: null,
      failureCode: null,
      failureReason: null,
      capturedAt: null,
      raw: {},
      createdAt: this.clock(),
    };
    this.payments.set(payment.id, payment);
    return { payment: structuredClone(payment), created: true };
  }

  async findPayment(id: string) {
    const p = this.payments.get(id);
    return p ? structuredClone(p) : null;
  }

  async findPaymentByOrderId(orderId: string) {
    const p = [...this.payments.values()].find((x) => x.providerOrderId === orderId);
    return p ? structuredClone(p) : null;
  }

  async listPayments(bookingId: string) {
    return [...this.payments.values()]
      .filter((p) => p.bookingId === bookingId)
      .map((p) => structuredClone(p));
  }

  async markPaymentCaptured(paymentId: string, input: PaymentCaptureInput) {
    const p = this.payments.get(paymentId);
    if (!p) return null;
    if (p.status === 'captured') return { payment: structuredClone(p), changed: false };
    if (p.status !== 'created' && p.status !== 'authorized' && p.status !== 'failed') return null;
    Object.assign(p, {
      status: 'captured',
      providerPaymentId: input.providerPaymentId,
      method: input.method,
      capturedAt: input.capturedAt,
      raw: structuredClone(input.raw),
    });
    return { payment: structuredClone(p), changed: true };
  }

  async findPaymentByProviderPaymentId(providerPaymentId: string) {
    const p = [...this.payments.values()].find((x) => x.providerPaymentId === providerPaymentId);
    return p ? structuredClone(p) : null;
  }

  async markPaymentAuthorized(paymentId: string, input: PaymentAuthorizedInput) {
    const p = this.payments.get(paymentId);
    if (!p) return null;
    if (p.status !== 'created') return { payment: structuredClone(p), changed: false };
    Object.assign(p, {
      status: 'authorized',
      providerPaymentId: input.providerPaymentId,
      method: input.method,
    });
    return { payment: structuredClone(p), changed: true };
  }

  async markPaymentFailed(paymentId: string, input: PaymentFailureInput) {
    const p = this.payments.get(paymentId);
    if (!p || !['created', 'authorized', 'failed'].includes(p.status)) return null;
    Object.assign(p, {
      status: 'failed',
      providerPaymentId: input.providerPaymentId ?? p.providerPaymentId,
      method: input.method,
      failureCode: input.code,
      failureReason: input.reason,
    });
    return { payment: structuredClone(p), changed: true };
  }

  async paymentSummary(bookingId: string): Promise<PaymentSummary> {
    // The payment that still holds money (a fully refunded duplicate must not hide the one that is still captured).
    const held = [...this.payments.values()]
      .filter(
        (p) =>
          p.bookingId === bookingId &&
          ['captured', 'partially_refunded', 'refunded'].includes(p.status),
      )
      .sort(
        (a, b) =>
          Number(a.status === 'refunded') - Number(b.status === 'refunded') ||
          (a.capturedAt?.getTime() ?? 0) - (b.capturedAt?.getTime() ?? 0),
      )[0];
    const refunded = [...this.refundRows.values()]
      .filter((r) => r.paymentId === held?.id && !['failed', 'rejected'].includes(r.status))
      .reduce((s, r) => s + r.amountPaise, 0);
    return {
      paymentId: held?.id ?? null,
      capturedPaise: held?.amountPaise ?? 0,
      refundedPaise: refunded,
    };
  }

  async listRefunds(bookingId: string) {
    return [...this.refundRows.values()]
      .filter((r) => r.bookingId === bookingId)
      .map((r) => structuredClone(r));
  }

  async applyProviderRefundOutcome(providerRefundId: string, outcome: ProviderRefundOutcome) {
    const r = [...this.refundRows.values()].find((x) => x.providerRefundId === providerRefundId);
    if (!r) return null;
    const from: string[] =
      outcome === 'processed' ? ['approved', 'processing', 'failed'] : ['approved', 'processing'];
    if (!from.includes(r.status)) return { refund: structuredClone(r), changed: false };
    this.assertRefundCap(r.paymentId, r.id, outcome, r.amountPaise);
    r.status = outcome;
    r.updatedAt = this.clock();
    return { refund: structuredClone(r), changed: true };
  }

  // ------------------------------------------------------------------ refunds (5c)
  private assertRefundCap(paymentId: string, selfId: string, status: string, amount: number): void {
    if (['failed', 'rejected'].includes(status)) return;
    const payment = this.payments.get(paymentId);
    if (!payment) throw new Error('payment not found');
    const committed = [...this.refundRows.values()]
      .filter(
        (r) =>
          r.paymentId === paymentId &&
          r.id !== selfId &&
          !['failed', 'rejected'].includes(r.status),
      )
      .reduce((s, r) => s + r.amountPaise, 0);
    if (committed + amount > payment.amountPaise) throw new RefundCapError();
  }

  /** Synchronous on purpose: check and insert cannot interleave with another call (the SQL trigger's job in Postgres). */
  private insertRefundNow(input: NewRefund): { refund: RefundRecord; created: boolean } {
    const existing = [...this.refundRows.values()].find(
      (r) => r.idempotencyKey === input.idempotencyKey,
    );
    if (existing) return { refund: structuredClone(existing), created: false };
    const id = randomUUID();
    this.assertRefundCap(input.paymentId, id, input.status, input.amountPaise);
    const now = this.clock();
    const refund: RefundRecord = {
      id,
      paymentId: input.paymentId,
      bookingId: input.bookingId,
      amountPaise: input.amountPaise,
      reason: input.reason,
      status: input.status,
      providerRefundId: null,
      policySnapshot: structuredClone(input.policySnapshot),
      requestedBy: input.requestedBy,
      approvedBy: null,
      idempotencyKey: input.idempotencyKey,
      createdAt: now,
      updatedAt: now,
    };
    this.refundRows.set(id, refund);
    if (input.status === 'requested') this.pushProcessRow(refund);
    return { refund: structuredClone(refund), created: true };
  }

  private pushProcessRow(r: RefundRecord): void {
    this.pushOutbox({
      topic: 'refund.process',
      payload: { refundId: r.id, bookingId: r.bookingId },
      dedupeKey: `refund:${r.idempotencyKey}`,
    });
  }

  async findRefund(id: string) {
    const r = this.refundRows.get(id);
    return r ? structuredClone(r) : null;
  }

  async createRefund(input: NewRefund, extras: RefundCreateExtras = {}) {
    const auditCount = this.audits.length;
    const outboxCount = this.outbox.length;
    try {
      const result = this.insertRefundNow(input);
      if (result.created && extras.audit) {
        this.audit(extras.audit.actorId, extras.audit.build(result.refund));
      }
      return result;
    } catch (err) {
      this.audits.length = auditCount;
      this.outbox.length = outboxCount;
      throw err;
    }
  }

  async listRefundsAdmin(q: RefundListQuery): Promise<RefundListRow[]> {
    const rows = [...this.refundRows.values()]
      .filter((r) => !q.status || r.status === q.status)
      .map((r) => ({ record: structuredClone(r), cursorTs: r.createdAt.toISOString() }))
      .sort(
        (a, b) => b.cursorTs.localeCompare(a.cursorTs) || b.record.id.localeCompare(a.record.id),
      )
      .filter(
        (r) =>
          !q.after ||
          r.cursorTs < q.after.ts ||
          (r.cursorTs === q.after.ts && r.record.id < q.after.id),
      )
      .slice(0, q.limit);
    return rows.map((r) => ({
      ...r,
      bookingCode: this.bookings.get(r.record.bookingId)?.code ?? '',
    }));
  }

  async transitionRefund(id: string, from: readonly RefundRecord['status'][], patch: RefundPatch) {
    const r = this.refundRows.get(id);
    if (!r || !from.includes(r.status)) return null;
    if (patch.status) this.assertRefundCap(r.paymentId, r.id, patch.status, r.amountPaise);
    Object.assign(r, {
      ...(patch.status ? { status: patch.status } : {}),
      ...(patch.providerRefundId ? { providerRefundId: patch.providerRefundId } : {}),
      ...(patch.approvedBy ? { approvedBy: patch.approvedBy } : {}),
      policySnapshot: { ...r.policySnapshot, ...structuredClone(patch.snapshotMerge ?? {}) },
      updatedAt: this.clock(),
    });
    return structuredClone(r);
  }

  async decideRefund(id: string, decision: RefundDecision, audit: AuditBuilder<RefundRecord>) {
    const r = this.refundRows.get(id);
    if (!r) return { ok: false, reason: 'not_found' } as const;
    if (r.status !== 'pending_approval') return { ok: false, reason: 'not_pending' } as const;
    const before = structuredClone(r);
    const auditCount = this.audits.length;
    const outboxCount = this.outbox.length;
    const eventCount = this.events.length;
    try {
      if (decision.kind === 'approve') {
        r.status = 'approved';
        r.approvedBy = decision.actorId;
        r.updatedAt = this.clock();
        this.pushProcessRow(r);
      } else {
        r.status = 'rejected';
        r.policySnapshot = {
          ...r.policySnapshot,
          rejection: {
            reason: decision.reason,
            by: decision.actorId,
            at: this.clock().toISOString(),
          },
        };
        r.updatedAt = this.clock();
        const booking = this.bookings.get(r.bookingId);
        if (booking) {
          this.pushEvent(booking.id, {
            fromStatus: booking.status,
            toStatus: booking.status,
            event: 'refund_rejected',
            actorUserId: decision.actorId,
            actorRole: 'admin',
            reason: decision.reason,
            meta: { refundId: r.id, amountPaise: r.amountPaise },
            idempotencyKey: `refund-rejected:${r.id}`,
            requestId: decision.requestId,
          });
        }
      }
      this.audit(decision.actorId, audit(before, structuredClone(r)));
    } catch (err) {
      Object.assign(r, before);
      this.audits.length = auditCount;
      this.outbox.length = outboxCount;
      this.events.length = eventCount;
      throw err;
    }
    return { ok: true, value: structuredClone(r) } as const;
  }

  async listStuckRefunds(before: Date, limit: number) {
    return [...this.refundRows.values()]
      .filter((r) => r.status === 'processing' && r.updatedAt < before)
      .sort((a, b) => a.updatedAt.getTime() - b.updatedAt.getTime())
      .slice(0, limit)
      .map((r) => structuredClone(r));
  }

  async listStaleOpenRefunds(before: Date, limit: number) {
    return [...this.refundRows.values()]
      .filter((r) => ['requested', 'approved'].includes(r.status) && r.updatedAt < before)
      .sort((a, b) => a.updatedAt.getTime() - b.updatedAt.getTime())
      .slice(0, limit)
      .map((r) => structuredClone(r));
  }

  /** Synchronous check-and-set: two callers can never both win (the conditional UPDATE in Postgres). */
  async claimRefund(id: string, staleBefore: Date) {
    const r = this.refundRows.get(id);
    if (!r) return null;
    const fresh = r.status === 'processing' && r.updatedAt >= staleBefore;
    if (!['requested', 'approved', 'processing'].includes(r.status) || fresh) return null;
    r.status = 'processing';
    r.updatedAt = this.clock();
    return structuredClone(r);
  }

  async listConfirmedWithoutInvoice(since: Date, before: Date, limit: number) {
    return [...this.bookings.values()]
      .filter(
        (b) =>
          b.confirmedAt !== null &&
          b.confirmedAt >= since &&
          b.confirmedAt < before &&
          !['cancelled', 'failed', 'refunded'].includes(b.status) &&
          ![...this.invoiceRows.values()].some((i) => i.bookingId === b.id),
      )
      .sort((a, b) => a.confirmedAt!.getTime() - b.confirmedAt!.getTime())
      .slice(0, limit)
      .map((b) => structuredClone(b));
  }

  async setPaymentRefundStatus(paymentId: string, status: 'refunded' | 'partially_refunded') {
    const p = this.payments.get(paymentId);
    if (!p || !['captured', 'partially_refunded', 'refunded'].includes(p.status)) return null;
    p.status = status;
    return structuredClone(p);
  }

  // ------------------------------------------------------------------ invoices (5c)
  async findInvoice(bookingId: string) {
    const i = [...this.invoiceRows.values()].find((x) => x.bookingId === bookingId);
    return i ? structuredClone(i) : null;
  }

  async issueInvoice(
    bookingId: string,
    fiscalYear: string,
    issuedAt: Date,
    produce: (number: string) => Promise<InvoiceDraft>,
  ) {
    // One chain for every invoice: the counter row lock in Postgres.
    return this.serial('invoice-counter', async () => {
      const existing = await this.findInvoice(bookingId);
      if (existing) return { invoice: existing, created: false };
      const n = (this.invoiceCounters.get(fiscalYear) ?? 0) + 1;
      const number = `TP/${fiscalYear}/${String(n).padStart(6, '0')}`;
      if (this.invoiceFault) {
        const fault = this.invoiceFault;
        this.invoiceFault = null;
        throw fault;
      }
      const draft = await produce(number);
      const invoice: InvoiceRecord = {
        id: randomUUID(),
        bookingId,
        number,
        issuedAt,
        emailedAt: null,
        ...draft,
      };
      this.invoiceCounters.set(fiscalYear, n);
      this.invoiceRows.set(`${++this.invoiceSeq}`, invoice);
      return { invoice: structuredClone(invoice), created: true };
    });
  }

  async markInvoiceEmailed(bookingId: string, at: Date) {
    const i = [...this.invoiceRows.values()].find((x) => x.bookingId === bookingId);
    if (i && !i.emailedAt) i.emailedAt = at;
  }

  // ------------------------------------------------------------------ credit notes (0011)
  async findCreditNote(id: string) {
    const c = this.creditNoteRows.get(id);
    return c ? structuredClone(c) : null;
  }

  async findCreditNoteByRefund(refundId: string) {
    const c = [...this.creditNoteRows.values()].find((x) => x.refundId === refundId);
    return c ? structuredClone(c) : null;
  }

  async listCreditNotes(bookingId: string) {
    return [...this.creditNoteRows.values()]
      .filter((c) => c.bookingId === bookingId)
      .sort(
        (a, b) => a.issuedAt.getTime() - b.issuedAt.getTime() || a.number.localeCompare(b.number),
      )
      .map((c) => structuredClone(c));
  }

  async issueCreditNote(
    input: { invoiceId: string; refundId: string; fiscalYear: string; issuedAt: Date },
    produce: (ctx: CreditNoteIssueContext) => Promise<CreditNoteDraft>,
  ) {
    // One chain for every credit note: the invoice row lock plus the numbering lock in Postgres.
    return this.serial('credit-note-counter', async () => {
      const existing = await this.findCreditNoteByRefund(input.refundId);
      if (existing) return { creditNote: existing, created: false };
      const invoice = [...this.invoiceRows.values()].find((i) => i.id === input.invoiceId);
      const refund = this.refundRows.get(input.refundId);
      if (!invoice || refund?.status !== 'processed' || refund.bookingId !== invoice.bookingId) {
        throw new CreditNoteRefundError();
      }
      const creditedSoFarPaise = [...this.creditNoteRows.values()]
        .filter((c) => c.invoiceId === invoice.id)
        .reduce((sum, c) => sum + c.amountPaise, 0);
      if (creditedSoFarPaise + refund.amountPaise > invoice.taxablePaise + invoice.gstPaise) {
        throw new CreditNoteCapError();
      }
      const n = (this.creditNoteCounters.get(input.fiscalYear) ?? 0) + 1;
      const number = `TPCN/${input.fiscalYear}/${String(n).padStart(6, '0')}`;
      if (this.creditNoteFault) {
        const fault = this.creditNoteFault;
        this.creditNoteFault = null;
        throw fault;
      }
      const draft = await produce({ number, creditedSoFarPaise });
      if (draft.amountPaise !== refund.amountPaise) {
        throw new Error('credit note amount must equal the refund amount');
      }
      const creditNote: CreditNoteRecord = {
        id: randomUUID(),
        invoiceId: invoice.id,
        bookingId: invoice.bookingId,
        refundId: refund.id,
        number,
        issuedAt: input.issuedAt,
        emailedAt: null,
        ...structuredClone(draft),
      };
      this.creditNoteCounters.set(input.fiscalYear, n);
      this.creditNoteRows.set(creditNote.id, creditNote);
      return { creditNote: structuredClone(creditNote), created: true };
    });
  }

  async markCreditNoteEmailed(id: string, at: Date) {
    const c = this.creditNoteRows.get(id);
    if (c && !c.emailedAt) c.emailedAt = at;
  }

  async listRefundsMissingCreditNote(
    since: Date,
    before: Date,
    limit: number,
  ): Promise<RefundMissingCreditNote[]> {
    return [...this.refundRows.values()]
      .filter(
        (r) =>
          r.status === 'processed' &&
          r.updatedAt >= since &&
          r.updatedAt < before &&
          [...this.invoiceRows.values()].some((i) => i.bookingId === r.bookingId) &&
          this.events.some(
            (e) =>
              e.bookingId === r.bookingId &&
              e.event === 'payment_captured' &&
              e.meta['paymentId'] === r.paymentId,
          ) &&
          ![...this.creditNoteRows.values()].some((c) => c.refundId === r.id),
      )
      .sort((a, b) => a.updatedAt.getTime() - b.updatedAt.getTime() || a.id.localeCompare(b.id))
      .slice(0, limit)
      .map((r) => ({ refundId: r.id, bookingId: r.bookingId, processedAt: new Date(r.updatedAt) }));
  }

  // ------------------------------------------------------------------ seller profile (0011)
  async getSellerProfile() {
    return this.sellerRow ? structuredClone(this.sellerRow) : null;
  }

  async saveSellerProfileAudited(
    input: SellerProfileInput,
    actorId: string,
    audit: AuditBuilder<SellerProfileRecord>,
  ) {
    const before = this.sellerRow ? structuredClone(this.sellerRow) : null;
    const row: SellerProfileRecord = {
      ...input,
      updatedBy: actorId,
      updatedAt: this.clock(),
    };
    this.audit(actorId, audit(before, row)); // throws before anything is stored (rollback)
    this.sellerRow = row;
    return structuredClone(row);
  }

  // ------------------------------------------------------------------ reconciliation (5c)
  async startReconRun(windowFrom: Date, windowTo: Date) {
    const run: ReconRunRecord = {
      id: randomUUID(),
      startedAt: this.clock(),
      finishedAt: null,
      windowFrom,
      windowTo,
      checked: 0,
      mismatches: [],
      status: 'running',
    };
    this.reconRuns.push(run);
    return structuredClone(run);
  }

  async finishReconRun(id: string, result: ReconRunFinish) {
    const run = this.reconRuns.find((r) => r.id === id);
    if (!run) throw new Error('reconciliation run not found');
    Object.assign(run, structuredClone(result), { finishedAt: this.clock() });
    return structuredClone(run);
  }

  async listReconRuns(limit: number) {
    // Newest first; the insertion order breaks ties (a frozen test clock gives every run the same timestamp).
    return [...this.reconRuns]
      .reverse()
      .sort((a, b) => b.startedAt.getTime() - a.startedAt.getTime())
      .slice(0, limit)
      .map((r) => structuredClone(r));
  }

  async reconciliationSnapshot(
    window: { from: Date; to: Date },
    orderIds: readonly string[],
    staleBefore: Date,
  ): Promise<ReconSnapshot> {
    const inWindow = (d: Date | null) => !!d && d >= window.from && d < window.to;
    const payments = [...this.payments.values()].filter(
      (p) =>
        inWindow(p.createdAt) || inWindow(p.capturedAt) || orderIds.includes(p.providerOrderId),
    );
    const ids = new Set(payments.map((p) => p.id));
    const bookingIds = new Set(payments.map((p) => p.bookingId));
    return structuredClone({
      payments,
      bookings: [...this.bookings.values()].filter((b) => bookingIds.has(b.id)),
      refunds: [...this.refundRows.values()].filter((r) => ids.has(r.paymentId)),
      staleWebhooks: [...this.webhookEvents.values()].filter(
        (e) => !e.processedAt && e.receivedAt < staleBefore,
      ),
      cancelRefundDue: Object.fromEntries(
        this.events
          .filter((e) => e.event === 'cancel' && bookingIds.has(e.bookingId))
          .map((e) => [e.bookingId, cancelPreviewPaise(e.meta)]),
      ),
    });
  }

  // ------------------------------------------------------------------ outbox
  async enqueueOutbox(drafts: OutboxDraft[]) {
    for (const d of drafts) this.pushOutbox(d);
  }

  async listOutbox(filter?: { topic?: string }) {
    return this.outbox
      .filter((o) => !filter?.topic || o.topic === filter.topic)
      .map((o) => structuredClone(o));
  }

  private dueOutbox(topics: readonly string[]): OutboxRecord[] {
    const now = this.clock();
    return this.outbox
      .filter((o) => !o.processedAt && o.availableAt <= now && topics.includes(o.topic))
      .sort((a, b) => a.availableAt.getTime() - b.availableAt.getTime() || a.id - b.id);
  }

  /** Rows claimed by an in-flight drain are invisible to a concurrent one: the `skip locked` semantics. */
  private readonly claimed = new Set<number>();

  async drainOutbox(
    topics: readonly string[],
    limit: number,
    handler: OutboxHandler,
    backoffMs: (attempts: number) => number,
  ) {
    const rows = this.dueOutbox(topics)
      .filter((o) => !this.claimed.has(o.id))
      .slice(0, limit);
    for (const r of rows) this.claimed.add(r.id);
    let processed = 0;
    let failed = 0;
    try {
      for (const row of rows) {
        try {
          await handler(structuredClone(row));
          row.processedAt = this.clock();
          processed++;
        } catch (err) {
          row.attempts += 1;
          row.lastError = (err instanceof Error ? err.message : String(err)).slice(0, 500);
          row.availableAt = new Date(this.clock().getTime() + backoffMs(row.attempts));
          failed++;
        }
      }
    } finally {
      for (const r of rows) this.claimed.delete(r.id);
    }
    return { processed, failed };
  }

  async outboxStats(topics: readonly string[]): Promise<OutboxStats> {
    const due = this.dueOutbox(topics);
    const oldest = due[0];
    return {
      due: due.length,
      oldestDueSeconds: oldest ? (this.clock().getTime() - oldest.availableAt.getTime()) / 1000 : 0,
    };
  }

  // ------------------------------------------------------------------ webhook events
  async insertWebhookEvent(e: NewWebhookEvent) {
    const existing = this.webhookEvents.get(e.eventId);
    if (existing) return { inserted: false, event: structuredClone(existing) };
    const rec: WebhookEventRecord = {
      ...structuredClone(e),
      signatureOk: true,
      receivedAt: this.clock(),
      processedAt: null,
      attempts: 0,
      lastError: null,
      deadLetteredAt: null,
    };
    this.webhookEvents.set(rec.eventId, rec);
    return { inserted: true, event: structuredClone(rec) };
  }

  async findWebhookEvent(eventId: string) {
    const e = this.webhookEvents.get(eventId);
    return e ? structuredClone(e) : null;
  }

  async listWebhookEvents(q: WebhookListQuery): Promise<WebhookListRow[]> {
    const status = (e: WebhookEventRecord) =>
      q.status === 'dead'
        ? e.deadLetteredAt !== null
        : q.status === 'failed'
          ? !e.processedAt && !e.deadLetteredAt && e.attempts > 0
          : q.status === 'pending'
            ? !e.processedAt && !e.deadLetteredAt && e.attempts === 0
            : true;
    const after = q.after;
    return [...this.webhookEvents.values()]
      .filter(status)
      .map((record): WebhookListRow => ({ record, cursorTs: record.receivedAt.toISOString() }))
      .sort((a, b) =>
        a.cursorTs === b.cursorTs
          ? b.record.eventId.localeCompare(a.record.eventId)
          : b.cursorTs.localeCompare(a.cursorTs),
      )
      .filter(
        ({ record, cursorTs }) =>
          !after ||
          cursorTs < after.ts ||
          (cursorTs === after.ts && record.eventId.localeCompare(after.id) < 0),
      )
      .slice(0, q.limit)
      .map((r) => ({ ...r, record: structuredClone(r.record) }));
  }

  async markWebhookProcessed(eventId: string, note: string | null = null) {
    const e = this.webhookEvents.get(eventId);
    if (!e) return;
    e.processedAt = this.clock();
    e.attempts += 1;
    e.lastError = note;
  }

  async markWebhookFailed(eventId: string, error: string, dead: boolean) {
    const e = this.webhookEvents.get(eventId);
    if (!e) return;
    e.attempts += 1;
    e.lastError = error.slice(0, 500);
    if (dead) e.deadLetteredAt = this.clock();
  }

  async resetWebhookEvent(eventId: string) {
    const e = this.webhookEvents.get(eventId);
    if (!e) return null;
    Object.assign(e, { processedAt: null, deadLetteredAt: null, attempts: 0 });
    return structuredClone(e);
  }

  // ------------------------------------------------------------------ availability
  private notePoolRead(): void {
    if (this.slotLocksHeld > 0) this.poolReadsUnderSlotLock++;
  }

  async findSlotCandidates(q: SlotCandidateQuery): Promise<SlotCandidate[]> {
    this.notePoolRead();
    return this.candidatesRead(q);
  }

  private async candidatesRead(q: SlotCandidateQuery): Promise<SlotCandidate[]> {
    const out: SlotCandidate[] = [];
    for (const p of this.pandits.values()) {
      if (p.status !== 'approved' || !p.specializations.includes(q.specializationSlug)) continue;
      if (q.point) {
        if (p.latitude === null || p.longitude === null) continue;
        const km = haversineKm([p.latitude, p.longitude], [q.point.latitude, q.point.longitude]);
        if (km > p.radiusKm) continue;
      }
      out.push({
        panditId: p.id,
        weekly: structuredClone(p.weekly),
        blockedDates: p.blocked.filter((d) => d >= q.fromDate && d <= q.toDate),
      });
    }
    return out;
  }

  async listHoldingBookings(q: HoldingQuery): Promise<HoldingBooking[]> {
    this.notePoolRead();
    return this.holdingRead(q);
  }

  private async holdingRead(q: HoldingQuery): Promise<HoldingBooking[]> {
    return [...this.bookings.values()]
      .filter(
        (b) =>
          HOLDING.includes(b.status) &&
          b.id !== q.excludeBookingId &&
          b.scheduledFor < q.to &&
          busyEnd(b) > q.from,
      )
      .map((b) => ({
        id: b.id,
        panditId: b.panditId,
        status: b.status,
        pujaTypeId: b.pujaTypeId,
        mode: b.mode,
        city: b.city ? normaliseCity(b.city) : null,
        scheduledFor: b.scheduledFor,
        durationMinutes: b.durationMinutes,
        bufferMinutes: b.bufferMinutes,
        quoteExpiresAt: b.quoteExpiresAt,
      }));
  }

  async findPanditForAssign(panditId: string): Promise<PanditForAssign | null> {
    const p = this.pandits.get(panditId);
    return p ? { id: p.id, status: p.status, fullName: p.fullName } : null;
  }

  async findPanditFirstName(panditId: string) {
    const name = this.pandits.get(panditId)?.fullName?.trim();
    return name ? (name.split(/\s+/)[0] ?? null) : null;
  }

  // ------------------------------------------------------------------ config
  private activePricing() {
    return this.pricingVersions.find((v) => v.isActive)!;
  }

  async getActivePricing(): Promise<PricingConfigSnapshot> {
    this.notePoolRead();
    return this.pricingRead();
  }

  private async pricingRead(): Promise<PricingConfigSnapshot> {
    const a = this.activePricing();
    return structuredClone({
      version: a.version,
      isPlaceholder: a.isPlaceholder,
      data: a.data,
      cityBands: this.cityBands.filter((b) => b.active),
      festivalSurges: this.surges.filter((s) => s.active),
      shubhMuhurats: this.muhurats.filter((m) => m.active),
    });
  }

  async getActivePricingRecord() {
    return structuredClone(this.activePricing());
  }

  async listPricingVersions(limit: number) {
    return structuredClone([...this.pricingVersions].reverse().slice(0, limit));
  }

  async savePricingConfigAudited(
    input: PricingSaveInput<PricingConfigData>,
    actorId: string,
    audit: AuditBuilder<PricingConfigRecord>,
  ) {
    const before = structuredClone(this.activePricing());
    const row: PricingConfigRecord = {
      version: ++this.versionSeq,
      isActive: true,
      isPlaceholder: input.isPlaceholder,
      data: structuredClone(input.data),
      createdBy: actorId,
      createdAt: this.clock(),
      note: input.note,
    };
    const saved = { audits: this.audits.length };
    try {
      this.audit(actorId, audit(before, row));
    } catch (err) {
      this.versionSeq--;
      this.audits.length = saved.audits;
      throw err;
    }
    for (const v of this.pricingVersions) v.isActive = false;
    this.pricingVersions.push(row);
    return structuredClone(row);
  }

  private activeRefund() {
    return this.refundVersions.find((v) => v.isActive)!;
  }

  async getActiveRefundPolicy() {
    return structuredClone(this.activeRefund());
  }

  async listRefundPolicyVersions(limit: number) {
    return structuredClone([...this.refundVersions].reverse().slice(0, limit));
  }

  async saveRefundPolicyAudited(
    input: PricingSaveInput<RefundPolicyData>,
    actorId: string,
    audit: AuditBuilder<RefundPolicyRecord>,
  ) {
    const before = structuredClone(this.activeRefund());
    const row: RefundPolicyRecord = {
      version: Math.max(...this.refundVersions.map((v) => v.version)) + 1,
      isActive: true,
      isPlaceholder: input.isPlaceholder,
      data: structuredClone(input.data),
      createdBy: actorId,
      createdAt: this.clock(),
      note: input.note,
    };
    this.audit(actorId, audit(before, row));
    for (const v of this.refundVersions) v.isActive = false;
    this.refundVersions.push(row);
    return structuredClone(row);
  }

  async listCityBands() {
    return structuredClone(this.cityBands);
  }

  private bandKey = (b: { matchType: string; matchValue: string }) =>
    `${b.matchType}|${b.matchValue}`;

  async createCityBandAudited(
    input: CityBandInput,
    actorId: string,
    audit: AuditBuilder<CityBandRecord>,
  ): Promise<CrudResult<CityBandRecord, 'duplicate'>> {
    const matchValue =
      input.matchType === 'city' ? normaliseCity(input.matchValue) : input.matchValue;
    const row: CityBandRecord = {
      id: randomUUID(),
      matchType: input.matchType,
      matchValue,
      band: input.band,
      multiplierBps: input.multiplierBps,
      active: true,
    };
    if (this.cityBands.some((b) => b.active && this.bandKey(b) === this.bandKey(row))) {
      return { ok: false, reason: 'duplicate' };
    }
    this.audit(actorId, audit(null, row));
    this.cityBands.push(row);
    return { ok: true, value: structuredClone(row) };
  }

  async updateCityBandAudited(
    id: string,
    patch: { band?: CityBandRecord['band']; multiplierBps?: number; active?: boolean },
    actorId: string,
    audit: AuditBuilder<CityBandRecord>,
  ): Promise<CrudResult<CityBandRecord, 'not_found' | 'duplicate'>> {
    const row = this.cityBands.find((b) => b.id === id);
    if (!row) return { ok: false, reason: 'not_found' };
    const before = structuredClone(row);
    const after = {
      ...row,
      ...Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined)),
    };
    if (
      after.active &&
      this.cityBands.some((b) => b.id !== id && b.active && this.bandKey(b) === this.bandKey(after))
    ) {
      return { ok: false, reason: 'duplicate' };
    }
    this.audit(actorId, audit(before, after));
    Object.assign(row, after);
    return { ok: true, value: structuredClone(row) };
  }

  async deleteCityBandAudited(
    id: string,
    actorId: string,
    audit: AuditBuilder<CityBandRecord>,
  ): Promise<CrudResult<CityBandRecord, 'not_found'>> {
    const row = this.cityBands.find((b) => b.id === id);
    if (!row) return { ok: false, reason: 'not_found' };
    this.audit(actorId, audit(structuredClone(row), null));
    this.cityBands = this.cityBands.filter((b) => b.id !== id);
    return { ok: true, value: structuredClone(row) };
  }

  async listFestivalSurges() {
    return structuredClone(this.surges);
  }

  async createFestivalSurgeAudited(
    input: FestivalSurgeInput,
    actorId: string,
    audit: AuditBuilder<FestivalSurgeRecord>,
  ): Promise<CrudResult<FestivalSurgeRecord, 'bad_reference'>> {
    const row: FestivalSurgeRecord = { id: randomUUID(), ...input, active: true };
    this.audit(actorId, audit(null, row));
    this.surges.push(row);
    return { ok: true, value: structuredClone(row) };
  }

  async updateFestivalSurgeAudited(
    id: string,
    patch: Partial<FestivalSurgeInput> & { active?: boolean },
    actorId: string,
    audit: AuditBuilder<FestivalSurgeRecord>,
  ): Promise<CrudResult<FestivalSurgeRecord, 'not_found' | 'bad_reference'>> {
    const row = this.surges.find((s) => s.id === id);
    if (!row) return { ok: false, reason: 'not_found' };
    const after = {
      ...row,
      ...Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined)),
    };
    this.audit(actorId, audit(structuredClone(row), after));
    Object.assign(row, after);
    return { ok: true, value: structuredClone(row) };
  }

  async deleteFestivalSurgeAudited(
    id: string,
    actorId: string,
    audit: AuditBuilder<FestivalSurgeRecord>,
  ): Promise<CrudResult<FestivalSurgeRecord, 'not_found'>> {
    const row = this.surges.find((s) => s.id === id);
    if (!row) return { ok: false, reason: 'not_found' };
    this.audit(actorId, audit(structuredClone(row), null));
    this.surges = this.surges.filter((s) => s.id !== id);
    return { ok: true, value: structuredClone(row) };
  }

  async listShubhMuhurats(pujaTypeId?: string) {
    return structuredClone(this.muhurats.filter((m) => !pujaTypeId || m.pujaTypeId === pujaTypeId));
  }

  async createShubhMuhuratAudited(
    input: ShubhMuhuratInput,
    actorId: string,
    audit: AuditBuilder<ShubhMuhuratRecord>,
  ): Promise<CrudResult<ShubhMuhuratRecord, 'bad_reference'>> {
    const row: ShubhMuhuratRecord = { id: randomUUID(), ...input, active: true };
    this.audit(actorId, audit(null, row));
    this.muhurats.push(row);
    return { ok: true, value: structuredClone(row) };
  }

  async updateShubhMuhuratAudited(
    id: string,
    patch: Partial<Omit<ShubhMuhuratInput, 'pujaTypeId'>> & { active?: boolean },
    actorId: string,
    audit: AuditBuilder<ShubhMuhuratRecord>,
  ): Promise<CrudResult<ShubhMuhuratRecord, 'not_found'>> {
    const row = this.muhurats.find((m) => m.id === id);
    if (!row) return { ok: false, reason: 'not_found' };
    const after = {
      ...row,
      ...Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined)),
    };
    this.audit(actorId, audit(structuredClone(row), after));
    Object.assign(row, after);
    return { ok: true, value: structuredClone(row) };
  }

  async deleteShubhMuhuratAudited(
    id: string,
    actorId: string,
    audit: AuditBuilder<ShubhMuhuratRecord>,
  ): Promise<CrudResult<ShubhMuhuratRecord, 'not_found'>> {
    const row = this.muhurats.find((m) => m.id === id);
    if (!row) return { ok: false, reason: 'not_found' };
    this.audit(actorId, audit(structuredClone(row), null));
    this.muhurats = this.muhurats.filter((m) => m.id !== id);
    return { ok: true, value: structuredClone(row) };
  }
}
