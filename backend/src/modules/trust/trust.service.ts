import { HttpException, HttpStatus, Inject, Injectable, Logger, Optional } from '@nestjs/common';
import * as Sentry from '@sentry/node';
import { PII_CRYPTO, PII_FIELDS, type PiiCrypto } from '../../common/crypto/pii-crypto.js';
import { buildPage, parsePageQuery, type Page } from '../../common/pagination/index.js';
import type { ChatSenderRole } from '../../db/schema/realtime.js';
import type { AuditMeta } from '../admin/audit/audit-context.js';
import type { AuthUser } from '../auth/auth.types.js';
import { BOOKING_CLOCK, systemClock, type Clock } from '../bookings/clock.js';
import {
  BOOKINGS_REPOSITORY,
  type BookingsRepository,
} from '../bookings/repositories/bookings.repository.js';
import type { BookingRecord } from '../bookings/repositories/records.js';
import { CHAT_REPOSITORY, type ChatRepository } from '../chat/chat.repository.js';
import { NOTIFIER, type Notifier } from '../realtime/notifier.js';
import { AUDIT_REPOSITORY, type AuditRepository } from '../users/repositories/audit.repository.js';
import type {
  FlagListQuery,
  ResolveFlagBody,
  TrustFlagDetail,
  TrustFlagView,
} from './dto/schemas.js';
import { TRUST_REPOSITORY, type TrustFlagRecord, type TrustRepository } from './trust.repository.js';

/** This many contact-sharing flags by one user in one booking make it `high` severity and notify the admins. */
export const HIGH_SEVERITY_AT = 3;

const flagNotFound = () =>
  new HttpException({ code: 'FLAG_NOT_FOUND', message: 'Trust flag not found' }, HttpStatus.NOT_FOUND);

export interface ContactFlagInput {
  booking: BookingRecord;
  userId: string;
  senderRole: ChatSenderRole;
  messageId: string;
  categories: string[];
}

const isCursor = (v: Record<string, unknown>): v is { ts: string; id: string } =>
  typeof v.ts === 'string' && typeof v.id === 'string' && !Number.isNaN(Date.parse(v.ts));

/**
 * Trust flags (docs/PHASE6_CONTRACT.md, decisions 12 and 15). Flags carry matched CATEGORIES only. Reading the
 * decrypted original is itself audited (the audit row is written BEFORE the text is returned; if it cannot be
 * written the read fails). Resolving commits its audit row in the same transaction as the change.
 */
@Injectable()
export class TrustService {
  private readonly logger = new Logger('Trust');
  private readonly clock: Clock;

  constructor(
    @Inject(TRUST_REPOSITORY) private readonly repo: TrustRepository,
    @Inject(CHAT_REPOSITORY) private readonly chat: ChatRepository,
    @Inject(BOOKINGS_REPOSITORY) private readonly bookings: BookingsRepository,
    @Inject(PII_CRYPTO) private readonly crypto: PiiCrypto,
    @Inject(AUDIT_REPOSITORY) private readonly audit: AuditRepository,
    @Inject(NOTIFIER) private readonly notifier: Notifier,
    @Optional() @Inject(BOOKING_CLOCK) clock?: Clock,
  ) {
    this.clock = clock ?? systemClock;
  }

  /** Called by chat after a flagged message was stored. Escalates to `high` at the third flag of a user in a booking. */
  async recordContactFlag(input: ContactFlagInput): Promise<TrustFlagRecord> {
    const { booking, userId } = input;
    const before = await this.repo.countByUserBooking(booking.id, userId, 'contact_sharing');
    const total = before + 1;
    const { flag, created } = await this.repo.createFlag({
      bookingId: booking.id,
      userId,
      messageId: input.messageId,
      kind: 'contact_sharing',
      severity: total >= HIGH_SEVERITY_AT ? 'high' : 'normal',
      evidence: { categories: input.categories, senderRole: input.senderRole },
      createdAt: this.clock(),
    });
    if (created && total === HIGH_SEVERITY_AT) {
      await this.repo.escalateOpen(booking.id, userId, 'contact_sharing');
      await this.notifier
        .trustFlagHigh({ bookingId: booking.id, code: booking.code, flagId: flag.id })
        .catch((err: unknown) => {
          this.logger.warn(`trust_flag_high notification failed: ${(err as Error).message}`);
          Sentry.captureException(err);
        });
    }
    return flag;
  }

