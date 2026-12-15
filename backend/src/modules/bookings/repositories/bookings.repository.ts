import type { BookingMode, BookingStatus } from '../../../db/schema/bookings.js';
import type { PricingConfigData, RefundPolicyData } from '../pricing/config.js';
import type { PricingConfigSnapshot, Quote } from '../pricing/price-quote.js';
import type { CityBandInput, FestivalSurgeInput, ShubhMuhuratInput } from '../pricing/config.js';
import type {
  AdminBookingListQuery,
  BookingEventRecord,
  BookingListQuery,
  BookingListRow,
  BookingPatch,
  BookingRecord,
  CityBandRecord,
  FestivalSurgeRecord,
  ShubhMuhuratRecord,
  CreditNoteDraft,
  CreditNoteIssueContext,
  CreditNoteRecord,
  HoldingBooking,
  InvoiceDraft,
  InvoiceRecord,
  NewBooking,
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
  ReconStatus,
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
} from './records.js';

export const BOOKINGS_REPOSITORY = Symbol('BOOKINGS_REPOSITORY');

/** Builds the audit row from the state read INSIDE the transaction (so `before` is accurate). */
export type AuditBuilder<T> = (before: T | null, after: T | null) => TxAudit;

/** The DB exclusion constraint `bookings_no_pandit_overlap` refused the update (pandit already busy). */
export class PanditOverlapError extends Error {
  constructor() {
    super('pandit has an overlapping active booking');
    this.name = 'PanditOverlapError';
  }
}

/** The SQL cap trigger refused a refund: it would take the total above what the payment captured. */
export class RefundCapError extends Error {
  constructor() {
    super('refunds exceed captured amount');
    this.name = 'RefundCapError';
  }
}

/** The SQL trigger refused a credit note: it would take the credit notes above the invoice total. */
export class CreditNoteCapError extends Error {
  constructor() {
    super('credit notes exceed the invoice total');
    this.name = 'CreditNoteCapError';
  }
}

/** The credit note's refund is not a processed refund of the invoiced booking (the SQL trigger or the repository). */
export class CreditNoteRefundError extends Error {
  constructor() {
    super('credit note needs a processed refund of the invoiced booking');
    this.name = 'CreditNoteRefundError';
  }
}

export class BookingNotFoundError extends Error {
  constructor() {
    super('booking not found');
    this.name = 'BookingNotFoundError';
  }
}

/** Operations available inside a transaction that holds the booking row lock (`for update`). */
export interface BookingTx {
  /** The row as locked at the start of the transaction. */
  readonly booking: BookingRecord;
  findEventByKey(key: string): Promise<BookingEventRecord | null>;
  /** Throws PanditOverlapError when the new pandit/status collides with another active booking. */
  update(patch: BookingPatch): Promise<BookingRecord>;
  insertEvent(event: NewBookingEvent): Promise<BookingEventRecord>;
  enqueue(drafts: OutboxDraft[]): Promise<void>;
  /**
   * Inserts a refund in THIS transaction (so it commits or rolls back with the state change). An existing refund with the
   * same idempotency key is returned untouched (`created: false`). A `requested` refund also enqueues `refund.process`.
   * Throws RefundCapError when the SQL cap trigger refuses it.
   */
  insertRefund(input: NewRefund): Promise<{ refund: RefundRecord; created: boolean }>;
  /** Writes an admin audit row in this same transaction (rolls back with it). */
  audit(actorId: string, audit: TxAudit): Promise<void>;
  /** The booking's money as seen INSIDE this transaction (after the row lock), so it cannot be stale. */
  paymentSummary(): Promise<PaymentSummary>;
}

/**
 * The repository reads the slot rules need. `createBooking` hands the guard a version bound to its OWN transaction, so
 * nothing queries the shared pool while a connection is parked on the slot-day advisory lock (pool starvation).
 */
export type SlotReads = Pick<
  BookingsRepository,
  'getActivePricing' | 'findSlotCandidates' | 'listHoldingBookings'
>;

export interface CreateBookingInput {
  booking: NewBooking;
  actor: { userId: string | null; role: 'customer' | 'admin' | 'system' };
  requestId: string | null;
  idempotencyKey: string | null;
  /** Serialises concurrent creates for the same slot day (an advisory lock in Postgres). */
  lockKey: string;
}

export type CreateBookingResult =
  { ok: true; booking: BookingRecord } | { ok: false; reason: 'slot_unavailable' | 'code_taken' };

