import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { PII_CRYPTO, PII_FIELDS, type PiiCrypto } from '../../common/crypto/pii-crypto.js';
import { MetricsService } from '../../metrics/metrics.service.js';
import { OUTBOX_TOPIC } from '../../workers/outbox-topics.js';
import { BOOKING_CLOCK, systemClock, type Clock } from '../bookings/clock.js';
import { EMAIL_SENDER, type EmailSender } from '../bookings/email/email-sender.js';
import { USERS_REPOSITORY, type UsersRepository } from '../users/repositories/users.repository.js';
import { subscriptionReceiptEmail } from './receipt-email.js';
import {
  SUBSCRIPTIONS_REPOSITORY,
  type SubscriptionsRepository,
} from './repositories/subscriptions.repository.js';

/**
 * `subscription.receipt` (outbox topic): the payment receipt e-mail of ONE recurring charge. Records `receipt_emailed_at`
 * once; a re-run is a no-op. A user with no e-mail on file is skipped. A provider failure throws so the job retries. It says
 * "payment receipt, not a tax invoice" and consumes NO invoice number (decision 13). Logs never contain the address.
 */
@Injectable()
export class SubscriptionReceiptService {
  private readonly logger = new Logger('SubscriptionReceipt');
  private readonly clock: Clock;

  constructor(
    @Inject(SUBSCRIPTIONS_REPOSITORY) private readonly repo: SubscriptionsRepository,
    @Inject(USERS_REPOSITORY) private readonly users: UsersRepository,
    @Inject(PII_CRYPTO) private readonly crypto: PiiCrypto,
    @Inject(EMAIL_SENDER) private readonly sender: EmailSender,
    private readonly metrics: MetricsService,
    @Optional() @Inject(BOOKING_CLOCK) clock?: Clock,
  ) {
    this.clock = clock ?? systemClock;
  }

  async send(chargeId: string): Promise<void> {
    const charge = await this.repo.findCharge(chargeId);
    if (!charge || charge.status !== 'captured' || charge.receiptEmailedAt) return;
    const sub = await this.repo.findSubscription(charge.subscriptionId);
    const plan = sub ? await this.repo.findPlanById(sub.planId) : null;
    const user = await this.users.findById(charge.userId);
    const address = this.crypto.decryptNullable(PII_FIELDS.userEmail, user?.emailEnc);
    if (!address) {
      this.logger.log('subscriber has no email on file: receipt email skipped');
      return;
    }
    await this.sender.send({
      to: { address, ...(user?.displayName ? { name: user.displayName } : {}) },
      ...subscriptionReceiptEmail({
        planName: plan?.name ?? 'Tredeva Premium',
        amountPaise: charge.amountPaise,
        paidAt: charge.paidAt,
        periodEnd: charge.periodEnd,
      }),
    });
    await this.repo.markReceiptEmailed(charge.id, this.clock());
    this.metrics.emailsSent.inc({ topic: OUTBOX_TOPIC.subscriptionReceipt });
  }
}
