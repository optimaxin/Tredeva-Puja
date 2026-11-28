import { Inject, Injectable, Optional } from '@nestjs/common';
import { buildPage, parsePageQuery } from '../../common/pagination/cursor.js';
import type { AuditMeta } from '../admin/audit/audit-context.js';
import type { AuthUser } from '../auth/auth.types.js';
import { BookingTransitions } from '../bookings/booking-transitions.service.js';
import { BOOKING_CLOCK, systemClock, type Clock } from '../bookings/clock.js';
import { bookingNotFound } from '../bookings/errors.js';
import {
  BOOKINGS_REPOSITORY,
  BookingNotFoundError,
  type BookingsRepository,
} from '../bookings/repositories/bookings.repository.js';
import type { BookingRecord } from '../bookings/repositories/records.js';
import { DISPATCH_WINDOW_HOURS, JOBS_DEFAULT_LIMIT, OTP_VISIBLE_STATUSES } from './constants.js';
import { DispatchService } from './dispatch.service.js';
import { DoorOtpService } from './door-otp.service.js';
import type { AdminQueueQueryInput, OtpResetBody, UnassignBody } from './dto/schemas.js';
import { dispatchNotAvailable } from './errors.js';
import {
  DISPATCH_REPOSITORY,
  type AuditInput,
  type DispatchRepository,
  type DispatchRunRecord,
} from './repositories/dispatch.repository.js';

const ADMIN_CANDIDATES = 10;

const runView = (r: DispatchRunRecord, offerCount: number) => ({
  id: r.id,
  status: r.status,
  source: r.source,
  startedAt: r.startedAt.toISOString(),
  finishedAt: r.finishedAt?.toISOString() ?? null,
  finishReason: r.finishReason,
  offerCount,
});

const bookingSummary = (b: BookingRecord) => ({
  id: b.id,
  code: b.code,
  status: b.status,
  mode: b.mode,
  scheduledFor: b.scheduledFor.toISOString(),
  city: b.city ?? '',
  pincode: b.pincode,
  language: b.language,
  panditId: b.panditId,
});

/** Admin side of dispatch (`dispatch.manage` is enforced on the controllers). Every write is audited in its own transaction. */
@Injectable()
export class AdminDispatchService {
  private readonly clock: Clock;

  constructor(
    @Inject(DISPATCH_REPOSITORY) private readonly repo: DispatchRepository,
    @Inject(BOOKINGS_REPOSITORY) private readonly bookings: BookingsRepository,
    private readonly dispatch: DispatchService,
    private readonly otp: DoorOtpService,
    private readonly transitions: BookingTransitions,
    @Optional() @Inject(BOOKING_CLOCK) clock?: Clock,
  ) {
    this.clock = clock ?? systemClock;
  }

  /** Confirmed unassigned bookings inside the dispatch window, or whose latest run ended `manual`. */
  async queue(q: AdminQueueQueryInput) {
    const page = parsePageQuery<{ ts: string; id: string }>(q, {
      defaultLimit: JOBS_DEFAULT_LIMIT,
      maxLimit: 100,
      validate: (v): v is { ts: string; id: string } =>
        typeof v.ts === 'string' && typeof v.id === 'string',
    });
    const rows = await this.repo.listQueue({
      now: this.clock(),
      windowHours: DISPATCH_WINDOW_HOURS,
      after: page.after,
      limit: page.fetchLimit,
    });
    const built = buildPage(rows, page.limit, (r) => ({ ts: r.cursorTs, id: r.booking.id }));
    const items = await Promise.all(
      built.items.map(async (r) => ({
        booking: bookingSummary(r.booking),
        state: r.latestRun?.status === 'manual' ? 'manual' : r.latestRun?.status === 'active' ? 'offering' : 'waiting',
        run: r.latestRun
          ? runView(r.latestRun, (await this.repo.listOffers(r.latestRun.id)).length)
          : null,
      })),
    );
    return { items, nextCursor: built.nextCursor };
  }