export interface SlotCandidateQuery {
  specializationSlug: string;
  /** null for online bookings (no radius check). */
  point: { latitude: number; longitude: number } | null;
  /** IST date range [fromDate, toDate] for the blocked-date lookup. */
  fromDate: string;
  toDate: string;
}

export interface HoldingQuery {
  from: Date;
  to: Date;
  excludeBookingId?: string;
}

export interface PaymentCaptureInput {
  providerPaymentId: string;
  method: string | null;
  capturedAt: Date;
  raw: Record<string, unknown>;
}

export interface PaymentFailureInput {
  providerPaymentId: string | null;
  method: string | null;
  code: string | null;
  reason: string | null;
}

export interface PaymentAuthorizedInput {
  providerPaymentId: string;
  method: string | null;
}

/** What a webhook says about a refund, applied to the matching `refunds` row (5c owns the business flow). */
export type ProviderRefundOutcome = 'processed' | 'failed';

/** Return value of an outbox handler: the row is finished. Throw to retry later with backoff. */
export type OutboxHandler = (row: OutboxRecord) => Promise<void>;

export interface NewPayment {
  bookingId: string;
  provider: 'razorpay' | 'fake';
  providerOrderId: string;
  amountPaise: number;
}

export type RefundDecision =
  | { kind: 'approve'; actorId: string }
  | { kind: 'reject'; actorId: string; reason: string; requestId: string | null };

export interface RefundCreateExtras {
  /** Admin audit row, committed in the same transaction as the refund (only when the refund was created). */
  audit?: { actorId: string; build: (refund: RefundRecord) => TxAudit };
}

export interface ReconRunFinish {
  checked: number;
  mismatches: ReconMismatch[];
  status: Exclude<ReconStatus, 'running'>;
}

export interface PricingSaveInput<D> {
  data: D;
  isPlaceholder: boolean;
  note: string | null;
}

export type CrudResult<T, R extends string> = { ok: true; value: T } | { ok: false; reason: R };

export interface BookingsRepository {
  // ------------------------------------------------------------ bookings
  /**
   * Inserts the booking directly in `payment_pending` with its `create` and `request_payment` events and the
   * `booking.expire-quote` timer in the outbox (all in one transaction), after `guard()` confirmed capacity while
   * holding the slot-day lock. The guard must read ONLY through the `reads` it is given.
   */
  createBooking(
    input: CreateBookingInput,
    guard: (reads: SlotReads) => Promise<boolean>,
  ): Promise<CreateBookingResult>;
  findById(id: string): Promise<BookingRecord | null>;
  findOwned(customerId: string, id: string): Promise<BookingRecord | null>;
  listForCustomer(customerId: string, query: BookingListQuery): Promise<BookingListRow[]>;
  adminList(query: AdminBookingListQuery): Promise<BookingListRow[]>;
  listEvents(bookingId: string): Promise<BookingEventRecord[]>;
  /** Runs `fn` with the booking row locked. Throws BookingNotFoundError for an unknown id. */
  withBookingLock<T>(bookingId: string, fn: (tx: BookingTx) => Promise<T>): Promise<T>;
  /** Re-prices a booking that is still payment_pending (null otherwise). Closes any stale open payment. */
  repriceBooking(
    bookingId: string,
    quote: Quote,
    configVersion: number,
    quoteExpiresAt: Date,
  ): Promise<BookingRecord | null>;

