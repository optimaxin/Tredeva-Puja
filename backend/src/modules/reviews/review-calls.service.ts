import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { PII_CRYPTO, PII_FIELDS, type PiiCrypto } from '../../common/crypto/pii-crypto.js';
import { buildPage, parsePageQuery } from '../../common/pagination/cursor.js';
import { maskPhone } from '../admin/pii-mask.js';
import type { AuditMeta } from '../admin/audit/audit-context.js';
import type { AuthUser } from '../auth/auth.types.js';
import { BOOKING_CLOCK, systemClock, type Clock } from '../bookings/clock.js';
import { TRUST_FLAG_PORT, type TrustFlagPort } from '../trust/trust-flag.port.js';
import { MAX_CALL_ATTEMPTS } from './constants.js';
import type { CallsQuery, OutcomeBody } from './dto/schemas.js';
import {
  reviewCallNotFound,
  reviewCallNotInProgress,
  reviewCallNotPending,
  reviewCallNotYours,
} from './errors.js';
import { firstName } from './review-views.js';
import {
  REVIEWS_REPOSITORY,
  type ReviewCallRecord,
  type ReviewsRepository,
} from './reviews.repository.js';

const isCursor = (v: Record<string, unknown>): v is { dueBy: string; id: string } =>
  typeof v['dueBy'] === 'string' && typeof v['id'] === 'string';

export interface ReviewCallView {
  id: string;
  bookingId: string;
  bookingCode: string;
  status: string;
  dueBy: string;
  overdue: boolean;
  assignedTo: string | null;
  attempts: number;
  scriptVersion: number | null;
  puja: { nameEn: string | null; nameHi: string | null };
  pandit: { name: string | null };
  /** Only the assigned caller, only while the call is in progress; everyone else gets null. */
  customer: { firstName: string | null; maskedPhone: string | null } | null;
  outcomes: ReviewCallRecord['outcomes'];
  completedAt: string | null;
  createdAt: string;
}

/** The review-call queue (decision 4): claim by compare-and-set, outcome form, trust flags, script. Permission `reviews.manage`. */
@Injectable()
export class ReviewCallsService {
  private readonly logger = new Logger('ReviewCallsService');
  private readonly clock: Clock;

  constructor(
    @Inject(REVIEWS_REPOSITORY) private readonly repo: ReviewsRepository,
    @Inject(PII_CRYPTO) private readonly crypto: PiiCrypto,
    @Optional() @Inject(TRUST_FLAG_PORT) private readonly trust?: TrustFlagPort,
    @Optional() @Inject(BOOKING_CLOCK) clock?: Clock,
  ) {
    this.clock = clock ?? systemClock;
  }

  private async view(c: ReviewCallRecord, actor: AuthUser): Promise<ReviewCallView> {
    const ctx = await this.repo.bookingContext(c.bookingId, c.customerId, c.panditId);
    const mine = c.status === 'in_progress' && c.assignedTo === actor.id;
    let phone: string | null = null;
    if (mine && ctx.customerPhoneEnc) {
      try {
        phone = maskPhone(this.crypto.decrypt(PII_FIELDS.userPhone, ctx.customerPhoneEnc));
      } catch {
        phone = null;
      }
    }
    return {
      id: c.id,
      bookingId: c.bookingId,
      bookingCode: ctx.bookingCode,
      status: c.status,
      dueBy: c.dueBy.toISOString(),
      overdue: ['pending', 'in_progress'].includes(c.status) && c.dueBy.getTime() < this.clock().getTime(),
      assignedTo: c.assignedTo,
      attempts: c.attempts,
      scriptVersion: c.scriptVersion,
      puja: { nameEn: ctx.pujaNameEn, nameHi: ctx.pujaNameHi },
      pandit: { name: ctx.panditName },
      customer: mine ? { firstName: firstName(ctx.customerName), maskedPhone: phone } : null,
      outcomes: c.outcomes,
      completedAt: c.completedAt?.toISOString() ?? null,
      createdAt: c.createdAt.toISOString(),
    };
  }

  async list(actor: AuthUser, q: CallsQuery) {
    const page = parsePageQuery<{ dueBy: string; id: string }>(q, { validate: isCursor, defaultLimit: 20, maxLimit: 50 });
    const rows = await this.repo.listCalls({
      ...(q.status ? { status: q.status } : {}),
      ...(q.overdue === 'true' ? { overdueAt: this.clock() } : {}),
      ...(q.assignee ? { assignee: q.assignee === 'me' ? actor.id : q.assignee } : {}),
      ...(page.after ? { after: page.after } : {}),
      limit: page.fetchLimit,
    });
    const built = buildPage(rows, page.limit, (r) => ({ dueBy: r.dueBy.toISOString(), id: r.id }));
    return { items: await Promise.all(built.items.map((c) => this.view(c, actor))), nextCursor: built.nextCursor };
  }