  /** The run history with its offers timeline, plus today's ranked candidates (while the booking is unassigned). */
  async view(bookingId: string) {
    const booking = await this.bookings.findById(bookingId);
    if (!booking) throw bookingNotFound();
    const runs = await this.repo.listRuns(bookingId);
    const withOffers = await Promise.all(
      runs.map(async (r) => {
        const offers = await this.repo.listOffers(r.id);
        return {
          ...runView(r, offers.length),
          excludedPanditIds: r.excludedPanditIds,
          offers: await Promise.all(
            offers.map(async (o) => ({
              id: o.id,
              panditId: o.panditId,
              panditName: (await this.repo.findPanditById(o.panditId))?.fullName ?? null,
              rank: o.rank,
              status: o.status,
              offeredAt: o.offeredAt.toISOString(),
              expiresAt: o.expiresAt.toISOString(),
              respondedAt: o.respondedAt?.toISOString() ?? null,
              rejectReason: o.rejectReason,
            })),
          ),
        };
      }),
    );
    const open = booking.status === 'confirmed' && !booking.panditId;
    const ranked = open ? await this.dispatch.rank(booking, [], ADMIN_CANDIDATES) : [];
    const candidates = await Promise.all(
      ranked.map(async (c) => ({
        panditId: c.panditId,
        panditName: (await this.repo.findPanditById(c.panditId))?.fullName ?? null,
        score: c.score,
        distanceKm: c.distanceKm,
        jobsLast7d: c.jobsLast7d,
        rating: c.rating,
      })),
    );
    return {
      booking: bookingSummary(booking),
      activeRun: withOffers.find((r) => r.status === 'active') ?? null,
      runs: withOffers,
      candidates,
    };
  }

  private audit(action: string, actor: AuthUser, meta: AuditMeta, bookingId: string, extra: object = {}): AuditInput {
    return {
      actorId: actor.id,
      entry: {
        action,
        targetType: 'booking',
        targetId: bookingId,
        requestId: meta.requestId,
        ip: meta.ip,
        before: null,
        after: extra,
      },
    };
  }

  async forceStart(actor: AuthUser, bookingId: string, meta: AuditMeta) {
    if (!(await this.bookings.findById(bookingId))) throw bookingNotFound();
    await this.dispatch.forceStart(bookingId, this.audit('dispatch.start', actor, meta, bookingId));
    return this.view(bookingId);
  }

  /** Un-assigns the pandit (`pandit_assigned` only); the outbox then starts a new run excluding that pandit. */
  async unassign(actor: AuthUser, bookingId: string, body: UnassignBody, meta: AuditMeta) {
    try {
      await this.transitions.apply(
        bookingId,
        'unassign_pandit',
        { userId: actor.id, role: 'admin' },
        {
          reason: body.reason,
          requestId: meta.requestId,
          audit: (before, after) => ({
            action: 'dispatch.unassign',
            targetType: 'booking',
            targetId: bookingId,
            requestId: meta.requestId,
            ip: meta.ip,
            before: { status: before.status, panditId: before.panditId },
            after: { status: after.status, reason: body.reason },
          }),
        },
      );
    } catch (err) {
      if (err instanceof BookingNotFoundError) throw bookingNotFound();
      throw err;
    }
    return this.view(bookingId);
  }

  /** `POST /admin/bookings/:id/otp/reset`: a new code, attempts and lock cleared (only while the OTP is live). */
  async resetOtp(actor: AuthUser, bookingId: string, body: OtpResetBody, meta: AuditMeta): Promise<void> {
    const booking = await this.bookings.findById(bookingId);
    if (!booking) throw bookingNotFound();
    if (!OTP_VISIBLE_STATUSES.includes(booking.status)) throw dispatchNotAvailable('otp_not_active');
    await this.otp.reset(
      bookingId,
      this.audit('bookings.otp.reset', actor, meta, bookingId, { reason: body.reason ?? null }),
    );
  }
}
