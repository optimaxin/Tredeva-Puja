import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import * as Sentry from '@sentry/node';
import { ENV } from '../../../config/config.module.js';
import type { Env } from '../../../config/env.schema.js';
import { MetricsService } from '../../../metrics/metrics.service.js';
import { storageNotConfigured } from '../../pandits/storage/private-file-storage.js';
import {
  CATALOG_REPOSITORY,
  type CatalogRepository,
} from '../../catalog/repositories/catalog.repository.js';
import {
  ADDRESSES_REPOSITORY,
  type AddressesRepository,
} from '../../users/repositories/addresses.repository.js';
import {
  USERS_REPOSITORY,
  type UsersRepository,
} from '../../users/repositories/users.repository.js';
import { BOOKING_CLOCK, systemClock, type Clock } from '../clock.js';
import { CREDIT_NOTE_MISSING_MINUTES, CREDIT_NOTE_SWEEP_WINDOW_DAYS } from '../constants.js';
import { bookingNotFound, creditNoteNotAvailable } from '../errors.js';
import { splitCredit } from '../invoices/gst.js';
import { renderInvoicePdf } from '../invoices/invoice-pdf.js';
import { INVOICE_STORAGE, type InvoiceStorage } from '../invoices/invoice-storage.js';
import { customerStateOf, UNKNOWN_PLACE_OF_SUPPLY } from '../invoices/place-of-supply.js';
import { fiscalYear } from '../ist.js';
import {
  BOOKINGS_REPOSITORY,
  CreditNoteCapError,
  CreditNoteRefundError,
  type BookingsRepository,
} from '../repositories/bookings.repository.js';
import type {
  BookingRecord,
  CreditNoteRecord,
  InvoiceRecord,
  RefundRecord,
  SellerSnapshot,
} from '../repositories/records.js';
import { SellerProfileService } from '../seller/seller-profile.service.js';
import { CREDIT_NOTE_EMAIL, CREDIT_NOTE_GENERATE } from './credit-note-outbox.js';

/** `deferred` = the seller details are not configured (nothing issued, no number used, the sweep retries). */
export type CreditNoteOutcome = 'created' | 'exists' | 'skipped' | 'deferred';

/**
 * GST credit notes: one per refund that reached `processed` on an invoiced booking (the `credit_note.generate` job).
 * Idempotent: a refund has at most one credit note and re-running never takes a second number (the repository allocates the
 * number and inserts the row in one transaction, and gives the number back if rendering or storing fails).
 *
 * The tax split is proportional to the refund against the invoice total (`splitCredit`, cumulative half-up) and follows the
 * ORIGINAL invoice's own CGST+SGST / IGST decision, read from what the invoice stored. The seller is the one printed on
 * the invoice (its snapshot); an invoice from before 0011 has none, then the configured seller is used.
 * Only refunds of the payment that CONFIRMED the booking qualify: a duplicate-payment refund returns money that bought nothing
 * and the invoice stays valid.
 */
@Injectable()
export class CreditNoteService {
  private readonly logger = new Logger('CreditNotes');
  private readonly clock: Clock;

  constructor(
    @Inject(BOOKINGS_REPOSITORY) private readonly repo: BookingsRepository,
    @Inject(INVOICE_STORAGE) private readonly storage: InvoiceStorage,
    @Inject(USERS_REPOSITORY) private readonly users: UsersRepository,
    @Inject(ADDRESSES_REPOSITORY) private readonly addresses: AddressesRepository,
    @Inject(CATALOG_REPOSITORY) private readonly catalog: CatalogRepository,
    @Inject(ENV) private readonly env: Env,
    private readonly sellers: SellerProfileService,
    private readonly metrics: MetricsService,
    @Optional() @Inject(BOOKING_CLOCK) clock?: Clock,
  ) {
    this.clock = clock ?? systemClock;
  }

  /** The payment whose `payment_captured` event confirmed the booking = the one the invoice covers. */
  private async isInvoicedPayment(refund: RefundRecord): Promise<boolean> {
    const events = await this.repo.listEvents(refund.bookingId);
    return (
      events.find((e) => e.event === 'payment_captured')?.meta['paymentId'] === refund.paymentId
    );
  }

  async generate(refundId: string): Promise<CreditNoteOutcome> {
    const refund = await this.repo.findRefund(refundId);
    if (refund?.status !== 'processed') return 'skipped';
    const existing = await this.repo.findCreditNoteByRefund(refundId);
    if (existing) {
      await this.enqueueEmail(existing.id);
      return 'exists';
    }
    const [invoice, booking] = await Promise.all([
      this.repo.findInvoice(refund.bookingId),
      this.repo.findById(refund.bookingId),
    ]);
    if (!invoice || !booking || !(await this.isInvoicedPayment(refund))) return 'skipped';
    if (!this.storage.isConfigured()) {
      if (this.env.APP_ENV === 'dev') {
        this.logger.warn(
          `credit note for booking ${booking.code} not generated: invoice storage is not configured (dev)`,
        );
        return 'skipped';
      }
      throw storageNotConfigured();
    }
    const seller =
      invoice.sellerSnapshot ??
      (await this.sellers.sellerForIssuing(`credit note for booking ${booking.code}`));
    if (!seller) return 'deferred';
    return this.issue(refund, invoice, booking, seller);
  }

