import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { PII_CRYPTO, PII_FIELDS, type PiiCrypto } from '../../common/crypto/pii-crypto.js';
import { MetricsService } from '../../metrics/metrics.service.js';
import { OUTBOX_TOPIC } from '../../workers/outbox-topics.js';
import { BOOKING_CLOCK, systemClock, type Clock } from '../bookings/clock.js';
import { EMAIL_SENDER, type EmailSender } from '../bookings/email/email-sender.js';
import { INVOICE_STORAGE, type InvoiceStorage } from '../bookings/invoices/invoice-storage.js';
import { fiscalYear } from '../bookings/ist.js';
import { chadawaNotFound, receiptNotAvailable } from '../temples/errors.js';
import { USERS_REPOSITORY, type UsersRepository } from '../users/repositories/users.repository.js';
import {
  CHADAWA_REPOSITORY,
  type ChadawaRepository,
  type ReceiptRecord,
} from './repositories/chadawa.repository.js';
import { receiptEmail } from './receipts/receipt-email.js';
import { receiptStorageKey } from './receipts/receipt-number.js';
import { chadawaConfigDataSchema } from './config.js';
import { renderReceiptPdf } from './receipts/receipt-pdf.js';

export type ReceiptOutcome = 'issued' | 'exists' | 'skipped';

/**
 * Receipts (decision 7). `generate` runs from the `chadawa.receipt` job after a capture: one transaction takes the next
 * gapless number of the fiscal year, renders the PDF in the temple's name and stores it privately; a failure rolls the
 * number back. It then queues the e-mail (`chadawa.receipt.email`). Both steps are safe to repeat.
 */
@Injectable()
export class ChadawaReceiptService {
  private readonly logger = new Logger('ChadawaReceipt');
  private readonly clock: Clock;

  constructor(
    @Inject(CHADAWA_REPOSITORY) private readonly repo: ChadawaRepository,
    @Inject(INVOICE_STORAGE) private readonly storage: InvoiceStorage,
    @Inject(USERS_REPOSITORY) private readonly users: UsersRepository,
    @Inject(PII_CRYPTO) private readonly crypto: PiiCrypto,
    @Inject(EMAIL_SENDER) private readonly sender: EmailSender,
    private readonly metrics: MetricsService,
    @Optional() @Inject(BOOKING_CLOCK) clock?: Clock,
  ) {
    this.clock = clock ?? systemClock;
  }

  async generate(transactionId: string): Promise<ReceiptOutcome> {
    const tx = await this.repo.findTransaction(transactionId);
    if (!tx || tx.status !== 'paid' || !tx.providerPaymentId || !tx.capturedAt) {
      // Never issued for an unpaid or already refunded offering.
      return 'skipped';
    }
    const paymentReference = tx.providerPaymentId;
    const paidAt = tx.capturedAt;
    const now = this.clock();
    const taxNote = await this.activeTaxNote();
    const { receipt, created } = await this.repo.issueReceipt(
      tx.id,
      fiscalYear(now),
      now,
      async (number) => {
        const pdf = await renderReceiptPdf({
          number,
          issuedAt: now,
          templeLegalName: tx.templeLegalName,
          templeRegistrationNo: tx.templeRegistrationNo,
          reference: tx.reference,
          devoteeName: tx.devoteeName,
          offeringName: tx.offeringName,
          sankalpNames: tx.sankalpNames,
          offeringPaise: tx.offeringPaise,
          feePaise: tx.feePaise,
          feeGstPaise: tx.feeGstPaise,
          totalPaise: tx.totalPaise,
          paymentReference,
          paidAt,
          taxNote,
        });
        const storageKey = receiptStorageKey(number);
        await this.storage.put(storageKey, pdf);
        return { storageKey };
      },
    );
    if (created) this.logger.log(`receipt ${receipt.number} issued`);
    // Last step: if it fails the job retries and the number above is simply returned again.
    await this.repo.enqueueOutbox([
      {
        topic: OUTBOX_TOPIC.chadawaReceiptEmail,
        payload: { transactionId: tx.id },
        dedupeKey: `chadawa-receipt-email:${tx.id}`,
      },
    ]);
    return created ? 'issued' : 'exists';
  }

