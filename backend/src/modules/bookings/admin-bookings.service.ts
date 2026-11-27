import { Inject, Injectable } from '@nestjs/common';
import { buildPage, parsePageQuery, type Page } from '../../common/pagination/cursor.js';
import type { AuditMeta } from '../admin/audit/audit-context.js';
import type { AuthUser } from '../auth/auth.types.js';
import { BookingCancellationService } from './booking-cancellation.service.js';
import { BookingTransitions } from './booking-transitions.service.js';
import {
  BookingViewService,
  type AdminBookingDetail,
  type AdminBookingSummary,
} from './booking-view.service.js';
import { BOOKINGS_DEFAULT_LIMIT } from './constants.js';
import type { AdminBookingListQueryInput, AssignBody, CancelBody } from './dto/schemas.js';
import { bookingNotFound, panditNotFound, panditUnavailable } from './errors.js';
import { addIstDays, istInstant } from './ist.js';
import type { RefundPreview } from './refund-rules.js';
import {
  BOOKINGS_REPOSITORY,
  BookingNotFoundError,
  PanditOverlapError,
  type BookingsRepository,
} from './repositories/bookings.repository.js';
import type { BookingRecord, TxAudit } from './repositories/records.js';

const summary = (b: BookingRecord) => ({
  status: b.status,
  panditId: b.panditId,
  cancelledBy: b.cancelledBy,
  cancelReason: b.cancelReason,
});

/**
 * Admin side of bookings (permission bookings.manage is enforced on the controller). Every write commits its audit
 * row in the same transaction as the status change.
 */
@Injectable()
export class AdminBookingsService {
  constructor(
    @Inject(BOOKINGS_REPOSITORY) private readonly repo: BookingsRepository,
    private readonly transitions: BookingTransitions,
    private readonly cancellation: BookingCancellationService,
    private readonly view: BookingViewService,
  ) {}

  async list(q: AdminBookingListQueryInput): Promise<Page<AdminBookingSummary>> {
    const page = parsePageQuery<{ ts: string; id: string }>(q, {
      defaultLimit: BOOKINGS_DEFAULT_LIMIT,
      maxLimit: 100,
      validate: (v): v is { ts: string; id: string } =>
        typeof v.ts === 'string' && typeof v.id === 'string',
    });
    const rows = await this.repo.adminList({
      status: q.status,
      q: q.q || undefined,
      from: q.from ? istInstant(q.from, 0) : undefined,
      // `to` is a calendar day, inclusive.
      to: q.to ? istInstant(addIstDays(q.to, 1), 0) : undefined,
      after: page.after,
      limit: page.fetchLimit,
    });
    const built = buildPage(rows, page.limit, (r) => ({ ts: r.cursorTs, id: r.record.id }));
    return {
      items: await this.view.adminSummaries(built.items.map((r) => r.record)),
      nextCursor: built.nextCursor,
    };
  }

  async get(id: string): Promise<AdminBookingDetail> {
    const b = await this.repo.findById(id);
    if (!b) throw bookingNotFound();
    return this.view.adminDetail(b);
  }

  private audit(action: string, meta: AuditMeta, extra: object = {}) {
    return (before: BookingRecord, after: BookingRecord): TxAudit => ({
      action,
      targetType: 'booking',
      targetId: before.id,
      requestId: meta.requestId,
      ip: meta.ip,
      before: summary(before),
      after: { ...summary(after), ...extra },
    });
  }

  /** Assign by hand (only a `confirmed` booking). The DB exclusion constraint is the last word on double booking. */
  async assign(
    actor: AuthUser,
    id: string,
    body: AssignBody,
    meta: AuditMeta,
  ): Promise<AdminBookingDetail> {
    const pandit = await this.repo.findPanditForAssign(body.panditId);
    if (!pandit) throw panditNotFound();
    if (pandit.status !== 'approved') throw panditUnavailable();
    try {
      const done = await this.transitions.apply(
        id,
        'assign_pandit',
        { userId: actor.id, role: 'admin' },
        {
          panditId: body.panditId,
          requestId: meta.requestId,
          audit: this.audit('bookings.assign', meta),
        },
      );
      return await this.view.adminDetail(done.booking);
    } catch (err) {
      if (err instanceof PanditOverlapError) throw panditUnavailable();
      if (err instanceof BookingNotFoundError) throw bookingNotFound();
      throw err;
    }
  }

  async cancel(
    actor: AuthUser,
    id: string,
    body: CancelBody,
    meta: AuditMeta,
  ): Promise<{ booking: AdminBookingDetail; refundPreview: RefundPreview }> {
    const result = await this.cancellation.cancel(id, 'admin', actor.id, body.reason, {
      requestId: meta.requestId,
      audit: this.audit('bookings.cancel', meta, { reason: body.reason }),
    });
    return {
      booking: await this.view.adminDetail(result.booking),
      refundPreview: result.refundPreview,
    };
  }
}