  // ------------------------------------------------------------ payments / refunds
  findOpenPayment(bookingId: string): Promise<PaymentRecord | null>;
  /** Creates the open payment, or returns the existing open one (created: false). */
  createPayment(input: NewPayment): Promise<{ payment: PaymentRecord; created: boolean }>;
  findPayment(id: string): Promise<PaymentRecord | null>;
  findPaymentByOrderId(orderId: string): Promise<PaymentRecord | null>;
  listPayments(bookingId: string): Promise<PaymentRecord[]>;
  findPaymentByProviderPaymentId(providerPaymentId: string): Promise<PaymentRecord | null>;
  /**
   * `changed: false` when it was already captured (idempotent). Null when the payment is not capturable.
   * A payment already marked `failed` IS capturable: a customer can retry inside the same Razorpay order, and
   * `captured` can arrive after `failed` (out-of-order delivery).
   */
  markPaymentCaptured(
    paymentId: string,
    input: PaymentCaptureInput,
  ): Promise<{ payment: PaymentRecord; changed: boolean } | null>;
  /** created -> authorized only (never undoes a capture, never revives a failed row). Null when not applicable. */
  markPaymentAuthorized(
    paymentId: string,
    input: PaymentAuthorizedInput,
  ): Promise<{ payment: PaymentRecord; changed: boolean } | null>;
  /** created/authorized/failed -> failed. Null (nothing changed) when the payment was already captured. */
  markPaymentFailed(
    paymentId: string,
    input: PaymentFailureInput,
  ): Promise<{ payment: PaymentRecord; changed: boolean } | null>;
  paymentSummary(bookingId: string): Promise<PaymentSummary>;
  listRefunds(bookingId: string): Promise<RefundRecord[]>;
  findRefund(id: string): Promise<RefundRecord | null>;
  /** Creates a refund (+ the `refund.process` outbox row when `requested`), or returns the one with that key. */
  createRefund(
    input: NewRefund,
    extras?: RefundCreateExtras,
  ): Promise<{ refund: RefundRecord; created: boolean }>;
  /** Admin queue, newest first. */
  listRefundsAdmin(query: RefundListQuery): Promise<RefundListRow[]>;
  /**
   * Compare-and-set on the refund: applies `patch` only while the status is one of `from`; null when it was not.
   * Throws RefundCapError when moving to a status that counts against the cap would exceed it.
   */
  transitionRefund(
    id: string,
    from: readonly RefundRecord['status'][],
    patch: RefundPatch,
  ): Promise<RefundRecord | null>;
  /**
   * Approve or reject a `pending_approval` refund, with the admin audit row in the same transaction. Approving also
   * enqueues `refund.process`; rejecting appends a `refund_rejected` event to the booking's trail.
   */
  decideRefund(
    id: string,
    decision: RefundDecision,
    audit: AuditBuilder<RefundRecord>,
  ): Promise<CrudResult<RefundRecord, 'not_found' | 'not_pending'>>;
  /** Refunds in `processing` untouched since `before` (poll / retry candidates), oldest first. */
  listStuckRefunds(before: Date, limit: number): Promise<RefundRecord[]>;
  /** Refunds still `requested` / `approved` untouched since `before`: their queue job may have been lost. Oldest first. */
  listStaleOpenRefunds(before: Date, limit: number): Promise<RefundRecord[]>;
  /**
   * Exclusive claim for execution: `requested` / `approved` -> `processing`, or a `processing` row untouched since
   * `staleBefore` (a crashed or abandoned attempt) -> `processing` again. Null when someone else holds a fresh claim, so
   * two callers (job retry, stuck poll) never both call the gateway.
   */
  claimRefund(id: string, staleBefore: Date): Promise<RefundRecord | null>;
  /**
   * Confirmed bookings (`confirmed_at` in [since, before)) with no invoice yet and not cancelled/failed/refunded, oldest
   * first: candidates for a lost `invoice.generate` job.
   */
  listConfirmedWithoutInvoice(since: Date, before: Date, limit: number): Promise<BookingRecord[]>;
  /** Sets a captured payment to refunded / partially_refunded (never touches other statuses). */
  setPaymentRefundStatus(
    paymentId: string,
    status: 'refunded' | 'partially_refunded',
  ): Promise<PaymentRecord | null>;
  /**
   * Applies a provider refund outcome to the refund row with that provider id, if it exists. `processed` wins over
   * `failed` (out-of-order). Null when there is no such row (5c may not have stored the id yet).
   */
  applyProviderRefundOutcome(
    providerRefundId: string,
    outcome: ProviderRefundOutcome,
  ): Promise<{ refund: RefundRecord; changed: boolean } | null>;

  // ------------------------------------------------------------ outbox
  enqueueOutbox(drafts: OutboxDraft[]): Promise<void>;
  listOutbox(filter?: { topic?: string }): Promise<OutboxRecord[]>;
  /**
   * Takes up to `limit` due rows (`processed_at is null and available_at <= now()`) of `topics` with
   * `for update skip locked`, so concurrent drainers never get the same row. Each row is passed to `handler`;
   * success stamps `processed_at`, a throw records `attempts` + `last_error` and pushes `available_at` out by
   * `backoffMs(attempts)`. Rows of other topics are never touched. Returns how many rows were handled and failed.
   */
  drainOutbox(
    topics: readonly string[],
    limit: number,
    handler: OutboxHandler,
    backoffMs: (attempts: number) => number,
  ): Promise<{ processed: number; failed: number }>;
  outboxStats(topics: readonly string[]): Promise<OutboxStats>;

