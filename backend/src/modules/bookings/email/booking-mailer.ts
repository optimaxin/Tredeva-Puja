import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { PII_CRYPTO, PII_FIELDS, type PiiCrypto } from '../../../common/crypto/pii-crypto.js';
import { MetricsService } from '../../../metrics/metrics.service.js';
import {
  CATALOG_REPOSITORY,
  type CatalogRepository,
} from '../../catalog/repositories/catalog.repository.js';
import {
  USERS_REPOSITORY,
  type UsersRepository,
} from '../../users/repositories/users.repository.js';
import { BOOKING_CLOCK, systemClock, type Clock } from '../clock.js';
import { INVOICE_STORAGE, type InvoiceStorage } from '../invoices/invoice-storage.js';
import {
  BOOKINGS_REPOSITORY,
  type BookingsRepository,
} from '../repositories/bookings.repository.js';
import {
  bookingConfirmedEmail,
  creditNoteEmail,
  invoiceEmail,
  refundProcessedEmail,
} from './booking-emails.js';
import { EMAIL_SENDER, type EmailSender } from './email-sender.js';

/**
 * The customer emails (outbox topics `booking.confirmed`, `invoice.email`, `credit_note.email`, `refund.processed.email`). Each method
 * is safe to run twice (the invoice one records `emailed_at`); a provider failure throws so the job retries. A customer
 * with no email on file is skipped, not an error. Logs never contain the address or the body.
 */
@Injectable()
export class BookingMailer {
  private readonly logger = new Logger('BookingMailer');
  private readonly clock: Clock;

  constructor(
    @Inject(BOOKINGS_REPOSITORY) private readonly repo: BookingsRepository,
    @Inject(USERS_REPOSITORY) private readonly users: UsersRepository,
    @Inject(PII_CRYPTO) private readonly crypto: PiiCrypto,
    @Inject(CATALOG_REPOSITORY) private readonly catalog: CatalogRepository,
    @Inject(EMAIL_SENDER) private readonly sender: EmailSender,
    @Inject(INVOICE_STORAGE) private readonly storage: InvoiceStorage,
    private readonly metrics: MetricsService,
    @Optional() @Inject(BOOKING_CLOCK) clock?: Clock,
  ) {
    this.clock = clock ?? systemClock;
  }

  private async recipient(customerId: string): Promise<{ address: string; name?: string } | null> {
    const user = await this.users.findById(customerId);
    const address = this.crypto.decryptNullable(PII_FIELDS.userEmail, user?.emailEnc);
    if (!address) {
      this.logger.log('customer has no email on file: email skipped');
      return null;
    }
    return { address, name: user?.displayName ?? undefined };
  }

  async bookingConfirmed(bookingId: string): Promise<void> {
    const booking = await this.repo.findById(bookingId);
    if (!booking?.confirmedAt) return;
    const to = await this.recipient(booking.customerId);
    if (!to) return;
    const puja = await this.catalog.findPujaById(booking.pujaTypeId);
    const mail = bookingConfirmedEmail({
      code: booking.code,
      pujaName: puja?.nameEn ?? 'Puja',
      pujaNameHi: puja?.nameHi ?? 'पूजा',
      scheduledFor: booking.scheduledFor,
    });
    await this.sender.send({ to, ...mail });
    this.metrics.emailsSent.inc({ topic: 'booking.confirmed' });
  }

  async refundProcessed(refundId: string): Promise<void> {
    const refund = await this.repo.findRefund(refundId);
    if (refund?.status !== 'processed') return;
    const booking = await this.repo.findById(refund.bookingId);
    const to = booking && (await this.recipient(booking.customerId));
    if (!booking || !to) return;
    await this.sender.send({
      to,
      ...refundProcessedEmail({ code: booking.code, amountPaise: refund.amountPaise }),
    });
    this.metrics.emailsSent.inc({ topic: 'refund.processed.email' });
  }

  async invoice(bookingId: string): Promise<void> {
    const invoice = await this.repo.findInvoice(bookingId);
    if (!invoice) throw new Error(`invoice for booking ${bookingId} does not exist yet`);
    if (invoice.emailedAt) return;
    const booking = await this.repo.findById(bookingId);
    const to = booking && (await this.recipient(booking.customerId));
    if (!booking || !to) return;
    const pdf = await this.storage.get(invoice.storageKey);
    if (!pdf) throw new Error(`invoice PDF ${invoice.number} is missing from storage`);
    await this.sender.send({
      to,
      ...invoiceEmail({ code: booking.code, invoiceNumber: invoice.number }),
      attachments: [
        {
          filename: `${invoice.number.replaceAll('/', '-')}.pdf`,
          contentType: 'application/pdf',
          content: pdf,
        },
      ],
    });
    await this.repo.markInvoiceEmailed(bookingId, this.clock());
    this.metrics.emailsSent.inc({ topic: 'invoice.email' });
  }

  async creditNote(creditNoteId: string): Promise<void> {
    const note = await this.repo.findCreditNote(creditNoteId);
    if (!note) throw new Error(`credit note ${creditNoteId} does not exist`);
    if (note.emailedAt) return;
    const [booking, invoice] = await Promise.all([
      this.repo.findById(note.bookingId),
      this.repo.findInvoice(note.bookingId),
    ]);
    const to = booking && (await this.recipient(booking.customerId));
    if (!booking || !to) return;
    const pdf = await this.storage.get(note.storageKey);
    if (!pdf) throw new Error(`credit note PDF ${note.number} is missing from storage`);
    await this.sender.send({
      to,
      ...creditNoteEmail({
        code: booking.code,
        creditNoteNumber: note.number,
        invoiceNumber: invoice?.number ?? '',
        amountPaise: note.amountPaise,
      }),
      attachments: [
        {
          filename: `${note.number.replaceAll('/', '-')}.pdf`,
          contentType: 'application/pdf',
          content: pdf,
        },
      ],
    });
    await this.repo.markCreditNoteEmailed(note.id, this.clock());
    this.metrics.emailsSent.inc({ topic: 'credit_note.email' });
  }
}
