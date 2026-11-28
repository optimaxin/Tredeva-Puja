import { randomUUID } from 'node:crypto';
import { validateEnv } from '../../../config/env.js';
import type { AuthUser } from '../../auth/auth.types.js';
import { BookingTransitions } from '../../bookings/booking-transitions.service.js';
import { TransitionObservers } from '../../bookings/transition-observers.js';
import { createBookingsKit, type BookingsKit } from '../../bookings/testing/kit.js';
import { InMemoryCallRepository } from '../../calls/testing/in-memory-call.js';
import { CallsService } from '../../calls/calls.service.js';
import { InMemoryChatRepository } from '../../chat/testing/in-memory-chat.js';
import { ChatService } from '../../chat/chat.service.js';
import { ChatLifecycle } from '../../chat/chat-lifecycle.js';
import type { JobHandler, JobOptions, JobQueue } from '../../../queue/job-queue.js';
import { InMemoryTrackingSummaryRepository } from '../../tracking/testing/in-memory-tracking-summary.js';
import { EtaService } from '../../tracking/eta.service.js';
import type { EtaProvider } from '../../tracking/eta.js';
import { TrackingService } from '../../tracking/tracking.service.js';
import { InMemoryTrustRepository } from '../../trust/testing/in-memory-trust.js';
import { TrustService } from '../../trust/trust.service.js';
import { BookingAccessService } from '../booking-access.service.js';
import { MemoryKv } from '../kv/realtime-kv.js';
import { RecordingNotifier } from '../notifier.js';
import { RateLimiter } from '../rate-limiter.js';
import type { RealtimeGateway } from '../realtime.gateway.js';
import { InMemoryPanditDirectory } from './in-memory-pandit-directory.js';

export interface Emit {
  rooms: string[];
  event: string;
  payload: unknown;
}

/** Captures what the Socket.IO gateway would send (the unit kits have no sockets). */
export class FakeGateway {
  readonly emits: Emit[] = [];
  readonly left: { userId: string; bookingId: string }[] = [];
  online = new Set<string>();

  emitToRooms(rooms: string[], event: string, payload: unknown): void {
    this.emits.push({ rooms, event, payload });
  }
  emitToUser(userId: string, event: string, payload: unknown): void {
    this.emitToRooms([`user:${userId}`], event, payload);
  }
  emitToBooking(bookingId: string, event: string, payload: unknown): void {
    this.emitToRooms([`booking:${bookingId}`], event, payload);
  }
  removeUserFromBooking(userId: string, bookingId: string): void {
    this.left.push({ userId, bookingId });
  }
  isUserOnline(userId: string): Promise<boolean> {
    return Promise.resolve(this.online.has(userId));
  }
  of(event: string): Emit[] {
    return this.emits.filter((e) => e.event === event);
  }
}

/** Records delayed jobs instead of running them (the chat timers are asserted, not waited for). */
export class RecordingQueue implements JobQueue {
  readonly jobs: { name: string; data: object; opts: JobOptions }[] = [];
  readonly handlers = new Map<string, JobHandler<never>>();
  add<T extends object>(name: string, data: T, opts: JobOptions = {}): Promise<void> {
    if (opts.jobId && this.jobs.some((j) => j.opts.jobId === opts.jobId)) return Promise.resolve();
    this.jobs.push({ name, data, opts });
    return Promise.resolve();
  }
  process<T>(name: string, handler: JobHandler<T>): void {
    this.handlers.set(name, handler);
  }
  repeat(): Promise<void> {
    return Promise.resolve();
  }
  start(): Promise<void> {
    return Promise.resolve();
  }
  close(): Promise<void> {
    return Promise.resolve();
  }
}

export interface RealtimeKitOptions {
  env?: Record<string, string>;
  routes?: EtaProvider | null;
}

export const SYSTEM = { userId: null, role: 'system' } as const;