  /**
   * The admin-editable tax wording of the active fee config. A missing or invalid config never blocks a receipt: the
   * conservative default text is used instead.
   */
  private async activeTaxNote(): Promise<string | undefined> {
    const row = await this.repo.getActiveConfig();
    const parsed = row ? chadawaConfigDataSchema.safeParse(row.data) : null;
    return parsed?.success ? parsed.data.receiptTaxNote : undefined;
  }

  /** The devotee's own receipt PDF. Someone else's offering, or none yet, is a 404. */
  async pdfFor(
    userId: string,
    transactionId: string,
  ): Promise<{ pdf: Buffer; receipt: ReceiptRecord }> {
    const tx = await this.repo.findOwnedTransaction(userId, transactionId);
    if (!tx) throw chadawaNotFound();
    return this.read(tx.id);
  }

  private async read(transactionId: string): Promise<{ pdf: Buffer; receipt: ReceiptRecord }> {
    const receipt = await this.repo.findReceipt(transactionId);
    if (!receipt) throw receiptNotAvailable();
    const pdf = await this.storage.get(receipt.storageKey);
    if (!pdf) throw receiptNotAvailable();
    return { pdf, receipt };
  }

  /**
   * `chadawa.receipt.email`: sends the receipt PDF. Records `emailed_at` once; a re-run is a no-op unless `force` (admin
   * resend). A devotee with no e-mail on file is skipped (the receipt stays downloadable). A provider failure throws so
   * the job retries. Logs never contain the address or the body.
   */
  async email(transactionId: string, force = false): Promise<void> {
    const tx = await this.repo.findTransaction(transactionId);
    if (!tx) return;
    const receipt = await this.repo.findReceipt(tx.id);
    if (!receipt) throw new Error(`receipt of ${tx.reference} is not issued yet`);
    if (receipt.emailedAt && !force) return;
    const user = await this.users.findById(tx.userId);
    const address = this.crypto.decryptNullable(PII_FIELDS.userEmail, user?.emailEnc);
    if (!address) {
      this.logger.log('devotee has no email on file: receipt email skipped');
      return;
    }
    const { pdf } = await this.read(tx.id);
    await this.sender.send({
      to: { address, ...(user?.displayName ? { name: user.displayName } : {}) },
      ...receiptEmail({
        reference: tx.reference,
        receiptNumber: receipt.number,
        templeLegalName: tx.templeLegalName,
        offeringPaise: tx.offeringPaise,
        totalPaise: tx.totalPaise,
      }),
      attachments: [
        {
          filename: `${receipt.number.replaceAll('/', '-')}.pdf`,
          contentType: 'application/pdf',
          content: pdf,
        },
      ],
    });
    await this.repo.markReceiptEmailed(tx.id, this.clock());
    this.metrics.emailsSent.inc({ topic: OUTBOX_TOPIC.chadawaReceiptEmail });
  }

  /** Admin resend: issues the receipt if it is missing, then queues a forced e-mail (a fresh dedupe key each time). */
  async resend(transactionId: string): Promise<{ queued: true }> {
    const tx = await this.repo.findTransaction(transactionId);
    if (!tx) throw chadawaNotFound();
    if (tx.status !== 'paid' && tx.status !== 'refunded') throw receiptNotAvailable();
    if (!(await this.repo.findReceipt(tx.id)) && tx.status === 'paid') await this.generate(tx.id);
    if (!(await this.repo.findReceipt(tx.id))) throw receiptNotAvailable();
    await this.repo.enqueueOutbox([
      {
        topic: OUTBOX_TOPIC.chadawaReceiptEmail,
        payload: { transactionId: tx.id, force: true },
        dedupeKey: `chadawa-receipt-email:${tx.id}:resend:${this.clock().getTime()}`,
      },
    ]);
    return { queued: true };
  }
}