  // ------------------------------------------------------------ invoices (5c)
  findInvoice(bookingId: string): Promise<InvoiceRecord | null>;
  /**
   * Issues the booking's invoice exactly once. In ONE transaction: return the existing invoice if there is one
   * (`created: false`, no number consumed); otherwise take the per-fiscal-year counter, call `produce(number)` (renders
   * and stores the PDF) and insert the row. If `produce` throws, everything rolls back and the number is not used,
   * so numbers stay gapless.
   */
  issueInvoice(
    bookingId: string,
    fiscalYear: string,
    issuedAt: Date,
    produce: (number: string) => Promise<InvoiceDraft>,
  ): Promise<{ invoice: InvoiceRecord; created: boolean }>;
  markInvoiceEmailed(bookingId: string, at: Date): Promise<void>;

  // ------------------------------------------------------------ credit notes (0011)
  findCreditNote(id: string): Promise<CreditNoteRecord | null>;
  findCreditNoteByRefund(refundId: string): Promise<CreditNoteRecord | null>;
  /** The booking's credit notes, oldest first. */
  listCreditNotes(bookingId: string): Promise<CreditNoteRecord[]>;
  /**
   * Issues the credit note of a processed refund exactly once. In ONE transaction (invoice row locked, then the
   * per-fiscal-year numbering lock): return the existing note of that refund (`created: false`, no number consumed);
   * otherwise take the per-FY credit note counter, call `produce({ number, creditedSoFarPaise })` (computes the split,
   * renders and stores the PDF) and insert the row. If `produce` throws everything rolls back and the number is not
   * used, so numbers stay gapless. Throws CreditNoteCapError when the sum of the invoice's credit notes would exceed
   * its total, CreditNoteRefundError when the refund is not a processed refund of the invoice's booking.
   */
  issueCreditNote(
    input: { invoiceId: string; refundId: string; fiscalYear: string; issuedAt: Date },
    produce: (ctx: CreditNoteIssueContext) => Promise<CreditNoteDraft>,
  ): Promise<{ creditNote: CreditNoteRecord; created: boolean }>;
  markCreditNoteEmailed(id: string, at: Date): Promise<void>;
  /**
   * Refunds `processed` (updated in [since, before)) of a booking that has an invoice, where the refund is of the payment
   * that confirmed the booking and no credit note exists yet. Oldest first. Candidates for a lost `credit_note.generate`
   * job and for the reconciliation flag.
   */
  listRefundsMissingCreditNote(
    since: Date,
    before: Date,
    limit: number,
  ): Promise<RefundMissingCreditNote[]>;

  // ------------------------------------------------------------ seller profile (0011)
  /** The singleton row, or null while the seller has never been saved. */
  getSellerProfile(): Promise<SellerProfileRecord | null>;
  /** Upserts the singleton with the audit row in the same transaction. */
  saveSellerProfileAudited(
    input: SellerProfileInput,
    actorId: string,
    audit: AuditBuilder<SellerProfileRecord>,
  ): Promise<SellerProfileRecord>;

  // ------------------------------------------------------------ reconciliation (5c)
  startReconRun(windowFrom: Date, windowTo: Date): Promise<ReconRunRecord>;
  finishReconRun(id: string, result: ReconRunFinish): Promise<ReconRunRecord>;
  listReconRuns(limit: number): Promise<ReconRunRecord[]>;
  /**
   * Our side of the comparison: payments created or captured in the window or whose order id is in `orderIds`, their
   * bookings, refunds of those payments, and webhook events received before `staleBefore` and still unprocessed.
   */
  reconciliationSnapshot(
    window: { from: Date; to: Date },
    orderIds: readonly string[],
    staleBefore: Date,
  ): Promise<ReconSnapshot>;

  // ------------------------------------------------------------ webhook events (5b)
  /** Inserts the event, or reports `inserted: false` with the existing row (duplicate delivery). */
  insertWebhookEvent(
    event: NewWebhookEvent,
  ): Promise<{ inserted: boolean; event: WebhookEventRecord }>;
  findWebhookEvent(eventId: string): Promise<WebhookEventRecord | null>;
  listWebhookEvents(query: WebhookListQuery): Promise<WebhookListRow[]>;
  markWebhookProcessed(eventId: string, note?: string | null): Promise<void>;
  /** Counts an attempt and stores the error; `dead` also stamps `dead_lettered_at`. */
  markWebhookFailed(eventId: string, error: string, dead: boolean): Promise<void>;
  /** Clears the dead-letter and processed stamps and the attempt count so the event can run again. */
  resetWebhookEvent(eventId: string): Promise<WebhookEventRecord | null>;

