import { createHash } from 'node:crypto';
import { Inject, Injectable, Optional } from '@nestjs/common';
import { buildPage, parsePageQuery, type Page } from '../../../common/pagination/cursor.js';
import type { AuditMeta } from '../../admin/audit/audit-context.js';
import type { AuthUser } from '../../auth/auth.types.js';
import { BOOKING_CLOCK, systemClock, type Clock } from '../clock.js';
import { BOOKINGS_DEFAULT_LIMIT, MANUAL_REFUND_DEDUPE_SECONDS } from '../constants.js';
import type { ManualRefundBody, RefundListQueryInput, RejectRefundBody } from '../dto/schemas.js';
import {
  bookingNotFound,
  nothingToRefund,
  refundExceedsCaptured,
  refundNotFound,
  refundNotPending,
} from '../errors.js';
import {
  BOOKINGS_REPOSITORY,
  RefundCapError,
  type BookingsRepository,
} from '../repositories/bookings.repository.js';
import type { RefundRecord, TxAudit } from '../repositories/records.js';

export interface AdminRefundView {
  id: string;
  bookingId: string;
  bookingCode: string;
  amountPaise: number;
  reason: string | null;
  status: RefundRecord['status'];
  policySnapshot: Record<string, unknown>;
  createdAt: string;
}

export const toRefundView = (r: RefundRecord, bookingCode: string): AdminRefundView => ({
  id: r.id,
  bookingId: r.bookingId,
  bookingCode,
  amountPaise: r.amountPaise,
  reason: r.reason,
  status: r.status,
  policySnapshot: r.policySnapshot,
  createdAt: r.createdAt.toISOString(),
});

const auditOf =
  (action: string, meta: AuditMeta, extra: Record<string, unknown> = {}) =>
  (before: RefundRecord | null, after: RefundRecord | null): TxAudit => ({
    action,
    targetType: 'refund',
    targetId: (after ?? before)!.id,
    requestId: meta.requestId,
    ip: meta.ip,
    before: before && { status: before.status, amountPaise: before.amountPaise },
    after: after && {
      status: after.status,
      amountPaise: after.amountPaise,
      bookingId: after.bookingId,
      ...extra,
    },
  });

/**
 * The money-out side of the admin console (permission `bookings.refund`, checked on the controller). Every write commits
 * its audit row in the same transaction as the change. Approving or creating a refund only RECORDS the decision and
 * enqueues the work: the gateway is called by the `refund.process` job, never by the request.
 */
@Injectable()
export class AdminRefundsService {
  private readonly clock: Clock;

  constructor(
    @Inject(BOOKINGS_REPOSITORY) private readonly repo: BookingsRepository,
    @Optional() @Inject(BOOKING_CLOCK) clock?: Clock,
  ) {
    this.clock = clock ?? systemClock;
  }

  /**
   * One manual refund = one key, so a double click or a retried request never refunds twice. With an `Idempotency-Key` the key
   * is that header (scoped to the admin); without one it is derived from admin + booking + amount + reason inside a short
   * window (MANUAL_REFUND_DEDUPE_SECONDS), after which the same request is a new, deliberate refund.
   */
  private manualKey(actorId: string, bookingId: string, body: ManualRefundBody, header?: string) {
    const digest = (v: string) => createHash('sha256').update(v).digest('hex').slice(0, 40);
    if (header) return `manual:key:${digest(`${actorId}\n${header}`)}`;
    const bucket = Math.floor(this.clock().getTime() / (MANUAL_REFUND_DEDUPE_SECONDS * 1000));
    const same = [actorId, bookingId, body.amountPaise, body.reason].join('\n');
    return `manual:auto:${digest(same)}:${bucket}`;
  }

  async list(q: RefundListQueryInput): Promise<Page<AdminRefundView>> {
    const page = parsePageQuery<{ ts: string; id: string }>(q, {
      defaultLimit: BOOKINGS_DEFAULT_LIMIT,
      maxLimit: 100,
      validate: (v): v is { ts: string; id: string } =>
        typeof v.ts === 'string' && typeof v.id === 'string',
    });
    const rows = await this.repo.listRefundsAdmin({
      status: q.status,
      after: page.after,
      limit: page.fetchLimit,
    });
    const built = buildPage(rows, page.limit, (r) => ({ ts: r.cursorTs, id: r.record.id }));
    return {
      items: built.items.map((r) => toRefundView(r.record, r.bookingCode)),
      nextCursor: built.nextCursor,
    };
  }

