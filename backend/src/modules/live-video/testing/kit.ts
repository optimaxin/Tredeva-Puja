import { createHash, createHmac, randomUUID } from 'node:crypto';
import { SLOT_ISO } from '../../bookings/testing/kit.js';
import { createRealtimeKit, type RealtimeKitOptions } from '../../realtime/testing/kit.js';
import type { AuthUser } from '../../auth/auth.types.js';
import { LiveVideoAdminService } from '../live-video-admin.service.js';
import { LiveVideoJobs } from '../live-video-jobs.service.js';
import { LiveVideoService } from '../live-video.service.js';
import { LiveKitWebhookService } from '../livekit-webhook.service.js';
import { FakeLiveKitServerApi } from './fake-livekit-api.js';
import { InMemoryRecordingStorage } from './in-memory-recording-storage.js';
import { InMemoryLiveVideoRepository } from './in-memory.js';

export const LIVE_ENV = {
  LIVEKIT_URL: 'https://livekit.example.com',
  LIVEKIT_API_KEY: 'APIkey123',
  LIVEKIT_API_SECRET: 'a-very-long-livekit-api-secret-for-tests',
  LIVE_RECORDING_ENABLED: 'true',
  R2_ACCOUNT_ID: '0123456789abcdef0123456789abcdef',
  R2_ACCESS_KEY_ID: 'AKIATEST',
  R2_SECRET_ACCESS_KEY: 'secret-for-tests',
  R2_BUCKET: 'public-catalog',
  R2_RECORDINGS_BUCKET: 'private-recordings',
};
export const ADMIN: AuthUser = {
  id: '00000000-0000-4000-8000-0000000000a1',
  firebaseUid: 'admin-uid',
  roles: ['admin'],
  permissions: [],
  phoneVerified: true,
  mustChangePassword: false,
};
export const META = { requestId: 'req-1', ip: '127.0.0.1' };
export const MINUTE = 60_000;
export const START_MS = new Date(SLOT_ISO).getTime();
/** The kit's online puja is 60 minutes long. */
export const DURATION = 60;

/** Signs a LiveKit webhook the way the LiveKit server does: JWT (HS256) with the standard-base64 SHA-256 of the raw body. */
export function signWebhook(
  body: object,
  opts: { key?: string; secret?: string; now?: Date; tamperBody?: boolean; sha?: string } = {},
): { raw: Buffer; auth: string } {
  const raw = Buffer.from(JSON.stringify(body));
  const iat = Math.floor((opts.now ?? new Date()).getTime() / 1000);
  const b64 = (v: object) => Buffer.from(JSON.stringify(v)).toString('base64url');
  const unsigned = `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({
    iss: opts.key ?? LIVE_ENV.LIVEKIT_API_KEY,
    nbf: iat,
    exp: iat + 300,
    sha256: opts.sha ?? createHash('sha256').update(raw).digest('base64'),
  })}`;
  const auth = `${unsigned}.${createHmac('sha256', opts.secret ?? LIVE_ENV.LIVEKIT_API_SECRET)
    .update(unsigned)
    .digest('base64url')}`;
  return {
    raw: opts.tamperBody ? Buffer.from(JSON.stringify({ ...body, tampered: true })) : raw,
    auth,
  };
}

/** Live video wired on the realtime kit (one fake clock, in-memory bookings, directory, rate limiter, queue). */
export function createLiveKit(opts: RealtimeKitOptions = {}) {
  const rt = createRealtimeKit({ ...opts, env: { ...LIVE_ENV, ...opts.env } });
  const api = new FakeLiveKitServerApi();
  const storage = new InMemoryRecordingStorage();
  const repo = new InMemoryLiveVideoRepository(rt.repo, rt.repo);
  repo.now = rt.clock;
  const live = new LiveVideoService(rt.env, repo, rt.access, rt.limiter, api, storage, rt.clock);
  const webhooks = new LiveKitWebhookService(
    rt.env,
    repo,
    rt.repo,
    rt.directory,
    storage,
    rt.clock,
  );
  const admin = new LiveVideoAdminService(repo, rt.repo, api, storage);
  const jobs = new LiveVideoJobs(rt.env, repo, rt.repo, api, storage, rt.clock);

  /** An ONLINE booking paid, assigned to a pandit, and moved to `to`. */
  async function onlineAssigned(
    to:
      | 'confirmed'
      | 'pandit_assigned'
      | 'pandit_en_route'
      | 'pandit_arrived'
      | 'in_progress' = 'pandit_assigned',
  ) {
    const { u, detail } = await rt.booked({ mode: 'online' });
    await rt.pay(u, detail.id);
    let pandit: ReturnType<typeof rt.panditUser> | null = null;
    if (to !== 'confirmed') {
      pandit = rt.panditUser();
      await rt.transitions.apply(
        detail.id,
        'assign_pandit',
        { userId: null, role: 'system' },
        { panditId: pandit.panditId },
      );
      const steps = [
        ['pandit_en_route', 'pandit_depart'],
        ['pandit_arrived', 'pandit_arrive'],
        ['in_progress', 'start'],
      ] as const;
      for (const [status, event] of steps) {
        if (to === 'pandit_assigned') break;
        await rt.transitions.apply(detail.id, event, { userId: pandit.user.id, role: 'pandit' });
        if (status === to) break;
      }
    }
    await rt.observers.idle();
    return { customer: u, pandit, bookingId: detail.id };
  }

  const at = (ms: number) => {
    rt.time.now = new Date(ms);
  };
  /** Delivers a LiveKit webhook (signed with the kit's key) to the service. */
  const deliver = (body: object, o: Parameters<typeof signWebhook>[1] = {}) => {
    const s = signWebhook(body, { now: rt.time.now, ...o });
    return webhooks.receive(s.raw, s.auth);
  };
  const joined = (bookingId: string, identity: string, id = randomUUID()) =>
    deliver({
      id,
      event: 'participant_joined',
      room: { name: `booking-${bookingId}` },
      participant: { identity },
    });

  return {
    ...rt,
    api,
    storage,
    liveRepo: repo,
    live,
    webhooks,
    adminLive: admin,
    jobs,
    onlineAssigned,
    at,
    deliver,
    joined,
  };
}
export type LiveKit = ReturnType<typeof createLiveKit>;