  private async issue(
    refund: RefundRecord,
    invoice: InvoiceRecord,
    booking: BookingRecord,
    seller: SellerSnapshot,
  ): Promise<CreditNoteOutcome> {
    const [user, puja, pricing, state] = await Promise.all([
      this.users.findById(booking.customerId),
      this.catalog.findPujaById(booking.pujaTypeId),
      this.repo.getActivePricing(),
      customerStateOf(this.addresses, booking),
    ]);
    const issuedAt = this.clock();
    const fy = fiscalYear(issuedAt);
    try {
      const { creditNote, created } = await this.repo.issueCreditNote(
        { invoiceId: invoice.id, refundId: refund.id, fiscalYear: fy, issuedAt },
        async ({ number, creditedSoFarPaise }) => {
          const split = splitCredit(invoice, creditedSoFarPaise, refund.amountPaise);
          const pdf = await renderInvoicePdf({
            kind: 'credit_note',
            against: { number: invoice.number, issuedAt: invoice.issuedAt },
            number,
            issuedAt,
            seller,
            customerName: user?.displayName ?? 'Customer',
            // Intra-state means the place of supply IS the seller's state; otherwise the customer's.
            placeOfSupply:
              split.supply === 'intra' ? seller.state : (state ?? UNKNOWN_PLACE_OF_SUPPLY),
            bookingCode: booking.code,
            pujaName: puja?.nameEn ?? 'Puja',
            scheduledFor: booking.scheduledFor,
            sacCode: pricing.data.sacCode,
            gstBps: booking.quote.gstBps,
            lines: [
              { label: `Refund against invoice ${invoice.number}`, amountPaise: split.amountPaise },
            ],
            totalPaise: split.amountPaise,
            gst: split,
          });
          const storageKey = `credit-notes/${fy}/${number.replaceAll('/', '-')}.pdf`;
          await this.storage.put(storageKey, pdf);
          return { ...split, storageKey, sellerSnapshot: seller };
        },
      );
      if (created) this.metrics.creditNotesGenerated.inc();
      await this.enqueueEmail(creditNote.id);
      return created ? 'created' : 'exists';
    } catch (err) {
      return this.refuse(err, refund);
    }
  }

  /** A refund that cannot be credited (cap, wrong refund) is an anomaly for ops: loud, not retried forever. */
  private refuse(err: unknown, refund: RefundRecord): CreditNoteOutcome {
    if (
      err instanceof CreditNoteCapError ||
      err instanceof CreditNoteRefundError ||
      err instanceof RangeError
    ) {
      this.logger.error(`credit note for refund ${refund.id} refused: ${err.message}`);
      Sentry.captureMessage('credit note refused', {
        level: 'error',
        extra: { refundId: refund.id, bookingId: refund.bookingId, reason: err.message },
      });
      return 'skipped';
    }
    throw err;
  }

  /**
   * Safety net for a lost `credit_note.generate` job (the outbox row is done once the job is enqueued): re-enqueues it for
   * refunds processed within the last week that have an invoice and no credit note after CREDIT_NOTE_MISSING_MINUTES.
   * Safe to repeat. Returns how many it queued.
   */
  async sweepMissing(limit = 100): Promise<number> {
    if (!this.storage.isConfigured()) return 0;
    const now = this.clock().getTime();
    const stale = CREDIT_NOTE_MISSING_MINUTES * 60_000;
    const rows = await this.repo.listRefundsMissingCreditNote(
      new Date(now - CREDIT_NOTE_SWEEP_WINDOW_DAYS * 86_400_000),
      new Date(now - stale),
      limit,
    );
    const bucket = Math.floor(now / stale);
    await this.repo.enqueueOutbox(
      rows.map((r) => ({
        topic: CREDIT_NOTE_GENERATE,
        payload: { refundId: r.refundId, bookingId: r.bookingId },
        dedupeKey: `credit-note-sweep:${r.refundId}:${bucket}`,
      })),
    );
    return rows.length;
  }

  /** The e-mail job is queued once the credit note exists; the dedupe key makes a re-run a no-op. */
  private enqueueEmail(creditNoteId: string): Promise<void> {
    return this.repo.enqueueOutbox([
      {
        topic: CREDIT_NOTE_EMAIL,
        payload: { creditNoteId },
        dedupeKey: `credit-note-email:${creditNoteId}`,
      },
    ]);
  }

  /** The owner's PDF. Someone else's booking, or a credit note of another booking, is a 404 (never a 403). */
  async pdfFor(
    customerId: string,
    bookingId: string,
    creditNoteId: string,
  ): Promise<{ pdf: Buffer; creditNote: CreditNoteRecord }> {
    const booking = await this.repo.findOwned(customerId, bookingId);
    if (!booking) throw bookingNotFound();
    const creditNote = await this.repo.findCreditNote(creditNoteId);
    if (creditNote?.bookingId !== bookingId) throw creditNoteNotAvailable();
    const pdf = await this.storage.get(creditNote.storageKey);
    if (!pdf) throw creditNoteNotAvailable();
    return { pdf, creditNote };
  }
}