  private view(f: TrustFlagRecord, code: string | null): TrustFlagView {
    return {
      id: f.id,
      bookingId: f.bookingId,
      bookingCode: code,
      subjectPanditId: f.subjectPanditId,
      userId: f.userId,
      messageId: f.messageId,
      kind: f.kind,
      severity: f.severity,
      evidence: f.evidence,
      status: f.status,
      reviewedBy: f.reviewedBy,
      reviewedAt: f.reviewedAt?.toISOString() ?? null,
      reviewNote: f.reviewNote,
      createdAt: f.createdAt.toISOString(),
    };
  }

  private async codeOf(bookingId: string | null): Promise<string | null> {
    if (!bookingId) return null;
    return (await this.bookings.findById(bookingId))?.code ?? null;
  }

  async list(q: FlagListQuery): Promise<Page<TrustFlagView>> {
    const page = parsePageQuery<{ ts: string; id: string }>(q, { defaultLimit: 20, maxLimit: 50, validate: isCursor });
    const rows = await this.repo.list({
      status: q.status,
      kind: q.kind,
      subjectPanditId: q.subject,
      after: page.after ? { ts: new Date(page.after.ts), id: page.after.id } : undefined,
      limit: page.fetchLimit,
    });
    const built = buildPage(rows, page.limit, (r) => ({ ts: r.createdAt.toISOString(), id: r.id }));
    const items = await Promise.all(built.items.map(async (f) => this.view(f, await this.codeOf(f.bookingId))));
    return { items, nextCursor: built.nextCursor };
  }

  /** The flag with the decrypted original message. Audited as a read (`trust.flag.read_original`). */
  async detail(actor: AuthUser, id: string, meta: AuditMeta): Promise<TrustFlagDetail> {
    const flag = await this.repo.find(id);
    if (!flag) throw flagNotFound();
    const message = flag.messageId ? await this.chat.findById(flag.messageId) : null;
    await this.audit.insert({
      actorUserId: actor.id,
      action: 'trust.flag.read_original',
      targetType: 'trust_flag',
      targetId: flag.id,
      before: null,
      after: { bookingId: flag.bookingId, messageId: flag.messageId, purged: message?.purgedAt != null },
      requestId: meta.requestId,
      ip: meta.ip,
    });
    const body = message?.bodyEnc ? this.crypto.decrypt(PII_FIELDS.chatMessageBody, message.bodyEnc) : null;
    return {
      ...this.view(flag, await this.codeOf(flag.bookingId)),
      message: message
        ? {
            id: message.id,
            senderRole: message.senderRole,
            body,
            createdAt: message.createdAt.toISOString(),
            purged: message.purgedAt !== null,
          }
        : null,
    };
  }

  async resolve(actor: AuthUser, id: string, body: ResolveFlagBody, meta: AuditMeta): Promise<TrustFlagView> {
    const result = await this.repo.resolveAudited(
      id,
      { status: body.status, note: body.note ?? null, reviewerId: actor.id, at: this.clock() },
      (before, after) => ({
        action: 'trust.flag.resolve',
        targetType: 'trust_flag',
        targetId: id,
        requestId: meta.requestId,
        ip: meta.ip,
        before: before && { status: before.status, severity: before.severity },
        after: after && { status: after.status, severity: after.severity, hasNote: after.reviewNote !== null },
      }),
    );
    if (!result.ok) throw flagNotFound();
    return this.view(result.value, await this.codeOf(result.value.bookingId));
  }
}