  // ------------------------------------------------------------ availability (reads)
  findSlotCandidates(query: SlotCandidateQuery): Promise<SlotCandidate[]>;
  listHoldingBookings(query: HoldingQuery): Promise<HoldingBooking[]>;
  findPanditForAssign(panditId: string): Promise<PanditForAssign | null>;
  /** First name only, for the customer's booking page. */
  findPanditFirstName(panditId: string): Promise<string | null>;

  // ------------------------------------------------------------ pricing + policy config
  getActivePricing(): Promise<PricingConfigSnapshot>;
  getActivePricingRecord(): Promise<PricingConfigRecord>;
  listPricingVersions(limit: number): Promise<PricingConfigRecord[]>;
  /** New version, activated (the previous active row is deactivated) in one transaction, with the audit row. */
  savePricingConfigAudited(
    input: PricingSaveInput<PricingConfigData>,
    actorId: string,
    audit: AuditBuilder<PricingConfigRecord>,
  ): Promise<PricingConfigRecord>;
  getActiveRefundPolicy(): Promise<RefundPolicyRecord>;
  listRefundPolicyVersions(limit: number): Promise<RefundPolicyRecord[]>;
  saveRefundPolicyAudited(
    input: PricingSaveInput<RefundPolicyData>,
    actorId: string,
    audit: AuditBuilder<RefundPolicyRecord>,
  ): Promise<RefundPolicyRecord>;

  listCityBands(): Promise<CityBandRecord[]>;
  createCityBandAudited(
    input: CityBandInput,
    actorId: string,
    audit: AuditBuilder<CityBandRecord>,
  ): Promise<CrudResult<CityBandRecord, 'duplicate'>>;
  updateCityBandAudited(
    id: string,
    patch: { band?: CityBandRecord['band']; multiplierBps?: number; active?: boolean },
    actorId: string,
    audit: AuditBuilder<CityBandRecord>,
  ): Promise<CrudResult<CityBandRecord, 'not_found' | 'duplicate'>>;
  deleteCityBandAudited(
    id: string,
    actorId: string,
    audit: AuditBuilder<CityBandRecord>,
  ): Promise<CrudResult<CityBandRecord, 'not_found'>>;

  listFestivalSurges(): Promise<FestivalSurgeRecord[]>;
  createFestivalSurgeAudited(
    input: FestivalSurgeInput,
    actorId: string,
    audit: AuditBuilder<FestivalSurgeRecord>,
  ): Promise<CrudResult<FestivalSurgeRecord, 'bad_reference'>>;
  updateFestivalSurgeAudited(
    id: string,
    patch: Partial<FestivalSurgeInput> & { active?: boolean },
    actorId: string,
    audit: AuditBuilder<FestivalSurgeRecord>,
  ): Promise<CrudResult<FestivalSurgeRecord, 'not_found' | 'bad_reference'>>;
  deleteFestivalSurgeAudited(
    id: string,
    actorId: string,
    audit: AuditBuilder<FestivalSurgeRecord>,
  ): Promise<CrudResult<FestivalSurgeRecord, 'not_found'>>;

  listShubhMuhurats(pujaTypeId?: string): Promise<ShubhMuhuratRecord[]>;
  createShubhMuhuratAudited(
    input: ShubhMuhuratInput,
    actorId: string,
    audit: AuditBuilder<ShubhMuhuratRecord>,
  ): Promise<CrudResult<ShubhMuhuratRecord, 'bad_reference'>>;
  updateShubhMuhuratAudited(
    id: string,
    patch: Partial<Omit<ShubhMuhuratInput, 'pujaTypeId'>> & { active?: boolean },
    actorId: string,
    audit: AuditBuilder<ShubhMuhuratRecord>,
  ): Promise<CrudResult<ShubhMuhuratRecord, 'not_found'>>;
  deleteShubhMuhuratAudited(
    id: string,
    actorId: string,
    audit: AuditBuilder<ShubhMuhuratRecord>,
  ): Promise<CrudResult<ShubhMuhuratRecord, 'not_found'>>;
}

export type { BookingMode, BookingStatus };
