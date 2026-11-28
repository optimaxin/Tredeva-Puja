import { HttpException, Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { ENV } from '../../config/config.module.js';
import type { Env } from '../../config/env.schema.js';
import type { CandidateSnapshotRow, DispatchRunSource } from '../../db/schema/dispatch.js';
import { JOB_QUEUE, type JobQueue } from '../../queue/job-queue.js';
import { BookingTransitions } from '../bookings/booking-transitions.service.js';
import { BOOKING_CLOCK, systemClock, type Clock } from '../bookings/clock.js';
import { panditUnavailable } from '../bookings/errors.js';
import { addMinutes, istParts } from '../bookings/ist.js';
import {
  BOOKINGS_REPOSITORY,
  BookingNotFoundError,
  PanditOverlapError,
  type BookingsRepository,
} from '../bookings/repositories/bookings.repository.js';
import type { BookingRecord } from '../bookings/repositories/records.js';
import { covers } from '../bookings/slots/compute-slots.js';
import {
  CATALOG_REPOSITORY,
  type CatalogRepository,
} from '../catalog/repositories/catalog.repository.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { REALTIME_PUBLISHER, type RealtimePublisher } from '../notifications/realtime-publisher.js';
import {
  DISPATCH_JOB,
  DISPATCH_TOP_N,
  DISPATCH_WINDOW_HOURS,
  OFFER_TTL_SECONDS,
  ONLINE_REQUIRED_WITHIN_MINUTES,
  offerTimeoutJobId,
  startJobId,
} from './constants.js';
import { dispatchNotAvailable, offerExpired, offerNotFound, offerTaken } from './errors.js';
import { JobViewService } from './job-view.service.js';
import { rankCandidates } from './ranking.js';
import {
  DISPATCH_REPOSITORY,
  type AuditInput,
  type DispatchOfferRecord,
  type DispatchRepository,
  type DispatchRunRecord,
  type PanditRef,
} from './repositories/dispatch.repository.js';
import type { RejectBody } from './dto/schemas.js';

export type StartResult =
  | { kind: 'started'; run: DispatchRunRecord }
  | { kind: 'manual'; run: DispatchRunRecord }
  | { kind: 'exists'; run: DispatchRunRecord }
  | { kind: 'skipped'; reason: string };

export interface StartOptions {
  excludePanditIds?: string[];
  /** Admin start: written in the same transaction as the run. */
  audit?: AuditInput;
}

export interface StartJob {
  bookingId: string;
  source?: DispatchRunSource;
  excludePanditIds?: string[];
}

const TIMEOUT_RETRY = { attempts: 5, backoff: { type: 'fixed' as const, delayMs: 2000 } };
const START_RETRY = { attempts: 5, backoff: { type: 'exponential' as const, delayMs: 10_000 } };

const code = (e: unknown): string | undefined =>
  e instanceof HttpException ? (e.getResponse() as { code?: string }).code : undefined;

/**
 * Matching and sequential offers (docs/PHASE6_CONTRACT.md, decisions 1 to 4). A run is a snapshot of the ranked top N;
 * offers go to one pandit at a time (60 s each, a delayed `dispatch.offer-timeout` job closes it and offers the next).
 * Every step is idempotent and self-healing: `advance` looks at the stored state only, so a retried job or a duplicate
 * call can never double-offer (partial unique index) and a lost timer is re-created.
 */
@Injectable()
export class DispatchService {
  private readonly logger = new Logger('Dispatch');
  private readonly clock: Clock;

  constructor(
    @Inject(DISPATCH_REPOSITORY) private readonly repo: DispatchRepository,
    @Inject(BOOKINGS_REPOSITORY) private readonly bookings: BookingsRepository,
    private readonly transitions: BookingTransitions,
    @Inject(CATALOG_REPOSITORY) private readonly catalog: CatalogRepository,
    private readonly notifications: NotificationsService,
    @Inject(REALTIME_PUBLISHER) private readonly realtime: RealtimePublisher,
    @Inject(JOB_QUEUE) private readonly queue: JobQueue,
    private readonly view: JobViewService,
    @Inject(ENV) private readonly env: Env,
    @Optional() @Inject(BOOKING_CLOCK) clock?: Clock,
  ) {
    this.clock = clock ?? systemClock;
  }

  get enabled(): boolean {
    return this.env.DISPATCH_ENABLED;
  }

  // ------------------------------------------------------------------ starting
  /** Outbox `booking.confirmed`: start now when the slot is inside the window, else schedule `dispatch.start`. */
  async onBookingConfirmed(bookingId: string): Promise<'started' | 'scheduled' | 'skipped'> {
    return this.startOrSchedule(bookingId, 'confirmed', []);
  }

  async startOrSchedule(
    bookingId: string,
    source: DispatchRunSource,
    excludePanditIds: string[],
  ): Promise<'started' | 'scheduled' | 'skipped'> {
    if (!this.enabled) return 'skipped';
    const booking = await this.bookings.findById(bookingId);
    if (!booking || booking.status !== 'confirmed' || booking.panditId) return 'skipped';
    const now = this.clock();
    const startAt = addMinutes(booking.scheduledFor, -DISPATCH_WINDOW_HOURS * 60);
    if (startAt > now) {
      const job: StartJob = {
        bookingId,
        source: source === 'unassign' ? 'unassign' : 'scheduled',
        excludePanditIds,
      };
      await this.queue.add(DISPATCH_JOB.start, job, {
        delayMs: startAt.getTime() - now.getTime(),
        jobId: startJobId(bookingId, startAt.getTime()),
        ...START_RETRY,
      });
      return 'scheduled';
    }
    const res = await this.start(bookingId, source, { excludePanditIds });
    return res.kind === 'skipped' ? 'skipped' : 'started';
  }

  /** The delayed `dispatch.start` job. */
  async onStartJob(job: StartJob): Promise<void> {
    if (!this.enabled) return;
    await this.start(job.bookingId, job.source ?? 'scheduled', {
      excludePanditIds: job.excludePanditIds,
    });
  }

  /**
   * Ranks the candidates and opens a run. `skipped` when the booking is not `confirmed` and unassigned or dispatch is
   * disabled (admin force start passes `force` through `audit` and treats a skip as 409).
   */
  async start(
    bookingId: string,
    source: DispatchRunSource,
    opts: StartOptions = {},
  ): Promise<StartResult> {
    if (!this.enabled && source !== 'admin') return { kind: 'skipped', reason: 'disabled' };
    const booking = await this.bookings.findById(bookingId);
    if (!booking) return { kind: 'skipped', reason: 'not_found' };
    if (booking.status !== 'confirmed' || booking.panditId) {
      return { kind: 'skipped', reason: 'not_confirmed_or_assigned' };
    }
    const existing = await this.repo.findActiveRun(bookingId);
    if (existing) return { kind: 'exists', run: existing };

    const excluded = opts.excludePanditIds ?? [];
    const ranked = await this.rank(booking, excluded);
    const snapshot: CandidateSnapshotRow[] = ranked.map(({ userId: _u, ...row }) => {
      void _u;
      return row;
    });
    const now = this.clock();
    if (ranked.length === 0) {
      const { run, created } = await this.repo.createRun(
        {
          bookingId,
          source,
          excludedPanditIds: excluded,
          candidateSnapshot: [],
          status: 'manual',
          finishReason: 'no_candidates',
          now,
        },
        opts.audit,
      );
      if (created) await this.notifyManual(booking, run, source === 'unassign' ? 'unassigned' : 'no_candidates');
      return { kind: 'manual', run };
    }
    const { run, created } = await this.repo.createRun(
      {
        bookingId,
        source,
        excludedPanditIds: excluded,
        candidateSnapshot: snapshot,
        status: 'active',
        finishReason: null,
        now,
      },
      opts.audit,
    );
    if (!created) return { kind: 'exists', run };
    await this.advance(run.id);
    return { kind: 'started', run };
  }

  /** Eligible (SQL + the Phase 5 weekly-window rule) and ranked, top N. Also used by the admin view. */
  async rank(booking: BookingRecord, excludePanditIds: string[], topN: number = DISPATCH_TOP_N) {
    const puja = await this.catalog.findPujaById(booking.pujaTypeId);
    if (!puja) return [];
    const now = this.clock();
    const start = istParts(booking.scheduledFor);
    const startMinute = start.hour * 60 + start.minute;
    const rows = await this.repo.findCandidates({
      bookingId: booking.id,
      pujaSlug: puja.slug,
      mode: booking.mode,
      language: booking.language,
      scheduledFor: booking.scheduledFor,
      durationMinutes: booking.durationMinutes,
      bufferMinutes: booking.bufferMinutes,
      point:
        booking.mode === 'offline' && booking.latitude !== null && booking.longitude !== null
          ? { latitude: booking.latitude, longitude: booking.longitude }
          : null,
      istDate: start.date,
      requireOnline:
        booking.scheduledFor.getTime() - now.getTime() <= ONLINE_REQUIRED_WITHIN_MINUTES * 60_000,
      excludePanditIds,
      now,
    });
    // An offline booking without coordinates cannot be matched by radius: nobody is eligible (admin assigns).
    if (booking.mode === 'offline' && booking.latitude === null) return [];
    const eligible = rows.filter((c) =>
      covers(
        { panditId: c.panditId, weekly: c.weekly, blockedDates: [] },
        start.weekday,
        startMinute - booking.bufferMinutes,
        startMinute + booking.durationMinutes,
      ),
    );
    return rankCandidates(eligible, topN);
  }

  // ------------------------------------------------------------------ offers
  /** Offers to the next ranked pandit, or finishes the run as `manual`. Safe to call any number of times. */
  async advance(runId: string): Promise<void> {
    for (let guard = 0; guard <= DISPATCH_TOP_N + 1; guard++) {
      const run = await this.repo.findRun(runId);
      if (run?.status !== 'active') return;
      const booking = await this.bookings.findById(run.bookingId);
      if (!booking || booking.status !== 'confirmed' || booking.panditId) {
        await this.repo.finishRun(runId, ['active'], 'cancelled', 'booking_changed', this.clock());
        await this.closeOpenOffers(runId);
        return;
      }
      const offers = await this.repo.listOffers(runId);
      const open = offers.find((o) => o.status === 'offered');
      if (open) return void (await this.scheduleTimeout(open));
      if (offers.some((o) => o.status === 'accepted')) return; // an assignment is in flight
      const tried = new Set(offers.map((o) => o.panditId));
      const index = run.candidateSnapshot.findIndex((c) => !tried.has(c.panditId));
      if (index < 0) return void (await this.exhaust(run, booking));
      const placed = await this.offerTo(run, booking, run.candidateSnapshot[index]!, index + 1);
      if (placed) return;
    }
  }

  /** Creates the offer. False when the pandit cannot take it right now (the loop moves to the next one). */
  private async offerTo(
    run: DispatchRunRecord,
    booking: BookingRecord,
    candidate: CandidateSnapshotRow,
    rank: number,
  ): Promise<boolean> {
    const now = this.clock();
    const offer = await this.repo.createOffer({
      runId: run.id,
      bookingId: run.bookingId,
      panditId: candidate.panditId,
      rank,
      offeredAt: now,
      expiresAt: new Date(now.getTime() + OFFER_TTL_SECONDS * 1000),
    });
    if (!offer) return true; // another caller placed an offer for this run: nothing to do
    const pandit = await this.repo.findPanditById(candidate.panditId);
    if (!pandit || pandit.status !== 'approved') {
      await this.repo.resolveOffer(offer.id, ['offered'], 'failed', this.clock());
      return false;
    }
    await this.scheduleTimeout(offer);
    await this.announce(offer, booking, pandit);
    return true;
  }

  private scheduleTimeout(offer: DispatchOfferRecord): Promise<void> {
    const delayMs = Math.max(0, offer.expiresAt.getTime() - this.clock().getTime());
    return this.queue.add(
      DISPATCH_JOB.offerTimeout,
      { offerId: offer.id },
      { delayMs, jobId: offerTimeoutJobId(offer.id), ...TIMEOUT_RETRY },
    );
  }

  /** Tells the pandit (push/email via notify, plus the socket). Failures here never undo the offer. */
  private async announce(offer: DispatchOfferRecord, booking: BookingRecord, pandit: PanditRef) {
    try {
      const puja = await this.view.puja(booking);
      await this.notifications.notify(
        pandit.userId,
        'offer_new',
        {
          offerId: offer.id,
          bookingId: booking.id,
          code: booking.code,
          pujaNameEn: puja.nameEn,
          pujaNameHi: puja.nameHi,
          scheduledFor: booking.scheduledFor.toISOString(),
          city: booking.city,
          expiresAt: offer.expiresAt.toISOString(),
        },
        { dedupeKey: `offer:${offer.id}` },
      );
      await this.realtime.emitToUser(pandit.userId, 'offer.new', await this.view.offer(offer, booking));
    } catch (err) {
      this.logger.warn(`offer announce failed: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  /** `dispatch.offer-timeout`. */
  async expireOffer(offerId: string): Promise<void> {
    const offer = await this.repo.findOffer(offerId);
    if (!offer) return;
    if (offer.status === 'offered') {
      if (offer.expiresAt > this.clock()) throw new Error('offer has not expired yet');
      const closed = await this.repo.resolveOffer(offerId, ['offered'], 'expired', this.clock());
      if (closed) await this.emitOfferExpired(closed);
    }
    await this.advance(offer.runId);
  }

  private async emitOfferExpired(offer: DispatchOfferRecord): Promise<void> {
    const pandit = await this.repo.findPanditById(offer.panditId);
    if (pandit) await this.realtime.emitToUser(pandit.userId, 'offer.expired', { offerId: offer.id });
  }

  private async closeOpenOffers(runId: string): Promise<void> {
    for (const o of await this.repo.cancelOpenOffers(runId, this.clock())) {
      await this.emitOfferExpired(o);
    }
  }

  private async exhaust(run: DispatchRunRecord, booking: BookingRecord): Promise<void> {
    const done = await this.repo.finishRun(run.id, ['active'], 'manual', 'exhausted', this.clock());
    if (done) await this.notifyManual(booking, done, 'exhausted');
  }

  private async notifyManual(
    booking: BookingRecord,
    run: DispatchRunRecord,
    reason: 'no_candidates' | 'exhausted' | 'unassigned',
  ): Promise<void> {
    try {
      await this.notifications.notifyStaff(
        'dispatch.manage',
        'dispatch_manual_needed',
        {
          bookingId: booking.id,
          code: booking.code,
          scheduledFor: booking.scheduledFor.toISOString(),
          reason,
        },
        { dedupeKey: `manual:${run.id}` },
      );
    } catch (err) {
      this.logger.warn(`manual-needed notice failed: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  // ------------------------------------------------------------------ pandit answers
  /** Accept: claim the offer under a row lock, then assign through the state machine. Idempotent per offer. */
  async accept(pandit: PanditRef, offerId: string): Promise<BookingRecord> {
    const claim = await this.repo.claimOffer(offerId, pandit.id, this.clock());
    if (claim.kind === 'not_found') throw offerNotFound();
    if (claim.kind === 'expired') {
      await this.expireOffer(offerId).catch(() => undefined);
      throw offerExpired();
    }
    if (claim.kind === 'taken') throw offerTaken();
    return this.assign(claim.offer, pandit);
  }

  private async assign(offer: DispatchOfferRecord, pandit: PanditRef): Promise<BookingRecord> {
    const current = await this.bookings.findById(offer.bookingId);
    if (current?.panditId === pandit.id && current.status !== 'confirmed') return current;
    if (pandit.status !== 'approved') {
      await this.repo.resolveOffer(offer.id, ['accepted'], 'failed', this.clock());
      await this.advance(offer.runId);
      throw panditUnavailable();
    }
    try {
      const done = await this.transitions.apply(
        offer.bookingId,
        'assign_pandit',
        { userId: null, role: 'system' },
        {
          panditId: pandit.id,
          idempotencyKey: `dispatch-assign:${offer.id}`,
          extra: { offerId: offer.id, runId: offer.runId },
        },
      );
      await this.repo.finishRun(offer.runId, ['active'], 'assigned', 'offer_accepted', this.clock());
      return done.booking;
    } catch (err) {
      if (err instanceof PanditOverlapError) {
        // The pandit got busy since the offer: the DB exclusion constraint refused. Next candidate.
        await this.repo.resolveOffer(offer.id, ['accepted'], 'failed', this.clock());
        await this.advance(offer.runId);
        throw panditUnavailable();
      }
      if (err instanceof BookingNotFoundError || code(err) === 'INVALID_TRANSITION') {
        await this.repo.resolveOffer(offer.id, ['accepted'], 'cancelled', this.clock());
        throw offerTaken();
      }
      throw err;
    }
  }

  /** Reject: idempotent (a repeat of a settled offer is fine); rejecting after accepting is 409. */
  async reject(pandit: PanditRef, offerId: string, body: RejectBody): Promise<void> {
    const offer = await this.repo.findOffer(offerId);
    if (!offer || offer.panditId !== pandit.id) throw offerNotFound();
    if (offer.status === 'accepted') throw offerTaken();
    const closed = await this.repo.resolveOffer(offerId, ['offered'], 'rejected', this.clock(), {
      rejectReason: body.reason,
      rejectNote: body.note ?? null,
    });
    if (closed) await this.advance(offer.runId);
  }

  // ------------------------------------------------------------------ cancelling
  /** Closes the booking's active run and its open offers (booking cancelled, or an admin assigned by hand). */
  async cancelRun(bookingId: string, reason: string): Promise<boolean> {
    const run = await this.repo.findActiveRun(bookingId);
    if (!run) return false;
    const done = await this.repo.finishRun(run.id, ['active'], 'cancelled', reason, this.clock());
    await this.closeOpenOffers(run.id);
    return done !== null;
  }

  /** Admin force start: only for a confirmed, unassigned booking without an active run. */
  async forceStart(bookingId: string, audit: AuditInput): Promise<StartResult> {
    const res = await this.start(bookingId, 'admin', { audit });
    if (res.kind === 'skipped') throw dispatchNotAvailable(res.reason);
    if (res.kind === 'exists') throw dispatchNotAvailable('already_active');
    return res;
  }
}