/** The 6b services wired on the in-memory bookings kit, with a controllable clock shared by everything. */
export function createRealtimeKit(opts: RealtimeKitOptions = {}) {
  const base: BookingsKit = createBookingsKit({ env: opts.env });
  const env = validateEnv({ APP_ENV: 'dev', NODE_ENV: 'test', ...opts.env });
  const clock = base.clock;
  const observers = new TransitionObservers();
  const transitions = new BookingTransitions(base.repo, clock, observers);
  const kv = new MemoryKv(() => base.time.now.getTime());
  const directory = new InMemoryPanditDirectory();
  const gateway = new FakeGateway();
  const gw = gateway as unknown as RealtimeGateway;
  const notifier = new RecordingNotifier();
  const chatRepo = new InMemoryChatRepository();
  const trustRepo = new InMemoryTrustRepository();
  const summaries = new InMemoryTrackingSummaryRepository();
  const callRepo = new InMemoryCallRepository();
  const limiter = new RateLimiter(kv);
  const access = new BookingAccessService(base.repo, directory);
  const trust = new TrustService(trustRepo, chatRepo, base.repo, base.crypto, base.identity.audit, notifier, clock);
  const chat = new ChatService(chatRepo, base.repo, base.crypto, access, limiter, trust, gw, kv, notifier, directory, clock);
  const eta = new EtaService(kv, env, opts.routes ?? null, clock);
  const tracking = new TrackingService(kv, access, eta, gw, transitions, summaries, base.repo, clock);
  const calls = new CallsService(env, callRepo, access, limiter, gw, notifier, clock);
  const jobs = new RecordingQueue();
  const lifecycle = new ChatLifecycle(chat, jobs, directory);
  /** Registers the observers the modules register in production. */
  const wire = () => {
    observers.register((n) => tracking.onTransition(n));
    observers.register((n) => lifecycle.onTransition(n));
  };

  /** A pandit with a login (user row + role) linked to a profile that is ready for assignment. */
  function panditUser(): { user: AuthUser; panditId: string } {
    const profile = base.repo.seedPandit({ specializations: ['satyanarayan-katha'] });
    const row = base.identity.users.seedUser(`uid-${randomUUID()}`, ['pandit']);
    directory.link(profile.id, row.id);
    const user: AuthUser = {
      id: row.id,
      firebaseUid: row.firebaseUid,
      roles: ['pandit'],
      permissions: [],
      phoneVerified: true,
      mustChangePassword: false,
    };
    return { user, panditId: profile.id };
  }

  /** A paid booking assigned to a fresh pandit; `to` advances it through the lifecycle. */
  async function assigned(to: 'pandit_assigned' | 'pandit_en_route' | 'pandit_arrived' | 'in_progress' | 'completed' = 'pandit_assigned') {
    const { u, detail } = await base.booked();
    await base.pay(u, detail.id);
    const pandit = panditUser();
    await transitions.apply(detail.id, 'assign_pandit', SYSTEM, { panditId: pandit.panditId });
    const steps = [
      ['pandit_en_route', 'pandit_depart'],
      ['pandit_arrived', 'pandit_arrive'],
      ['in_progress', 'start'],
      ['completed', 'complete'],
    ] as const;
    for (const [status, event] of steps) {
      if (to === 'pandit_assigned') break;
      await transitions.apply(detail.id, event, { userId: pandit.user.id, role: 'pandit' });
      if (status === to) break;
    }
    await observers.idle();
    return { customer: u, pandit, bookingId: detail.id };
  }

  /** Moves the shared clock. */
  const advance = (ms: number) => {
    base.time.now = new Date(base.time.now.getTime() + ms);
  };

  return {
    ...base,
    env,
    observers,
    transitions,
    kv,
    directory,
    gateway,
    notifier,
    chatRepo,
    trustRepo,
    summaries,
    callRepo,
    limiter,
    access,
    trust,
    chat,
    eta,
    tracking,
    calls,
    jobs,
    lifecycle,
    wire,
    panditUser,
    assigned,
    advance,
  };
}
export type RealtimeKit = ReturnType<typeof createRealtimeKit>;
