import { Inject, Injectable, Logger } from '@nestjs/common';
import { PII_CRYPTO, PII_FIELDS, type PiiCrypto } from '../../common/crypto/pii-crypto.js';
import type { AuthUser } from '../auth/auth.types.js';
import { EMAIL_SENDER, type EmailSender } from '../bookings/email/email-sender.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { TempleBookingRefundService } from '../temple-pujas/temple-booking-refund.service.js';
import { USERS_REPOSITORY, type UsersRepository } from '../users/repositories/users.repository.js';
import { KIND_LABEL, requestDecidedEmail } from './request-emails.js';
import {
  TEMPLE_PORTAL_REPOSITORY,
  type TemplePortalRepository,
} from './repositories/temple-portal.repository.js';

const SYSTEM_META = { requestId: null, ip: null };
const REFUND_REASON = 'Slot cancelled at the temple request';
/** Bookings per pass: a slot holds at most 100,000 seats, but a pass beyond this is simply followed by the retry. */
const REFUND_BATCH = 1_000;

/** The refund path only needs the actor's id (for `refunded_by` and the audit row). */
const actorOf = (id: string): AuthUser => ({
  id,
  firebaseUid: '',
  roles: ['admin'],
  permissions: [],
  phoneVerified: false,
  mustChangePassword: false,
});

/**
 * The queue jobs of the temple portal (the outbox topics become jobs of the same name). All are idempotent: the queue delivers
 * at least once.
 */
@Injectable()
export class TemplePortalJobs {
  private readonly logger = new Logger('TemplePortalJobs');

  constructor(
    @Inject(TEMPLE_PORTAL_REPOSITORY) private readonly repo: TemplePortalRepository,
    private readonly notifications: NotificationsService,
    @Inject(USERS_REPOSITORY) private readonly users: UsersRepository,
    @Inject(PII_CRYPTO) private readonly crypto: PiiCrypto,
    @Inject(EMAIL_SENDER) private readonly sender: EmailSender,
    private readonly refunds: TempleBookingRefundService,
  ) {}

  /** `temple-portal.request-filed`: tell every admin / staff member who holds `temples.manage` (in-app, e-mail by priority). */
  async requestFiled(requestId: string): Promise<void> {
    const r = await this.repo.findRequest(null, requestId);
    if (!r || r.status !== 'pending') return; // withdrawn or already decided meanwhile
    const label = KIND_LABEL[r.kind];
    await this.notifications.notifyStaff(
      'temples.manage',
      'temple_request_filed',
      {
        requestId: r.id,
        templeNameEn: r.templeName,
        templeNameHi: r.templeName,
        kindEn: label.en,
        kindHi: label.hi,
      },
      { dedupeKey: `temple-request-filed:${r.id}` },
    );
  }

  /**
   * `temple-portal.request-decided`: the requesting temple user gets a plain-text, bilingual e-mail (no HTML, no links, no
   * credentials). A user with no address on file is skipped; a provider failure throws so the job retries.
   */
  async requestDecided(requestId: string): Promise<void> {
    const r = await this.repo.findRequest(null, requestId);
    if (!r || (r.status !== 'approved' && r.status !== 'rejected')) return;
    const user = await this.users.findById(r.requestedBy);
    const address = this.crypto.decryptNullable(PII_FIELDS.userEmail, user?.emailEnc);
    if (!address) {
      this.logger.log('requesting user has no email on file: decision email skipped');
      return;
    }
    const mail = requestDecidedEmail({
      displayName: r.requestedByName,
      templeName: r.templeName,
      kind: r.kind,
      status: r.status,
      note: r.decisionNote,
    });
    await this.sender.send({
      to: { address, ...(r.requestedByName ? { name: r.requestedByName } : {}) },
      subject: mail.subject,
      text: mail.text,
    });
  }

  /**
   * `temple-portal.slot-cancel-refund`: refunds every CONFIRMED booking of a cancelled slot through the existing refund
   * service (reverse the Route transfer first, then refund; both idempotent, so a repeat is harmless). Runs once right after
   * the cancel and once more 20 minutes later for a seat that was paid after it. A failure throws so the job retries.
   */
  async slotCancelRefund(
    slotId: string,
    actorId: string,
  ): Promise<{ refunded: number; failed: number }> {
    const ids = await this.repo.listConfirmedBookingIds(slotId, REFUND_BATCH);
    let refunded = 0;
    let failed = 0;
    for (const id of ids) {
      try {
        await this.refunds.refund(actorOf(actorId), id, REFUND_REASON, SYSTEM_META);
        refunded++;
      } catch (err) {
        failed++;
        this.logger.warn(
          `refund of booking ${id} after a slot cancel failed: ${err instanceof Error ? err.message : 'error'}`,
        );
      }
    }
    if (failed > 0) throw new Error(`${failed} refund(s) after the slot cancel did not complete`);
    return { refunded, failed };
  }
}