  private async viewOf(refund: RefundRecord): Promise<AdminRefundView> {
    const booking = await this.repo.findById(refund.bookingId);
    return toRefundView(refund, booking?.code ?? '');
  }

  private async notPending(id: string) {
    const current = await this.repo.findRefund(id);
    return current ? refundNotPending(current.status) : refundNotFound();
  }

  /** `bookings.refund` is the approval right; the approver is recorded (`approved_by`) and may be the requester. */
  async approve(actor: AuthUser, id: string, meta: AuditMeta): Promise<AdminRefundView> {
    const done = await this.repo.decideRefund(
      id,
      { kind: 'approve', actorId: actor.id },
      auditOf('refunds.approve', meta),
    );
    if (!done.ok) throw done.reason === 'not_found' ? refundNotFound() : await this.notPending(id);
    return this.viewOf(done.value);
  }

  /** Rejecting leaves the booking as it is (e.g. `cancelled`) and notes it in the booking's event trail. */
  async reject(
    actor: AuthUser,
    id: string,
    body: RejectRefundBody,
    meta: AuditMeta,
  ): Promise<AdminRefundView> {
    const done = await this.repo.decideRefund(
      id,
      { kind: 'reject', actorId: actor.id, reason: body.reason, requestId: meta.requestId },
      auditOf('refunds.reject', meta, { reason: body.reason }),
    );
    if (!done.ok) throw done.reason === 'not_found' ? refundNotFound() : await this.notPending(id);
    return this.viewOf(done.value);
  }

  /**
   * A refund by hand (a quality issue), for any booking that holds captured money. Capped by captured minus already
   * refunded (and, last word, by the SQL trigger under concurrency). Above the policy threshold it waits for approval,
   * otherwise it is executed straight away.
   */
  async manual(
    actor: AuthUser,
    bookingId: string,
    body: ManualRefundBody,
    meta: AuditMeta,
    idempotencyKey?: string,
  ): Promise<AdminRefundView> {
    const booking = await this.repo.findById(bookingId);
    if (!booking) throw bookingNotFound();
    const key = this.manualKey(actor.id, bookingId, body, idempotencyKey);
    // A repeat of a request that already created its refund answers with that refund (the cap check below would
    // otherwise see the money as spent and refuse it).
    const done = (await this.repo.listRefunds(bookingId)).find((r) => r.idempotencyKey === key);
    if (done) return toRefundView(done, booking.code);
    const [money, policy] = await Promise.all([
      this.repo.paymentSummary(bookingId),
      this.repo.getActiveRefundPolicy(),
    ]);
    if (!money.paymentId) throw nothingToRefund();
    if (body.amountPaise > money.capturedPaise - money.refundedPaise) throw refundExceedsCaptured();
    const requiresApproval = body.amountPaise > policy.data.adminApprovalAbovePaise;
    try {
      const { refund } = await this.repo.createRefund(
        {
          paymentId: money.paymentId,
          bookingId,
          amountPaise: body.amountPaise,
          reason: body.reason,
          status: requiresApproval ? 'pending_approval' : 'requested',
          policySnapshot: {
            amountPaise: body.amountPaise,
            percentBps: Math.round((body.amountPaise * 10_000) / money.capturedPaise),
            rule: 'manual',
            capturedPaise: money.capturedPaise,
            alreadyRefundedPaise: money.refundedPaise,
            requiresApproval,
            policyVersion: policy.version,
            trigger: 'manual',
          },
          requestedBy: actor.id,
          idempotencyKey: key,
        },
        {
          audit: {
            actorId: actor.id,
            build: (r) => auditOf('refunds.manual_create', meta, { reason: body.reason })(null, r),
          },
        },
      );
      return toRefundView(refund, booking.code);
    } catch (err) {
      if (err instanceof RefundCapError) throw refundExceedsCaptured();
      throw err;
    }
  }
}
