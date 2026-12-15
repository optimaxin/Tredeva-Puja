import type {
  ActorRole,
  BookingMode,
  BookingStatus,
  BookingTier,
  CancelledBy,
  CityBandMatchType,
  CityBandName,
  PaymentProviderName,
  PaymentStatus,
  RefundStatus,
  SellerSnapshot,
} from '../../../db/schema/bookings.js';
import type { PricingConfigData, RefundPolicyData } from '../pricing/config.js';
import type { Quote } from '../pricing/price-quote.js';

export type { TxAudit } from '../../pandits/repositories/records.js';

/** A booking as stored. The address snapshot is still an AES-GCM envelope here. */
export interface BookingRecord {
  id: string;
  code: string;
  customerId: string;
  pujaTypeId: string;
  mode: BookingMode;
  status: BookingStatus;
  scheduledFor: Date;
  durationMinutes: number;
  bufferMinutes: number;
  addressId: string | null;
  addressSnapshotEnc: string | null;
  city: string | null;
  state: string | null;
  pincode: string | null;
  latitude: number | null;
  longitude: number | null;
  familyMemberId: string | null;
  sankalpName: string | null;
  gotra: string | null;
  language: string;
  tier: BookingTier;
  notes: string | null;
  quote: Quote;
  totalPaise: number;
  configVersion: number;
  quoteExpiresAt: Date | null;
  panditId: string | null;
  cancelledBy: CancelledBy | null;
  cancelReason: string | null;
  confirmedAt: Date | null;
  completedAt: Date | null;
  cancelledAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export type NewBooking = Omit<
  BookingRecord,
  | 'id'
  | 'status'
  | 'panditId'
  | 'cancelledBy'
  | 'cancelReason'
  | 'confirmedAt'
  | 'completedAt'
  | 'cancelledAt'
  | 'createdAt'
  | 'updatedAt'
>;

/** The columns a transition may change. The status itself only ever changes through BookingTransitions. */
export interface BookingPatch {
  status?: BookingStatus;
  confirmedAt?: Date;
  completedAt?: Date;
  cancelledAt?: Date;
  cancelledBy?: CancelledBy;
  cancelReason?: string | null;
  panditId?: string | null;
  quoteExpiresAt?: Date | null;
}

export interface BookingEventRecord {
  id: number;
  bookingId: string;
  fromStatus: BookingStatus | null;
  toStatus: BookingStatus;
  event: string;
  actorUserId: string | null;
  actorRole: ActorRole;
  reason: string | null;
  meta: Record<string, unknown>;
  idempotencyKey: string | null;
  requestId: string | null;
  createdAt: Date;
}

export type NewBookingEvent = Omit<BookingEventRecord, 'id' | 'bookingId' | 'createdAt'>;

export interface OutboxDraft {
  topic: string;
  payload: Record<string, unknown>;
  /** Re-enqueuing the same (topic, dedupeKey) is a no-op. */
  dedupeKey?: string;
  /** Delayed jobs (timers) use this instead of setTimeout. */
  availableAt?: Date;
}

export interface OutboxRecord extends Omit<OutboxDraft, 'availableAt'> {
  id: number;
  availableAt: Date;
  createdAt: Date;
  processedAt: Date | null;
  attempts: number;
  lastError: string | null;
}

/** A provider webhook as stored (payload already minimised, see webhook-payload.ts). */
export interface WebhookEventRecord {
  eventId: string;
  provider: PaymentProviderName;
  eventType: string;
  payload: Record<string, unknown>;
  signatureOk: boolean;
  receivedAt: Date;
  processedAt: Date | null;
  attempts: number;
  lastError: string | null;
  deadLetteredAt: Date | null;
}

export interface NewWebhookEvent {
  eventId: string;
  provider: PaymentProviderName;
  eventType: string;
  payload: Record<string, unknown>;
}

/** pending = not tried yet, failed = tried and still failing, dead = out of retries (an admin can replay). */
export type WebhookStatus = 'pending' | 'failed' | 'dead';

export interface WebhookListQuery {
  status?: WebhookStatus;
  after?: { ts: string; id: string };
  limit: number;
}

export interface WebhookListRow {
  record: WebhookEventRecord;
  cursorTs: string;
}

export interface OutboxStats {
  /** Due, unprocessed rows of the topics this process handles. */
  due: number;
  /** Age in seconds of the oldest due row (0 when none). */
  oldestDueSeconds: number;
}

export interface PaymentRecord {
  id: string;
  bookingId: string;
  provider: PaymentProviderName;
  providerOrderId: string;
  providerPaymentId: string | null;
  amountPaise: number;
  currency: 'INR';
  status: PaymentStatus;
  method: string | null;
  failureCode: string | null;
  failureReason: string | null;
  capturedAt: Date | null;
  raw: Record<string, unknown>;
  createdAt: Date;
}

export interface RefundRecord {
  id: string;
  paymentId: string;
  bookingId: string;
  amountPaise: number;
  reason: string | null;
  status: RefundStatus;
  providerRefundId: string | null;
  /** The policy decision at the moment the refund was created (never recomputed), plus failure/rejection notes. */
  policySnapshot: Record<string, unknown>;
  requestedBy: string | null;
  approvedBy: string | null;
  idempotencyKey: string;
  createdAt: Date;
  updatedAt: Date;
}

/** A refund to create. `requested` goes straight to execution, `pending_approval` waits for `bookings.refund`. */
export interface NewRefund {
  paymentId: string;
  bookingId: string;
  amountPaise: number;
  reason: string | null;
  status: Extract<RefundStatus, 'requested' | 'pending_approval'>;
  policySnapshot: Record<string, unknown>;
  requestedBy: string | null;
  /** Unique per cause: `cancel:<bookingId>`, `duplicate:<paymentId>`, `slot_lost:<bookingId>`, `manual:<uuid>`. */
  idempotencyKey: string;
}

export interface RefundPatch {
  status?: RefundStatus;
  providerRefundId?: string;
  approvedBy?: string;
  /** Merged into the stored snapshot (keys are added or replaced, nothing is removed). */
  snapshotMerge?: Record<string, unknown>;
}

export interface RefundListQuery {
  status?: RefundStatus;
  after?: { ts: string; id: string };
  limit: number;
}

export interface RefundListRow {
  record: RefundRecord;
  bookingCode: string;
  cursorTs: string;
}

export interface InvoiceRecord {
  id: string;
  bookingId: string;
  number: string;
  storageKey: string;
  taxablePaise: number;
  gstPaise: number;
  cgstPaise: number;
  sgstPaise: number;
  igstPaise: number;
  issuedAt: Date;
  emailedAt: Date | null;
  /** The seller as printed on this invoice; null for invoices issued before 0011. */
  sellerSnapshot: SellerSnapshot | null;
}

/** What the invoice job produces once it knows the number (the PDF is rendered and stored with it). */
export interface InvoiceDraft {
  storageKey: string;
  taxablePaise: number;
  gstPaise: number;
  cgstPaise: number;
  sgstPaise: number;
  igstPaise: number;
  sellerSnapshot: SellerSnapshot;
}

export type { SellerSnapshot };

/** The singleton seller of record (`seller_profile`, id = 1). */
export interface SellerProfileRecord extends SellerSnapshot {
  updatedBy: string | null;
  updatedAt: Date;
}

export type SellerProfileInput = SellerSnapshot;

/** A GST credit note: one per processed refund of an invoiced booking (migration 0011). */
export interface CreditNoteRecord {
  id: string;
  invoiceId: string;
  /** The invoiced booking (through the invoice). */
  bookingId: string;
  refundId: string;
  number: string;
  /** The refund amount, taxable + gst (the total the customer paid, GST included). */
  amountPaise: number;
  taxablePaise: number;
  gstPaise: number;
  cgstPaise: number;
  sgstPaise: number;
  igstPaise: number;
  supply: 'intra' | 'inter';
  storageKey: string;
  sellerSnapshot: SellerSnapshot;
  issuedAt: Date;
  emailedAt: Date | null;
}

/** What the credit-note job produces once it knows the number (the PDF is rendered and stored with it). */
export type CreditNoteDraft = Omit<
  CreditNoteRecord,
  'id' | 'invoiceId' | 'bookingId' | 'refundId' | 'number' | 'issuedAt' | 'emailedAt'
>;

/** What `issueCreditNote` tells the producer, read under the numbering lock. */
export interface CreditNoteIssueContext {
  number: string;
  /** Sum of the amounts of the invoice's earlier credit notes (the cumulative split starts here). */
  creditedSoFarPaise: number;
}

/** A processed refund of an invoiced booking that has no credit note yet (sweep and reconciliation candidates). */
export interface RefundMissingCreditNote {
  refundId: string;
  bookingId: string;
  processedAt: Date;
}

export type ReconKind =
  | 'captured_at_provider_not_in_db'
  | 'db_captured_not_at_provider'
  | 'amount_mismatch'
  | 'booking_not_confirmed_but_paid'
  | 'refund_state_mismatch'
  | 'cancelled_paid_no_refund'
  | 'credit_note_missing'
  | 'webhook_unprocessed_over_10m';

export interface ReconMismatch {
  kind: ReconKind;
  bookingId: string | null;
  paymentId: string | null;
  refundId: string | null;
  providerId: string | null;
  /** Small, non-sensitive facts that explain the drift (ids, statuses, amounts). */
  detail: Record<string, string | number | boolean | null>;
}

export type ReconStatus = 'running' | 'ok' | 'mismatches' | 'failed';

export interface ReconRunRecord {
  id: string;
  startedAt: Date;
  finishedAt: Date | null;
  windowFrom: Date;
  windowTo: Date;
  checked: number;
  mismatches: ReconMismatch[];
  status: ReconStatus;
}

/** What the reconciliation job reads from our side (the provider side comes from the gateway). */
export interface ReconSnapshot {
  payments: PaymentRecord[];
  bookings: BookingRecord[];
  refunds: RefundRecord[];
  staleWebhooks: WebhookEventRecord[];
  /** Per cancelled booking: what the policy said to refund when it was cancelled (the `cancel` event's `refundPreview`). */
  cancelRefundDue: Record<string, number>;
}

export interface PricingConfigRecord {
  version: number;
  isActive: boolean;
  isPlaceholder: boolean;
  data: PricingConfigData;
  createdBy: string | null;
  createdAt: Date;
  note: string | null;
}

export interface RefundPolicyRecord {
  version: number;
  isActive: boolean;
  isPlaceholder: boolean;
  data: RefundPolicyData;
  createdBy: string | null;
  createdAt: Date;
  note: string | null;
}

export interface CityBandRecord {
  id: string;
  matchType: CityBandMatchType;
  matchValue: string;
  band: CityBandName;
  multiplierBps: number;
  active: boolean;
}

export interface FestivalSurgeRecord {
  id: string;
  name: string;
  startsOn: string;
  endsOn: string;
  multiplierBps: number;
  pujaTypeId: string | null;
  categoryId: string | null;
  active: boolean;
}

export interface ShubhMuhuratRecord {
  id: string;
  pujaTypeId: string;
  nameEn: string;
  nameHi: string | null;
  /** ISO instants */
  startsAt: string;
  endsAt: string;
  premiumBps: number;
  active: boolean;
}

export interface WeeklyWindow {
  weekday: number;
  /** HH:MM */
  start: string;
  end: string;
}

/** An approved pandit who could serve a puja at an address (specialization + radius already checked). */
export interface SlotCandidate {
  panditId: string;
  weekly: WeeklyWindow[];
  /** YYYY-MM-DD, only the dates inside the queried range. */
  blockedDates: string[];
}

/** A booking that holds capacity during [scheduledFor, scheduledFor + duration + buffer). */
export interface HoldingBooking {
  id: string;
  panditId: string | null;
  status: BookingStatus;
  pujaTypeId: string;
  mode: BookingMode;
  /** Normalised city, null for online bookings without an address. */
  city: string | null;
  scheduledFor: Date;
  durationMinutes: number;
  bufferMinutes: number;
  quoteExpiresAt: Date | null;
}

export interface PanditForAssign {
  id: string;
  status: string;
  fullName: string | null;
}

export interface PaymentSummary {
  /** The captured payment, if any. */
  paymentId: string | null;
  capturedPaise: number;
  refundedPaise: number;
}

export interface BookingListQuery {
  status?: BookingStatus;
  /** Keyset position: (createdAt, id) of the last row of the previous page. */
  after?: { ts: string; id: string };
  /** Rows to return (the service asks for limit + 1). */
  limit: number;
}

export interface AdminBookingListQuery extends BookingListQuery {
  /** Booking code prefix (case-insensitive). */
  q?: string;
  /** scheduledFor range, inclusive start, exclusive end. */
  from?: Date;
  to?: Date;
}

export interface BookingListRow {
  record: BookingRecord;
  /** Full precision sort key for the cursor (ISO). */
  cursorTs: string;
}
