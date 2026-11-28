import { randomUUID } from 'node:crypto';
import type { AuthUser } from '../../auth/auth.types.js';
import { BookingViewService } from '../../bookings/booking-view.service.js';
import {
  createBookingsKit,
  SLUG,
  type KitOptions,
} from '../../bookings/testing/kit.js';
import type { TestPandit } from '../../bookings/testing/in-memory.js';
import { NotificationDeliveryService } from '../../notifications/notification-delivery.service.js';
import { NotificationsHandlers } from '../../notifications/notifications.handlers.js';
import { NotificationsService } from '../../notifications/notifications.service.js';
import { RecordingPushSender } from '../../notifications/push/push-sender.js';
import type { RealtimePublisher } from '../../notifications/realtime-publisher.js';
import { InMemoryNotificationsRepository } from '../../notifications/testing/in-memory.js';
import { AdminDispatchService } from '../admin-dispatch.service.js';
import { DispatchLifecycleService } from '../dispatch-lifecycle.service.js';
import { DispatchHandlers } from '../dispatch.handlers.js';
import { DispatchService } from '../dispatch.service.js';
import { DoorOtpService } from '../door-otp.service.js';
import { JobViewService } from '../job-view.service.js';
import { PanditJobsService } from '../pandit-jobs.service.js';
import { InMemoryDispatchRepository } from './in-memory.js';
import { TestQueue } from './test-queue.js';

export { SLUG };

/** Records every socket event the services emit. */
export class RecordingRealtime implements RealtimePublisher {
  readonly events: { to: 'user' | 'booking'; id: string; event: string; payload: unknown }[] = [];
  emitToUser(id: string, event: string, payload: unknown): void {
    this.events.push({ to: 'user', id, event, payload });
  }
  emitToBooking(id: string, event: string, payload: unknown): void {
    this.events.push({ to: 'booking', id, event, payload });
  }
  of(event: string) {
    return this.events.filter((e) => e.event === event);
  }
}

export const MINUTE = 60_000;
export const HOUR = 60 * MINUTE;

/** The bookings kit plus dispatch, OTP, notifications and a fake queue (everything in memory, one fake clock). */
export function createDispatchKit(opts: KitOptions & { redis?: null } = {}) {
  let kitRef!: ReturnType<typeof createBookingsKit>;
  const queue = new TestQueue(() => kitRef.time.now);
  const base = createBookingsKit({ ...opts, queue });
  kitRef = base;

  const dispatchRepo = new InMemoryDispatchRepository(base.repo);
  const notificationsRepo = new InMemoryNotificationsRepository(base.identity.store);
  const push = new RecordingPushSender();
  const realtime = new RecordingRealtime();
  const notifications = new NotificationsService(
    notificationsRepo,
    base.identity.users,
    queue,
    realtime,
    base.clock,
  );
  const delivery = new NotificationDeliveryService(
    notificationsRepo,
    base.identity.users,
    base.crypto,
    base.emailSender,
    push,
    base.metrics,
    base.clock,
  );
  const otp = new DoorOtpService(dispatchRepo, base.crypto, null, base.clock);
  const jobView = new JobViewService(dispatchRepo, base.catalog, base.identity.users, base.crypto, otp, base.clock);
  const dispatch = new DispatchService(
    dispatchRepo,
    base.repo,
    base.transitions,
    base.catalog,
    notifications,
    realtime,
    queue,
    jobView,
    base.env,
    base.clock,
  );
  const lifecycle = new DispatchLifecycleService(
    dispatchRepo,
    base.repo,
    dispatch,
    otp,
    notifications,
    realtime,
    jobView,
    base.clock,
  );
  const jobs = new PanditJobsService(
    dispatchRepo,
    base.repo,
    base.transitions,
    dispatch,
    otp,
    jobView,
    base.clock,
  );
  const adminDispatch = new AdminDispatchService(
    dispatchRepo,
    base.repo,
    dispatch,
    otp,
    base.transitions,
    base.clock,
  );
  // The same registrations WorkersModule makes in production.
  const ctx = { queue, counted: <T>(_j: string, h: T) => h } as never;
  new DispatchHandlers(dispatch, lifecycle).register(ctx);
  new NotificationsHandlers(delivery).register(ctx);

  /** A customer-facing view that includes the door OTP (the base kit's view predates the dispatch repository). */
  const customerView = new BookingViewService(
    base.repo,
    base.catalog,
    base.storage,
    base.identity.familyMembers,
    base.crypto,
    dispatchRepo,
  );

  /** A pandit with a user account (role `pandit`) who lists the kit's puja. */
  function pandit(over: Partial<TestPandit> = {}): { user: AuthUser; pandit: TestPandit } {
    const row = base.identity.users.seedUser(`uid-${randomUUID()}`, ['pandit'], {
      phoneVerifiedAt: new Date(),
      displayName: over.fullName ?? 'Ramesh Sharma',
    });
    const p = base.repo.seedPandit({
      specializations: [SLUG],
      userId: row.id,
      fullName: 'Ramesh Sharma',
      ...over,
    });
    const user: AuthUser = {
      id: row.id,
      firebaseUid: row.firebaseUid,
      roles: ['pandit'],
      permissions: [],
      phoneVerified: true,
      mustChangePassword: false,
    };
    return { user, pandit: p };
  }

  /** Runs the outbox drainer and every due job until the system is quiet (bounded). */
  async function pump(rounds = 12): Promise<void> {
    for (let i = 0; i < rounds; i++) {
      const drained = await base.drainer.tick();
      const ran = await queue.runDue();
      if (drained.processed === 0 && ran === 0) return;
    }
  }
  const advance = async (ms: number) => {
    base.time.now = new Date(base.time.now.getTime() + ms);
    await pump();
  };

  /** A paid (confirmed) booking by a fresh customer; pandits must be seeded BEFORE (the slot needs one). */
  async function confirmed(over: Record<string, unknown> = {}) {
    const made = await base.booked(over);
    await base.pay(made.u, made.detail.id);
    return { ...made, bookingId: made.detail.id };
  }

  /** Moves the clock to `scheduled - 23 h` (inside the 24 h dispatch window) and pumps. */
  const enterWindow = async (scheduledFor: Date) => {
    base.time.now = new Date(scheduledFor.getTime() - 23 * HOUR);
    await pump();
  };

  return {
    ...base,
    queue,
    dispatchRepo,
    notificationsRepo,
    push,
    realtime,
    notifications,
    delivery,
    otp,
    jobView,
    dispatch,
    lifecycle,
    jobs,
    adminDispatch,
    customerView,
    pandit,
    pump,
    advance,
    confirmed,
    enterWindow,
  };
}
export type DispatchKit = ReturnType<typeof createDispatchKit>;
