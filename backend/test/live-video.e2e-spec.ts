import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  OUTBOX_TOPIC,
  HANDLED_OUTBOX_TOPICS,
  QUEUED_TOPIC_OPTIONS,
  FANOUT_JOBS,
} from '../src/workers/outbox-topics.js';
import { LiveVideoHandlers } from '../src/modules/live-video/live-video.handlers.js';
import {
  ADMIN,
  META,
  MINUTE,
  START_MS,
  createLiveKit,
  type LiveKit,
} from '../src/modules/live-video/testing/kit.js';

// Slice 8a end to end over the in-memory kit: the real services, the real outbox drainer and queue handlers (booking.confirmed
// fan-out -> delayed room open -> webhooks -> recording job -> retention). No LiveKit, no R2, no database.

const DAY = 86_400_000;
let k: LiveKit;
const drain = async () => {
  for (let i = 0; i < 4; i++) {
    await k.drainer.tick();
    await k.settle();
  }
};
const topicRows = (topic: string) => k.repo.outbox.filter((o) => o.topic === topic);

/** The kit's worker handlers plus slice 8a's, registered on the in-process queue like the WorkersModule does. */
function wireHandlers() {
  new LiveVideoHandlers(k.jobs).register({
    queue: k.queue,
    counted: <T>(_n: string, h: T) => h,
  });
}
beforeEach(() => {
  k = createLiveKit();
  wireHandlers();
});

describe('live video: from payment to a recording that expires', () => {
  it('opens the room 15 min before the slot, goes live when both join, records only with both consents, serves a private link, then deletes it', async () => {
    // an online booking is paid: booking.confirmed fans out to live.on-confirmed, which schedules the delayed open
    const { u, detail } = await k.booked({ mode: 'online' });
    await k.pay(u, detail.id);
    const pandit = k.panditUser();
    await k.transitions.apply(
      detail.id,
      'assign_pandit',
      { userId: null, role: 'system' },
      { panditId: pandit.panditId },
    );
    await k.observers.idle();
    await drain();
    const open = topicRows(OUTBOX_TOPIC.liveOpenRoom);
    expect(open).toHaveLength(1);
    expect(open[0]!.availableAt).toEqual(new Date(START_MS - 15 * MINUTE));
    expect(open[0]!.processedAt).toBeNull(); // not due yet
    expect(k.api.rooms).toHaveLength(0);

    // both give consent (a checkbox each) well before the session
    await k.live.setConsent(u, detail.id, 'customer', { consent: true });
    await k.live.setConsent(pandit.user, detail.id, 'pandit', { consent: true });

    // 15 minutes before: the room is created by the queue job, the session is open
    k.at(START_MS - 15 * MINUTE);
    await drain();
    expect(k.api.rooms.map((r) => r.name)).toEqual([`booking-${detail.id}`]);
    expect(k.liveRepo.sessions.get(detail.id)?.state).toBe('open');
    expect((await k.live.status(u, detail.id)).canJoin).toBe(true);

    // tokens, then both join through LiveKit's webhooks
    const ct = await k.live.issueToken(u, detail.id, 'customer', false);
    await k.live.issueToken(pandit.user, detail.id, 'pandit', true);
    expect(ct.room).toBe(`booking-${detail.id}`);
    k.at(START_MS);
    await k.joined(detail.id, u.id);
    expect(k.liveRepo.sessions.get(detail.id)?.state).toBe('open');
    await k.joined(detail.id, pandit.user.id);
    expect(k.liveRepo.sessions.get(detail.id)?.state).toBe('live');
    await drain();
    expect(k.api.recordings).toHaveLength(1);
    expect(k.api.recordings[0]!.target.bucket).toBe('recordings-private');

    // the egress runs and ends: ready, private, signed for 15 minutes, customer only
    const egressId = k.api.recordings[0]!.egressId;
    const key = k.liveRepo.sessions.get(detail.id)!.recordingKey!;
    k.storage.objects.add(key);
    await k.deliver({
      id: 'es',
      event: 'egress_started',
      egressInfo: { egressId, roomName: `booking-${detail.id}`, status: 'EGRESS_ACTIVE' },
    });
    k.at(START_MS + 45 * MINUTE);
    await k.deliver({ id: 'ee', event: 'room_finished', room: { name: `booking-${detail.id}` } });
    await k.deliver({
      id: 'en',
      event: 'egress_ended',
      egressInfo: {
        egressId,
        roomName: `booking-${detail.id}`,
        status: 'EGRESS_COMPLETE',
        fileResults: [{ duration: '2700000000000' }],
      },
    });
    const done = k.liveRepo.sessions.get(detail.id)!;
    expect(done).toMatchObject({
      state: 'ended',
      recordingState: 'ready',
      recordingDurationSeconds: 2700,
    });
    const link = await k.live.recordingLink(u, detail.id);
    expect(link.url).toContain(key);
    await expect(k.live.recordingLink(pandit.user, detail.id)).rejects.toMatchObject({
      status: 404,
    });

    // 90 days later the retention job removes the object
    k.at(START_MS + 45 * MINUTE + 90 * DAY + MINUTE);
    expect(await k.jobs.retention()).toEqual({ checked: 1, deleted: 1, errors: 0 });
    expect(k.storage.objects.has(key)).toBe(false);
    expect(k.liveRepo.sessions.get(detail.id)?.recordingState).toBe('deleted');
    await expect(k.live.recordingLink(u, detail.id)).rejects.toMatchObject({ status: 404 });
    expect(k.liveRepo.audits.map((a) => a.action)).toEqual(['live_session.recording.expire']);
  });

  it('records nothing when only one party consented, however the session goes', async () => {
    const s = await k.onlineAssigned();
    await k.live.setConsent(s.customer, s.bookingId, 'customer', { consent: true });
    k.at(START_MS);
    await k.joined(s.bookingId, s.customer.id);
    await k.joined(s.bookingId, s.pandit!.user.id);
    await drain();
    expect(k.api.recordings).toHaveLength(0);
    expect(k.liveRepo.sessions.get(s.bookingId)).toMatchObject({
      state: 'live',
      recordingState: 'none',
    });
  });

  it('a withdrawn consent before the session means no recording even if both had agreed earlier', async () => {
    const s = await k.onlineAssigned();
    await k.live.setConsent(s.customer, s.bookingId, 'customer', { consent: true });
    await k.live.setConsent(s.pandit!.user, s.bookingId, 'pandit', { consent: true });
    await k.live.setConsent(s.pandit!.user, s.bookingId, 'pandit', { consent: false });
    k.at(START_MS);
    await k.joined(s.bookingId, s.customer.id);
    await k.joined(s.bookingId, s.pandit!.user.id);
    await drain();
    expect(k.api.recordings).toHaveLength(0);
  });

  it('a lost open-room job never blocks the session: joining opens it and a token still issues', async () => {
    const s = await k.onlineAssigned();
    k.at(START_MS - 5 * MINUTE);
    await expect(
      k.live.issueToken(s.customer, s.bookingId, 'customer', false),
    ).resolves.toBeDefined();
    await k.joined(s.bookingId, s.customer.id);
    expect(k.liveRepo.sessions.get(s.bookingId)?.state).toBe('open');
    expect(k.api.rooms).toHaveLength(0);
  });

  it('admin delete while recording stops the egress, deletes the private object and audits', async () => {
    const s = await k.onlineAssigned();
    await k.live.setConsent(s.customer, s.bookingId, 'customer', { consent: true });
    await k.live.setConsent(s.pandit!.user, s.bookingId, 'pandit', { consent: true });
    k.at(START_MS);
    await k.joined(s.bookingId, s.customer.id);
    await k.joined(s.bookingId, s.pandit!.user.id);
    await drain();
    const key = k.liveRepo.sessions.get(s.bookingId)!.recordingKey!;
    k.storage.objects.add(key);
    await k.adminLive.deleteRecording(ADMIN, s.bookingId, 'consent withdrawn by phone', META);
    expect(k.api.stopped).toEqual([k.api.recordings[0]!.egressId]);
    expect(k.storage.objects.has(key)).toBe(false);
    expect(k.liveRepo.audits).toHaveLength(1);
  });
});