  async get(actor: AuthUser, id: string) {
    const c = await this.repo.findCall(id);
    if (!c) throw reviewCallNotFound();
    return this.view(c, actor);
  }

  /** pending -> in_progress for the caller, one compare-and-set: of two simultaneous claims exactly one wins (409 for the other). */
  async claim(actor: AuthUser, id: string) {
    if (!(await this.repo.findCall(id))) throw reviewCallNotFound();
    const script = await this.repo.getScript();
    const c = await this.repo.claimCall(id, actor.id, script.version, this.clock());
    if (!c) throw reviewCallNotPending();
    return { call: await this.view(c, actor), script: { version: script.version, textEn: script.textEn, textHi: script.textHi } };
  }

  async release(actor: AuthUser, id: string) {
    const existing = await this.repo.findCall(id);
    if (!existing) throw reviewCallNotFound();
    const c = await this.repo.releaseCall(id, actor.id, this.clock());
    if (!c) throw existing.status === 'in_progress' ? reviewCallNotYours() : reviewCallNotInProgress();
    return this.view(c, actor);
  }

  async skip(actor: AuthUser, id: string) {
    if (!(await this.repo.findCall(id))) throw reviewCallNotFound();
    const c = await this.repo.skipCall(id, actor.id, this.clock());
    if (!c) throw reviewCallNotPending();
    return this.view(c, actor);
  }

  /**
   * The outcome form. Only the assigned caller of an in-progress call may submit. A reached call with `contactSharedOffPlatform`
   * (severity high) or `askedExtraMoney` (normal) raises a trust flag against the pandit's user BEFORE the outcome is stored
   * (the flag is idempotent on its dedupe key, so a retry after a failure never doubles it and never loses it).
   * An unreached call counts an attempt; the third ends the call `unreachable`.
   */
  async outcome(actor: AuthUser, id: string, body: OutcomeBody, _meta?: AuditMeta) {
    const c = await this.repo.findCall(id);
    if (!c) throw reviewCallNotFound();
    if (c.status !== 'in_progress') throw reviewCallNotInProgress();
    if (c.assignedTo !== actor.id) throw reviewCallNotYours();

    if (body.reached) await this.raiseFlags(c, body);
    const res = await this.repo.recordOutcome(
      id,
      actor.id,
      {
        at: this.clock().toISOString(),
        by: actor.id,
        reached: body.reached,
        satisfaction: body.reached ? (body.satisfaction ?? null) : null,
        onTime: body.reached ? (body.onTime ?? null) : null,
        contactSharedOffPlatform: body.reached ? (body.contactSharedOffPlatform ?? null) : null,
        askedExtraMoney: body.reached ? (body.askedExtraMoney ?? null) : null,
        qualityConcerns: body.qualityConcerns ?? null,
        notes: body.notes ?? null,
        scriptVersion: c.scriptVersion,
      },
      this.clock(),
      MAX_CALL_ATTEMPTS,
    );
    if (!res.ok) throw res.reason === 'not_yours' ? reviewCallNotYours() : res.reason === 'not_found' ? reviewCallNotFound() : reviewCallNotInProgress();
    return this.view(res.call, actor);
  }

  private async raiseFlags(c: ReviewCallRecord, body: OutcomeBody): Promise<void> {
    const which: { key: string; severity: 'high' | 'normal' }[] = [];
    if (body.contactSharedOffPlatform) which.push({ key: 'contact_shared', severity: 'high' });
    if (body.askedExtraMoney) which.push({ key: 'extra_money', severity: 'normal' });
    if (which.length === 0) return;
    if (!this.trust) {
      this.logger.warn(`trust flag port not wired: review call ${c.id} flags not raised`);
      return;
    }
    const ctx = await this.repo.bookingContext(c.bookingId, c.customerId, c.panditId);
    if (!ctx.panditUserId) {
      this.logger.warn(`review call ${c.id}: pandit user not found, flags not raised`);
      return;
    }
    for (const w of which) {
      await this.trust.raise({
        kind: 'review_call',
        userId: ctx.panditUserId,
        bookingId: c.bookingId,
        severity: w.severity,
        // Ids and the category only: never the call notes or the customer's words.
        evidence: { reviewCallId: c.id, finding: w.key },
        dedupeKey: `review-call:${c.id}:${w.key}`,
      });
    }
  }
}
