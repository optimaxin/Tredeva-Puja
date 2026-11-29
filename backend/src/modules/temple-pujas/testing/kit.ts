import type { AuthUser } from '../../auth/auth.types.js';
import type { KitOptions } from '../../bookings/testing/kit.js';
import { createChadawaKit, ADMIN_USER, META } from '../../chadawa/testing/kit.js';
import { NotificationDeliveryService } from '../../notifications/notification-delivery.service.js';
import { NotificationsHandlers } from '../../notifications/notifications.handlers.js';
import { NotificationsService } from '../../notifications/notifications.service.js';
import { RecordingPushSender } from '../../notifications/push/push-sender.js';
import { NoopRealtimePublisher } from '../../notifications/realtime-publisher.js';
import { InMemoryNotificationsRepository } from '../../notifications/testing/in-memory.js';
import type { TempleRecord } from '../../temples/repositories/temples.repository.js';
import { InMemorySettlementsRepository } from '../../settlements/testing/in-memory.js';
import { SettlementsService } from '../../settlements/settlements.service.js';
import type { ViewingMode } from '../../../db/schema/temple-pujas.js';
import { TempleBookingEventHandler } from '../temple-booking-event.handler.js';
import { TempleBookingJobs } from '../temple-booking-jobs.service.js';
import { TempleBookingPaymentStore } from '../temple-booking-payment.store.js';
import { TempleBookingRefundService } from '../temple-booking-refund.service.js';
import { TempleBookingsAdminService } from '../temple-bookings-admin.service.js';
import { TempleBookingsService } from '../temple-bookings.service.js';
import { TemplePujasAdminService } from '../temple-pujas-admin.service.js';
import { TemplePujasPublicService } from '../temple-pujas-public.service.js';
import { TemplePujaHandlers } from '../temple-pujas.handlers.js';
import { InMemoryTemplePujasRepository } from './in-memory.js';

export { ADMIN_USER, META };

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

/** Everything temple puja booking needs, wired in memory on top of the chadawa kit (one fake clock, outbox, queue, gateway). */
export function createTemplePujaKit(opts: KitOptions = {}) {
  const base = createChadawaKit(opts);
  const repo = new InMemoryTemplePujasRepository(base.repo);
  repo.now = base.clock;

  const notificationsRepo = new InMemoryNotificationsRepository(base.identity.store);
  const notifications = new NotificationsService(
    notificationsRepo,
    base.identity.users,
    base.queue,
    new NoopRealtimePublisher(),
    base.clock,
  );
  const push = new RecordingPushSender();
  const delivery = new NotificationDeliveryService(
    notificationsRepo,
    base.identity.users,
    base.crypto,
    base.emailSender,
    push,
    base.metrics,
    base.clock,
  );

  const store = new TempleBookingPaymentStore(repo, base.clock);
  const bookings = new TempleBookingsService(
    repo,
    base.temples,
    base.split,
    store,
    base.identity.users,
    base.crypto,
    base.clock,
  );
  const refunds = new TempleBookingRefundService(repo, base.route, base.provider, base.clock);
  const jobs = new TempleBookingJobs(
    repo,
    base.split,
    store,
    refunds,
    notifications,
    base.provider,
    base.clock,
  );
  const admin = new TemplePujasAdminService(repo, base.temples, base.catalog, base.env, base.clock);
  const publicSvc = new TemplePujasPublicService(repo, base.temples, base.clock);
  const adminBookings = new TempleBookingsAdminService(repo, base.clock);
  const settlementsRepo = new InMemorySettlementsRepository(base.chadawaRepo, repo);
  const settlements = new SettlementsService(settlementsRepo, base.temples, base.clock);

  // The same registrations the modules make in production.
  new TempleBookingEventHandler(
    base.registry,
    repo,
    base.split,
    store,
    base.provider,
    base.clock,
  ).onModuleInit();
  const ctx = { queue: base.queue, counted: <T>(_job: string, handler: T) => handler };
  new TemplePujaHandlers(jobs).register(ctx);
  new NotificationsHandlers(delivery).register(ctx);

  /** A temple that can take money, with ONE puja (INR 1,100, all modes) and ONE open slot two days ahead. */
  async function pujaWithSlot(
    over: {
      temple?: Partial<TempleRecord>;
      pricePaise?: number;
      capacity?: number;
      modes?: ViewingMode[];
      streamUrl?: string | null;
      recordingUrl?: string | null;
      startsInMs?: number;
      lengthMs?: number;
    } = {},
  ) {
    const temple = base.temples.seedBookable(over.temple);
    const puja = await admin.createPuja(
      ADMIN_USER,
      temple.id,
      {
        pujaTypeId: base.puja.id,
        pricePaise: over.pricePaise ?? 110_000,
        viewingModes: over.modes ?? ['live', 'in_person', 'recording'],
        capacity: over.capacity ?? 50,
        description: 'Rudrabhishek with sankalp',
        isActive: true,
      },
      META,
    );
    const startsAt = new Date(base.time.now.getTime() + (over.startsInMs ?? 2 * DAY));
    const slot = await admin.createSlot(
      ADMIN_USER,
      puja.id,
      {
        startsAt,
        endsAt: new Date(startsAt.getTime() + (over.lengthMs ?? 2 * HOUR)),
        capacity: over.capacity ?? 50,
        streamUrl: over.streamUrl === undefined ? null : over.streamUrl,
        recordingUrl: over.recordingUrl === undefined ? null : over.recordingUrl,
        status: 'open',
      },
      META,
    );
    return { temple, puja, slot };
  }

  const user = (over: Partial<AuthUser> = {}) => base.user(over);

  /** The devotee pays the held booking at the gateway. Returns every step, nothing verified yet. */
  async function pay(u: AuthUser, bookingId: string) {
    const order = await bookings.pay(u, bookingId);
    const { payment, signature } = base.gateway.simulateCapture(order.orderId);
    return { order, payment, signature };
  }

  /** `book` + `pay` + the browser callback: a confirmed booking. */
  async function confirmedBooking(
    u: AuthUser,
    slotId: string,
    mode: ViewingMode = 'live',
    sankalpNames?: string[],
  ) {
    const held = await bookings.book(u, slotId, {
      viewingMode: mode,
      ...(sankalpNames ? { sankalpNames } : {}),
    });
    const p = await pay(u, held.id);
    const view = await bookings.verify(u, {
      bookingId: held.id,
      razorpayOrderId: p.order.orderId,
      razorpayPaymentId: p.payment.paymentId,
      razorpaySignature: p.signature,
    });
    return { held, ...p, view };
  }

  return {
    ...base,
    templeRepo: base.temples,
    repo: base.repo,
    pujasRepo: repo,
    notificationsRepo,
    notifications,
    push,
    store,
    bookings,
    refunds,
    jobs,
    admin,
    publicSvc,
    adminBookings,
    settlementsRepo,
    settlements,
    user,
    pujaWithSlot,
    pay,
    confirmedBooking,
  };
}
export type TemplePujaKit = ReturnType<typeof createTemplePujaKit>;
