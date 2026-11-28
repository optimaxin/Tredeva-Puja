import { Injectable, Logger } from '@nestjs/common';
import { CreditNoteService } from '../modules/bookings/credit-notes/credit-note.service.js';
import { BookingMailer } from '../modules/bookings/email/booking-mailer.js';
import { InvoiceService } from '../modules/bookings/invoices/invoice.service.js';
import { ReconciliationService } from '../modules/bookings/reconciliation/reconciliation.service.js';
import { RefundProcessor } from '../modules/bookings/refunds/refund-processor.service.js';
import type { JobContext } from '../queue/job-queue.js';
import { BookingExpiryHandlers } from './booking-expiry.handlers.js';

/** Queue handlers of slice 5c (money out and ops). Each is idempotent: the queue delivers at least once. */
@Injectable()
export class OpsHandlers {
  private readonly logger = new Logger('OpsJobs');

  constructor(
    private readonly refunds: RefundProcessor,
    private readonly invoices: InvoiceService,
    private readonly creditNotes: CreditNoteService,
    private readonly mailer: BookingMailer,
    private readonly reconciliation: ReconciliationService,
    private readonly expiry: BookingExpiryHandlers,
  ) {}

  /** `refund.process`. A row without a refund id predates 5c (5b queued the intent only): nothing to execute. */
  async refundProcess(data: { refundId?: string }, ctx: JobContext): Promise<void> {
    if (!data.refundId) {
      this.logger.warn('refund.process without a refundId (pre-5c row): skipped');
      return;
    }
    await this.refunds.process(data.refundId, ctx);
  }

  async refundPollStuck(): Promise<void> {
    const { checked, failed, requeued } = await this.refunds.pollStuck();
    if (checked > 0) this.logger.log(`stuck refunds polled: ${checked}, errors: ${failed}`);
    if (requeued > 0) this.logger.warn(`refunds with a lost job re-enqueued: ${requeued}`);
    // Same schedule, second safety net: confirmed bookings whose invoice job was lost.
    const invoices = await this.invoices.sweepMissing();
    if (invoices > 0) this.logger.warn(`invoice jobs re-enqueued: ${invoices}`);
    // And processed refunds whose credit note job was lost.
    const creditNotes = await this.creditNotes.sweepMissing();
    if (creditNotes > 0) this.logger.warn(`credit note jobs re-enqueued: ${creditNotes}`);
  }

  async creditNoteGenerate(data: { refundId: string }): Promise<void> {
    await this.creditNotes.generate(data.refundId);
  }

  creditNoteEmail(data: { creditNoteId: string }): Promise<void> {
    return this.mailer.creditNote(data.creditNoteId);
  }

  async invoiceGenerate(data: { bookingId: string }): Promise<void> {
    await this.invoices.generate(data.bookingId);
  }

  invoiceEmail(data: { bookingId: string }): Promise<void> {
    return this.mailer.invoice(data.bookingId);
  }

  bookingConfirmed(data: { bookingId: string }): Promise<void> {
    return this.mailer.bookingConfirmed(data.bookingId);
  }

  refundProcessedEmail(data: { refundId: string }): Promise<void> {
    return this.mailer.refundProcessed(data.refundId);
  }

  /** A cancelled booking's still-open order stops being payable. */
  bookingCancelled(data: { bookingId: string }): Promise<void> {
    return this.expiry.expireOrder(data.bookingId);
  }

  async reconcile(): Promise<void> {
    await this.reconciliation.run();
  }
}
