import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import type { BookingStatus } from '../../db/schema/bookings.js';
import { BOOKING_CLOCK, systemClock, type Clock } from '../bookings/clock.js';
import {
  BOOKINGS_REPOSITORY,
  type BookingsRepository,
} from '../bookings/repositories/bookings.repository.js';
import type { BookingRecord } from '../bookings/repositories/records.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { REALTIME_PUBLISHER, type RealtimePublisher } from '../notifications/realtime-publisher.js';
import { OTP_VISIBLE_STATUSES } from './constants.js';
import { DispatchService } from './dispatch.service.js';
import { DoorOtpService } from './door-otp.service.js';
import { JobViewService } from './job-view.service.js';
import { DISPATCH_REPOSITORY, type DispatchRepository } from './repositories/dispatch.repository.js';

export interface StatusChangeJob {
  bookingId: string;
  event?: string;
  to?: BookingStatus;
}

/**
 * Reactions to booking state changes, driven by the outbox (so they also fire for changes made by an admin or, in 6b, the
 * geofence): `booking.pandit_assigned` (finish or cancel the run, create the door OTP, notify), `booking.pandit_unassigned`
 * (drop the OTP, new run excluding the previous pandit), `booking.status-changed` (customer notice + socket), and the
 * cancel hook (close the run). Every method is idempotent: the queue delivers at least once.
 */
@Injectable()
export class DispatchLifecycleService {
  private readonly logger = new Logger('DispatchLifecycle');
  private readonly clock: Clock;

  constructor(
    @Inject(DISPATCH_REPOSITORY) private readonly repo: DispatchRepository,
    @Inject(BOOKINGS_REPOSITORY) private readonly bookings: BookingsRepository,
    private readonly dispatch: DispatchService,
    private readonly otp: DoorOtpService,
    private readonly notifications: NotificationsService,
    @Inject(REALTIME_PUBLISHER) private readonly realtime: RealtimePublisher,
    private readonly view: JobViewService,
    @Optional() @Inject(BOOKING_CLOCK) clock?: Clock,
  ) {
    this.clock = clock ?? systemClock;
  }

  /** Customer cancelled (or the slot was lost): the run and its open offers close. */
  async onCancelled(bookingId: string): Promise<void> {
    await this.dispatch.cancelRun(bookingId, 'booking_cancelled');
    const booking = await this.bookings.findById(bookingId);
    if (booking) await this.emitStatus(booking, booking.status);
  }

  async onAssigned(bookingId: string): Promise<void> {
    const booking = await this.bookings.findById(bookingId);
    if (!booking?.panditId) return;
    await this.settleRun(booking);
    if (!OTP_VISIBLE_STATUSES.includes(booking.status)) return; // moved on (cancelled, started ...)
    await this.otp.generate(booking.id);
    const pandit = await this.repo.findPanditById(booking.panditId);
    const puja = await this.view.puja(booking);
    const firstName = pandit?.fullName?.trim().split(/\s+/)[0] ?? null;
    const base = {
      bookingId: booking.id,
      code: booking.code,
      pujaNameEn: puja.nameEn,
      pujaNameHi: puja.nameHi,
      scheduledFor: booking.scheduledFor.toISOString(),
    };
    const key = `${booking.id}:${booking.panditId}`;
    await this.safely(async () => {
      await this.notifications.notify(
        booking.customerId,
        'booking_assigned',
        { ...base, audience: 'customer', panditFirstName: firstName },
        { dedupeKey: `assigned:${key}` },
      );
      await this.notifications.notify(
        booking.customerId,
        'otp_ready',
        { bookingId: booking.id, code: booking.code },
        { dedupeKey: `otp-ready:${key}` },
      );
      const accepted = (await this.repo.listOffersForBooking(booking.id)).some(
        (o) => o.panditId === booking.panditId && o.status === 'accepted',
      );
      // A pandit who accepted an offer already knows; one assigned by an admin has to be told.
      if (pandit && !accepted) {
        await this.notifications.notify(
          pandit.userId,
          'booking_assigned',
          { ...base, audience: 'pandit', panditFirstName: null },
          { dedupeKey: `assigned-pandit:${key}` },
        );
      }
    });
    await this.emitStatus(booking, booking.status);
  }

  /** The run that produced this assignment is `assigned`; any other active run (an admin got there first) is cancelled. */
  private async settleRun(booking: BookingRecord): Promise<void> {
    const run = await this.repo.findActiveRun(booking.id);
    if (!run) return;
    const offers = await this.repo.listOffers(run.id);
    const accepted = offers.some((o) => o.status === 'accepted' && o.panditId === booking.panditId);
    if (accepted) {
      await this.repo.finishRun(run.id, ['active'], 'assigned', 'offer_accepted', this.clock());
    } else {
      await this.dispatch.cancelRun(booking.id, 'admin_assigned');
    }
  }

  async onUnassigned(bookingId: string): Promise<void> {
    const booking = await this.bookings.findById(bookingId);
    if (booking?.status !== 'confirmed') return;
    await this.otp.remove(bookingId);
    const events = await this.bookings.listEvents(bookingId);
    const last = [...events].reverse().find((e) => e.event === 'unassign_pandit');
    const previous = typeof last?.meta['panditId'] === 'string' ? [last.meta['panditId']] : [];
    await this.dispatch.cancelRun(bookingId, 'unassigned');
    await this.dispatch.startOrSchedule(bookingId, 'unassign', previous);
    await this.emitStatus(booking, booking.status);
  }

  /** Customer notice + `booking.status` for pandit lifecycle events (also those fired by an admin or the geofence). */
  async onStatusChanged(job: StatusChangeJob): Promise<void> {
    const booking = await this.bookings.findById(job.bookingId);
    if (!booking) return;
    const to = job.to ?? booking.status;
    const pandit = booking.panditId ? await this.repo.findPanditById(booking.panditId) : null;
    const firstName = pandit?.fullName?.trim().split(/\s+/)[0] ?? null;
    const ref = { bookingId: booking.id, code: booking.code };
    const key = `status:${booking.id}:${to}`;
    await this.safely(async () => {
      if (to === 'pandit_en_route') {
        await this.notifications.notify(booking.customerId, 'pandit_en_route', { ...ref, panditFirstName: firstName }, { dedupeKey: key });
      } else if (to === 'pandit_arrived') {
        await this.notifications.notify(booking.customerId, 'pandit_arrived', { ...ref, panditFirstName: firstName }, { dedupeKey: key });
      } else if (to === 'in_progress') {
        await this.notifications.notify(booking.customerId, 'booking_started', ref, { dedupeKey: key });
      } else if (to === 'completed') {
        await this.notifications.notify(booking.customerId, 'booking_completed', ref, { dedupeKey: key });
      }
    });
    await this.emitStatus(booking, to);
  }

  /** `booking.status { bookingId, status, at }` to the booking room and both users' rooms. */
  private async emitStatus(booking: BookingRecord, status: BookingStatus): Promise<void> {
    const payload = { bookingId: booking.id, status, at: this.clock().toISOString() };
    await this.safely(async () => {
      await this.realtime.emitToBooking(booking.id, 'booking.status', payload);
      await this.realtime.emitToUser(booking.customerId, 'booking.status', payload);
      const pandit = booking.panditId ? await this.repo.findPanditById(booking.panditId) : null;
      if (pandit) await this.realtime.emitToUser(pandit.userId, 'booking.status', payload);
    });
  }

  private async safely(fn: () => Promise<void>): Promise<void> {
    try {
      await fn();
    } catch (err) {
      this.logger.warn(`notification side effect failed: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
}
