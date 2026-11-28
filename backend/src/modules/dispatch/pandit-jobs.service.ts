import { HttpException, Inject, Injectable } from '@nestjs/common';
import { buildPage, parsePageQuery, type Page } from '../../common/pagination/cursor.js';
import { BOOKING_CLOCK, systemClock, type Clock } from '../bookings/clock.js';
import { Optional } from '@nestjs/common';
import type { BookingStatus } from '../../db/schema/bookings.js';
import type { AuthUser } from '../auth/auth.types.js';
import { BookingTransitions } from '../bookings/booking-transitions.service.js';
import {
  BOOKINGS_REPOSITORY,
  BookingNotFoundError,
  type BookingsRepository,
} from '../bookings/repositories/bookings.repository.js';
import type { BookingRecord } from '../bookings/repositories/records.js';
import type { BookingEvent } from '../bookings/state-machine.js';
import { JOBS_DEFAULT_LIMIT } from './constants.js';
import { DispatchService } from './dispatch.service.js';
import { DoorOtpService } from './door-otp.service.js';
import type { JobListQueryInput, RejectBody, StartBody } from './dto/schemas.js';
import { jobNotFound, panditNotApproved } from './errors.js';
import { JobViewService, type JobDetail, type JobSummary, type OfferView } from './job-view.service.js';
import {
  DISPATCH_REPOSITORY,
  type DispatchRepository,
  type PanditRef,
} from './repositories/dispatch.repository.js';

export type JobAction = 'depart' | 'arrive' | 'start' | 'complete';

interface ActionRule {
  event: BookingEvent;
  from: BookingStatus;
  /** Statuses that mean "already done": repeating the call returns the current job (idempotent by state). */
  done: readonly BookingStatus[];
}

const AFTER_COMPLETE: BookingStatus[] = ['completed', 'reviewed', 'refunded'];
const ACTIONS: Readonly<Record<JobAction, ActionRule>> = {
  depart: {
    event: 'pandit_depart',
    from: 'pandit_assigned',
    done: ['pandit_en_route', 'pandit_arrived', 'in_progress', ...AFTER_COMPLETE],
  },
  arrive: {
    event: 'pandit_arrive',
    from: 'pandit_en_route',
    done: ['pandit_arrived', 'in_progress', ...AFTER_COMPLETE],
  },
  start: { event: 'start', from: 'pandit_arrived', done: ['in_progress', ...AFTER_COMPLETE] },
  complete: { event: 'complete', from: 'in_progress', done: AFTER_COMPLETE },
};

/** The pandit's Jobs screen: offers, today's schedule, the lifecycle buttons (decisions 3, 5, 6, 7, 16). */
@Injectable()
export class PanditJobsService {
  private readonly clock: Clock;

  constructor(
    @Inject(DISPATCH_REPOSITORY) private readonly repo: DispatchRepository,
    @Inject(BOOKINGS_REPOSITORY) private readonly bookings: BookingsRepository,
    private readonly transitions: BookingTransitions,
    private readonly dispatch: DispatchService,
    private readonly otp: DoorOtpService,
    private readonly view: JobViewService,
    @Optional() @Inject(BOOKING_CLOCK) clock?: Clock,
  ) {
    this.clock = clock ?? systemClock;
  }

  /** The signed-in user's approved pandit profile, or 403. */
  async requirePandit(user: AuthUser): Promise<PanditRef> {
    const pandit = await this.repo.findPanditByUserId(user.id);
    if (pandit?.status !== 'approved') throw panditNotApproved();
    return pandit;
  }

  async offers(user: AuthUser): Promise<{ items: OfferView[] }> {
    const pandit = await this.requirePandit(user);
    const offers = await this.repo.listLiveOffers(pandit.id, this.clock());
    const items: OfferView[] = [];
    for (const o of offers) {
      const booking = await this.bookings.findById(o.bookingId);
      // An offer whose booking was cancelled or assigned elsewhere is dead even if its timer has not fired yet.
      if (booking?.status === 'confirmed' && !booking.panditId) items.push(await this.view.offer(o, booking));
    }
    return { items };
  }

  async accept(user: AuthUser, offerId: string): Promise<JobDetail> {
    const pandit = await this.requirePandit(user);
    const booking = await this.dispatch.accept(pandit, offerId);
    return this.view.detail(booking);
  }

  async reject(user: AuthUser, offerId: string, body: RejectBody): Promise<void> {
    await this.dispatch.reject(await this.requirePandit(user), offerId, body);
  }

  async list(user: AuthUser, q: JobListQueryInput): Promise<Page<JobSummary>> {
    const pandit = await this.requirePandit(user);
    const page = parsePageQuery<{ ts: string; id: string }>(q, {
      defaultLimit: JOBS_DEFAULT_LIMIT,
      maxLimit: 50,
      validate: (v): v is { ts: string; id: string } =>
        typeof v.ts === 'string' && typeof v.id === 'string',
    });
    const rows = await this.repo.listPanditJobs({
      panditId: pandit.id,
      scope: q.scope,
      now: this.clock(),
      after: page.after,
      limit: page.fetchLimit,
    });
    const built = buildPage(rows, page.limit, (r) => ({ ts: r.cursorTs, id: r.booking.id }));
    return {
      items: await Promise.all(built.items.map((r) => this.view.summary(r.booking))),
      nextCursor: built.nextCursor,
    };
  }

  private async owned(pandit: PanditRef, bookingId: string): Promise<BookingRecord> {
    const b = await this.bookings.findById(bookingId);
    if (b?.panditId !== pandit.id) throw jobNotFound();
    return b;
  }

  async detail(user: AuthUser, bookingId: string): Promise<JobDetail> {
    const pandit = await this.requirePandit(user);
    return this.view.detail(await this.owned(pandit, bookingId));
  }

  /** depart / arrive / start / complete. Repeating a finished step returns the current job. */
  async act(
    user: AuthUser,
    bookingId: string,
    action: JobAction,
    otp?: StartBody,
    requestId?: string | null,
  ): Promise<JobDetail> {
    const pandit = await this.requirePandit(user);
    const rule = ACTIONS[action];
    const before = await this.owned(pandit, bookingId);
    if (rule.done.includes(before.status)) return this.view.detail(before);
    if (action === 'start' && before.status === rule.from) {
      await this.otp.verify(bookingId, pandit.id, otp?.otp ?? '');
    }
    try {
      const done = await this.transitions.apply(
        bookingId,
        rule.event,
        { userId: user.id, role: 'pandit' },
        {
          requestId,
          // Inside the row lock: the job must still be this pandit's (an un-assign may have raced the request).
          prepare: async (_tx, locked) => {
            if (locked.panditId !== pandit.id) throw jobNotFound();
          },
        },
      );
      return this.view.detail(done.booking);
    } catch (err) {
      if (err instanceof BookingNotFoundError) throw jobNotFound();
      if (err instanceof HttpException && (err.getResponse() as { code?: string }).code === 'INVALID_TRANSITION') {
        // A double click: the first call won while this one waited for the lock.
        const now = await this.owned(pandit, bookingId);
        if (rule.done.includes(now.status)) return this.view.detail(now);
      }
      throw err;
    }
  }
}