describe('wiring', () => {
  it('the new topics are owned by the drainer with a retry policy; booking.confirmed fans out to live.on-confirmed', () => {
    for (const t of [OUTBOX_TOPIC.liveOpenRoom, OUTBOX_TOPIC.liveStartRecording]) {
      expect(HANDLED_OUTBOX_TOPICS).toContain(t);
      expect(QUEUED_TOPIC_OPTIONS[t]?.attempts).toBeGreaterThan(1);
    }
    expect(FANOUT_JOBS[OUTBOX_TOPIC.bookingConfirmed]).toEqual([
      'dispatch.on-confirmed',
      'live.on-confirmed',
    ]);
  });

  it('the migration has every guard the services rely on, RLS on all three tables, and never touches the staff permission check', () => {
    const sql = readFileSync(
      fileURLToPath(
        new URL('../../infra/supabase/migrations/0016_live_video.sql', import.meta.url),
      ),
      'utf8',
    );
    for (const t of ['live_sessions', 'live_network_checks', 'live_session_events']) {
      expect(sql).toMatch(new RegExp(`alter table ${t} enable row level security`));
    }
    expect(sql).toMatch(/live_sessions_recording_consent_check/);
    expect(sql).toMatch(/recording consent cannot change once the session has started/);
    expect(sql).toMatch(/at most 20 network checks per booking/);
    expect(sql).toMatch(/live_session_events_key_unique/);
    expect(sql).not.toMatch(
      /(alter|create|drop)\s+(table|constraint|index)[^;]*staff_permissions/i,
    );
    expect(sql).not.toMatch(/create policy/i);
  });
});
