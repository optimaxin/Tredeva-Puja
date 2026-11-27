import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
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
import { INVOICE_MISSING_MINUTES, INVOICE_SWEEP_WINDOW_DAYS } from '../constants.js';
import { bookingNotFound, invoiceNotAvailable, sellerNotConfigured } from '../errors.js';
import { fiscalYear } from '../ist.js';
import {
  BOOKINGS_REPOSITORY,
  type BookingsRepository,
} from '../repositories/bookings.repository.js';
import type { BookingRecord, InvoiceRecord } from '../repositories/records.js';
import { isIntraState, splitGst } from './gst.js';
import { renderInvoicePdf, type InvoiceContent } from './invoice-pdf.js';
import { INVOICE_STORAGE, type InvoiceStorage } from './invoice-storage.js';

export type InvoiceOutcome = 'created' | 'exists' | 'skipped';

const DEV_SELLER = {
  legalName: 'SELLER NOT CONFIGURED (dev only)',
  gstin: '-',
  address: '-',
  state: '',
};

/**
 * GST invoices (docs/PHASE5_CONTRACT.md, decision 17). `generate` runs in the `invoice.generate` job after the booking was
 * confirmed. It is idempotent: a booking has at most one invoice, and re-running never takes a second number (the repository
 * allocates the number and inserts the row in one transaction, and gives the number back if rendering or storing fails).
 *
 * Place of supply: the booking's address state; an online booking without an address uses the customer's default address
 * state; if neither exists the supply is treated as inter-state (IGST). That default is documented, not a guess about the customer.
 */
@Injectable()
export class InvoiceService {
  private readonly logger = new Logger('Invoices');
  private readonly clock: Clock;

  constructor(
    @Inject(BOOKINGS_REPOSITORY) private readonly repo: BookingsRepository,
    @Inject(INVOICE_STORAGE) private readonly storage: InvoiceStorage,
    @Inject(USERS_REPOSITORY) private readonly users: UsersRepository,
    @Inject(ADDRESSES_REPOSITORY) private readonly addresses: AddressesRepository,
    @Inject(CATALOG_REPOSITORY) private readonly catalog: CatalogRepository,
    @Inject(ENV) private readonly env: Env,
    private readonly metrics: MetricsService,
    @Optional() @Inject(BOOKING_CLOCK) clock?: Clock,
  ) {
    this.clock = clock ?? systemClock;
  }

  private seller(): InvoiceContent['seller'] {
    const e = this.env;
    if (e.SELLER_LEGAL_NAME && e.SELLER_GSTIN && e.SELLER_ADDRESS && e.SELLER_STATE) {
      return {
        legalName: e.SELLER_LEGAL_NAME,
        gstin: e.SELLER_GSTIN,
        address: e.SELLER_ADDRESS,
        state: e.SELLER_STATE,
      };
    }
    // Never issue a tax invoice with a missing seller outside dev.
    if (e.APP_ENV !== 'dev') throw sellerNotConfigured();
    return DEV_SELLER;
  }

  private async customerState(booking: BookingRecord): Promise<string | null> {
    if (booking.state) return booking.state;
    const all = await this.addresses.list(booking.customerId);
    return (all.find((a) => a.isDefault) ?? all[0])?.state ?? null;
  }

  async generate(bookingId: string): Promise<InvoiceOutcome> {
    const booking = await this.repo.findById(bookingId);
    if (!booking?.confirmedAt) return 'skipped';
    const existing = await this.repo.findInvoice(bookingId);
    if (existing) return 'exists';
    // Cancelled and every paisa already on its way back before we got here: there is nothing to invoice.
    const money = await this.repo.paymentSummary(bookingId);
    if (money.capturedPaise > 0 && money.refundedPaise >= money.capturedPaise) return 'skipped';
    if (!this.storage.isConfigured()) {
      if (this.env.APP_ENV === 'dev') {
        this.logger.warn(
          `invoice for booking ${booking.code} not generated: invoice storage is not configured (dev)`,
        );
        return 'skipped';
      }
      throw storageNotConfigured();
    }
    const seller = this.seller();
    const [user, puja, pricing, state] = await Promise.all([
      this.users.findById(booking.customerId),
      this.catalog.findPujaById(booking.pujaTypeId),
      this.repo.getActivePricing(),
      this.customerState(booking),
    ]);
    const intra = isIntraState(state, seller.state);
    const split = splitGst(booking.quote, intra);
    const issuedAt = this.clock();
    const fy = fiscalYear(issuedAt);

    const { created } = await this.repo.issueInvoice(bookingId, fy, issuedAt, async (number) => {
      const pdf = await renderInvoicePdf({
        number,
        issuedAt,
        seller,
        customerName: user?.displayName ?? 'Customer',
        placeOfSupply: state ?? 'Not available (treated as inter-state)',
        bookingCode: booking.code,
        pujaName: puja?.nameEn ?? 'Puja',
        scheduledFor: booking.scheduledFor,
        sacCode: pricing.data.sacCode,
        gstBps: booking.quote.gstBps,
        lines: booking.quote.lines.map((l) => ({ label: l.labelEn, amountPaise: l.amountPaise })),
        totalPaise: booking.totalPaise,
        gst: split,
      });
      const storageKey = `${fy}/${number.replaceAll('/', '-')}.pdf`;
      await this.storage.put(storageKey, pdf);
      return { storageKey, ...split };
    });
    if (created) this.metrics.invoicesGenerated.inc();
    await this.enqueueEmail(booking.id);
    return created ? 'created' : 'exists';
  }

  /**
   * Safety net for a lost `invoice.generate` job (the outbox row is marked done once the job is enqueued, so a Redis flush or an
   * exhausted job leaves a confirmed booking without an invoice): re-enqueues the job for confirmed bookings of the last
   * week with no invoice after INVOICE_MISSING_MINUTES. Safe to repeat: `generate` is idempotent. Returns how many it queued.
   */
  async sweepMissing(limit = 100): Promise<number> {
    if (!this.storage.isConfigured()) return 0;
    const now = this.clock().getTime();
    const stale = INVOICE_MISSING_MINUTES * 60_000;
    const rows = await this.repo.listConfirmedWithoutInvoice(
      new Date(now - INVOICE_SWEEP_WINDOW_DAYS * 86_400_000),
      new Date(now - stale),
      limit,
    );
    const bucket = Math.floor(now / stale);
    await this.repo.enqueueOutbox(
      rows.map((b) => ({
        topic: 'invoice.generate',
        payload: { bookingId: b.id },
        dedupeKey: `invoice-sweep:${b.id}:${bucket}`,
      })),
    );
    return rows.length;
  }

  /** The e-mail job is queued after the invoice exists; the dedupe key makes a re-run a no-op. */
  private enqueueEmail(bookingId: string): Promise<void> {
    return this.repo.enqueueOutbox([
      { topic: 'invoice.email', payload: { bookingId }, dedupeKey: `invoice-email:${bookingId}` },
    ]);
  }

  /** The owner's PDF. Someone else's booking, or no invoice yet, is a 404 (never a 403). */
  async pdfFor(
    customerId: string,
    bookingId: string,
  ): Promise<{ pdf: Buffer; invoice: InvoiceRecord }> {
    const booking = await this.repo.findOwned(customerId, bookingId);
    if (!booking) throw bookingNotFound();
    const invoice = await this.repo.findInvoice(bookingId);
    if (!invoice) throw invoiceNotAvailable();
    const pdf = await this.storage.get(invoice.storageKey);
    if (!pdf) throw invoiceNotAvailable();
    return { pdf, invoice };
  }
}
