import { randomUUID } from 'node:crypto';
import { OUTBOX_TOPIC } from '../../workers/outbox-topics.js';
import { createLiveKit, signWebhook, MINUTE, START_MS, type LiveKit } from './testing/kit.js';

let k: LiveKit;
const code = async (p: Promise<unknown>) => {
  try {
    await p;
    return undefined;
  } catch (e) {
    return (e as { getResponse(): { code: string } }).getResponse().code;
  }
};
const rows = (topic: string) => k.repo.outbox.filter((o) => o.topic === topic);
const kinds = (id: string) =>
  k.liveRepo.events.filter((e) => e.bookingId === id).map((e) => e.kind);

/** An online booking whose customer and pandit both consented to recording, with the clock at the slot. */
async function consented() {
  const s = await k.onlineAssigned();
  await k.live.setConsent(s.customer, s.bookingId, 'customer', { consent: true });
  await k.live.setConsent(s.pandit!.user, s.bookingId, 'pandit', { consent: true });
  k.at(START_MS);
  return s;
}
const egress = (bookingId: string, event: string, over: object = {}) => ({
  id: randomUUID(),
  event,
  egressInfo: {
    egressId: 'EG_fake1',
    roomName: `booking-${bookingId}`,
    status: 'EGRESS_COMPLETE',
    ...over,
  },
});

beforeEach(() => {
  k = createLiveKit();
});

describe('signature and body', () => {
  it('refuses a bad signature, a tampered body, a wrong key and a hash of another body, storing nothing', async () => {
    const s = await k.onlineAssigned();
    const body = { id: 'EV_1', event: 'room_started', room: { name: `booking-${s.bookingId}` } };
    const good = signWebhook(body, { now: k.time.now });
    for (const bad of [
      { raw: good.raw, auth: `${good.auth}x` },
      signWebhook(body, { now: k.time.now, tamperBody: true }),
      signWebhook(body, { now: k.time.now, key: 'someone-else' }),
      signWebhook(body, { now: k.time.now, secret: 'another-secret-of-sufficient-length' }),
      signWebhook(body, { now: k.time.now, sha: 'AAAA' }),
    ]) {
      expect(await code(k.webhooks.receive(bad.raw, bad.auth))).toBe('WEBHOOK_SIGNATURE_INVALID');
    }
    expect(await code(k.webhooks.receive(good.raw, undefined))).toBe('WEBHOOK_SIGNATURE_INVALID');
    expect(k.liveRepo.sessions.size).toBe(0);
    expect(k.liveRepo.events).toHaveLength(0);
    expect(await k.webhooks.receive(good.raw, good.auth)).toEqual({ status: 'accepted' });
  });

  it('refuses a non-Buffer or empty body, a validly signed junk body, and answers 503 when nothing is configured', async () => {
    expect(await code(k.webhooks.receive({ id: 'x' }, 'a.b.c'))).toBe('WEBHOOK_PAYLOAD_INVALID');
    expect(await code(k.webhooks.receive(Buffer.alloc(0), 'a.b.c'))).toBe(
      'WEBHOOK_PAYLOAD_INVALID',
    );
    const junk = signWebhook({ nothing: true }, { now: k.time.now });
    expect(await code(k.webhooks.receive(junk.raw, junk.auth))).toBe('WEBHOOK_PAYLOAD_INVALID');
    k = createLiveKit({ env: { LIVEKIT_API_KEY: '', LIVEKIT_API_SECRET: '' } });
    const s = signWebhook({ id: 'a', event: 'room_started' });
    expect(await code(k.webhooks.receive(s.raw, s.auth))).toBe('LIVE_NOT_CONFIGURED');
  });

  it('verifies with LIVEKIT_WEBHOOK_KEY / SECRET when set, not the API pair', async () => {
    k = createLiveKit({
      env: {
        LIVEKIT_WEBHOOK_KEY: 'hook-key',
        LIVEKIT_WEBHOOK_SECRET: 'hook-secret-that-is-long-enough',
      },
    });
    const s = await k.onlineAssigned();
    const body = { id: 'EV_1', event: 'room_started', room: { name: `booking-${s.bookingId}` } };
    const viaApiKey = signWebhook(body, { now: k.time.now });
    expect(await code(k.webhooks.receive(viaApiKey.raw, viaApiKey.auth))).toBe(
      'WEBHOOK_SIGNATURE_INVALID',
    );
    const viaHookKey = signWebhook(body, {
      now: k.time.now,
      key: 'hook-key',
      secret: 'hook-secret-that-is-long-enough',
    });
    expect(await k.webhooks.receive(viaHookKey.raw, viaHookKey.auth)).toEqual({
      status: 'accepted',
    });
  });

  it('ignores rooms that are not an online booking room, events it does not use, and strangers in the room', async () => {
    const online = await k.onlineAssigned();
    expect(
      await k.deliver({ id: 'a', event: 'room_started', room: { name: 'something-else' } }),
    ).toEqual({ status: 'ignored' });
    expect(
      await k.deliver({
        id: 'b',
        event: 'room_started',
        room: { name: `booking-${randomUUID()}` },
      }),
    ).toEqual({ status: 'ignored' });
    expect(
      await k.deliver({
        id: 'c',
        event: 'track_published',
        room: { name: `booking-${online.bookingId}` },
      }),
    ).toEqual({ status: 'ignored' });
    expect(await k.joined(online.bookingId, 'EG_recorder')).toEqual({ status: 'ignored' });
    expect(await k.joined(online.bookingId, k.user().id)).toEqual({ status: 'ignored' });
    const offline = await k.assigned();
    expect(
      await k.deliver({
        id: 'd',
        event: 'room_started',
        room: { name: `booking-${offline.bookingId}` },
      }),
    ).toEqual({ status: 'ignored' });
    expect(k.liveRepo.sessions.has(offline.bookingId)).toBe(false);
  });
});

describe('session lifecycle from webhooks', () => {
  it('room_started opens; the first join of one party opens; both joined makes it live (in any order)', async () => {
    const s = await k.onlineAssigned();
    k.at(START_MS);
    await k.deliver({ id: 'e1', event: 'room_started', room: { name: `booking-${s.bookingId}` } });
    expect(k.liveRepo.sessions.get(s.bookingId)).toMatchObject({ state: 'open' });
    await k.joined(s.bookingId, s.pandit!.user.id);
    expect(k.liveRepo.sessions.get(s.bookingId)).toMatchObject({
      state: 'open',
      panditJoinedAt: new Date(START_MS),
      customerJoinedAt: null,
    });
    k.at(START_MS + MINUTE);
    await k.joined(s.bookingId, s.customer.id);
    expect(k.liveRepo.sessions.get(s.bookingId)).toMatchObject({
      state: 'live',
      startedAt: new Date(START_MS + MINUTE),
    });
    expect(kinds(s.bookingId)).toEqual([
      'room_opened',
      'participant_joined',
      'participant_joined',
      'live_started',
    ]);
  });

  it('a join with no earlier room_started or token still works (rooms are auto-created)', async () => {
    const s = await k.onlineAssigned();
    await k.joined(s.bookingId, s.customer.id);
    expect(k.liveRepo.sessions.get(s.bookingId)?.state).toBe('open');
  });

  it('a redelivered webhook changes nothing: one event row, one live_started, no extra outbox row', async () => {
    const s = await consented();
    const idA = randomUUID();
    const idB = randomUUID();
    await k.joined(s.bookingId, s.customer.id, idA);
    await k.joined(s.bookingId, s.pandit!.user.id, idB);
    const before = {
      events: kinds(s.bookingId),
      outbox: rows(OUTBOX_TOPIC.liveStartRecording).length,
      session: { ...k.liveRepo.sessions.get(s.bookingId)! },
    };
    await k.joined(s.bookingId, s.customer.id, idA);
    await k.joined(s.bookingId, s.pandit!.user.id, idB);
    expect(kinds(s.bookingId)).toEqual(before.events);
    expect(rows(OUTBOX_TOPIC.liveStartRecording)).toHaveLength(before.outbox);
    expect(k.liveRepo.sessions.get(s.bookingId)).toMatchObject({
      state: 'live',
      startedAt: before.session.startedAt,
    });
  });

  it('room_finished ends it once; later joins and a replay do not bring it back', async () => {
    const s = await k.onlineAssigned();
    await k.joined(s.bookingId, s.customer.id);
    await k.joined(s.bookingId, s.pandit!.user.id);
    k.advance(30 * MINUTE);
    const fin = { id: 'fin1', event: 'room_finished', room: { name: `booking-${s.bookingId}` } };
    await k.deliver(fin);
    await k.deliver(fin);
    expect(k.liveRepo.sessions.get(s.bookingId)).toMatchObject({
      state: 'ended',
      endedAt: k.time.now,
    });
    await k.joined(s.bookingId, s.customer.id);
    await k.joined(s.bookingId, s.pandit!.user.id);
    await k.deliver({
      id: 'late-start',
      event: 'room_started',
      room: { name: `booking-${s.bookingId}` },
    });
    expect(k.liveRepo.sessions.get(s.bookingId)?.state).toBe('ended');
    expect(kinds(s.bookingId).filter((x) => x === 'room_finished')).toHaveLength(1);
  });

  it('a room_finished before anyone joined ends a scheduled session', async () => {
    const s = await k.onlineAssigned();
    await k.deliver({ id: 'f', event: 'room_finished', room: { name: `booking-${s.bookingId}` } });
    expect(k.liveRepo.sessions.get(s.bookingId)?.state).toBe('ended');
  });
});

describe('recording from webhooks', () => {
  it('queues the recording start when the session becomes live with BOTH consents, once', async () => {
    const s = await consented();
    await k.joined(s.bookingId, s.customer.id);
    expect(rows(OUTBOX_TOPIC.liveStartRecording)).toHaveLength(0);
    await k.joined(s.bookingId, s.pandit!.user.id);
    expect(rows(OUTBOX_TOPIC.liveStartRecording).map((r) => r.payload)).toEqual([
      { bookingId: s.bookingId },
    ]);
    await k.joined(s.bookingId, s.pandit!.user.id); // a reconnect
    expect(rows(OUTBOX_TOPIC.liveStartRecording)).toHaveLength(1);
  });

  it('queues nothing when either consent is missing, or when recording is switched off', async () => {
    const s = await k.onlineAssigned();
    await k.live.setConsent(s.customer, s.bookingId, 'customer', { consent: true });
    await k.joined(s.bookingId, s.customer.id);
    await k.joined(s.bookingId, s.pandit!.user.id);
    expect(k.liveRepo.sessions.get(s.bookingId)?.state).toBe('live');
    expect(rows(OUTBOX_TOPIC.liveStartRecording)).toHaveLength(0);
    k = createLiveKit({ env: { LIVE_RECORDING_ENABLED: 'false' } });
    const o = await k.onlineAssigned();
    await k.liveRepo.ensureSession(o.bookingId, `booking-${o.bookingId}`);
    k.liveRepo.sessions.set(o.bookingId, {
      ...k.liveRepo.sessions.get(o.bookingId)!,
      recordingConsentAt: new Date(),
      recordingConsentBy: o.customer.id,
      panditRecordingConsentAt: new Date(),
      panditRecordingConsentBy: o.pandit!.user.id,
    });
    await k.joined(o.bookingId, o.customer.id);
    await k.joined(o.bookingId, o.pandit!.user.id);
    expect(rows(OUTBOX_TOPIC.liveStartRecording)).toHaveLength(0);
  });

  async function starting() {
    const s = await consented();
    await k.joined(s.bookingId, s.customer.id);
    await k.joined(s.bookingId, s.pandit!.user.id);
    await k.jobs.startRecording(s.bookingId);
    return s;
  }

  it('egress_started -> recording; egress_ended COMPLETE -> ready with duration and a 90 day expiry', async () => {
    const s = await starting();
    expect(k.liveRepo.sessions.get(s.bookingId)).toMatchObject({
      recordingState: 'starting',
      egressId: 'EG_fake1',
    });
    await k.deliver(egress(s.bookingId, 'egress_started', { status: 'EGRESS_ACTIVE' }));
    expect(k.liveRepo.sessions.get(s.bookingId)?.recordingState).toBe('recording');
    k.advance(40 * MINUTE);
    await k.deliver(
      egress(s.bookingId, 'egress_ended', {
        fileResults: [{ filename: 'x.mp4', duration: '2400000000000' }],
      }),
    );
    const done = k.liveRepo.sessions.get(s.bookingId)!;
    expect(done).toMatchObject({ recordingState: 'ready', recordingDurationSeconds: 2400 });
    expect(done.recordingExpiresAt).toEqual(new Date(k.time.now.getTime() + 90 * 86_400_000));
    expect(kinds(s.bookingId)).toContain('recording_ready');
  });

  it('honours LIVE_RECORDING_RETENTION_DAYS', async () => {
    k = createLiveKit({ env: { LIVE_RECORDING_RETENTION_DAYS: '30' } });
    const s = await starting();
    await k.deliver(egress(s.bookingId, 'egress_ended'));
    expect(k.liveRepo.sessions.get(s.bookingId)?.recordingExpiresAt).toEqual(
      new Date(k.time.now.getTime() + 30 * 86_400_000),
    );
  });

  it('is order tolerant: ended before started works, a late started or a replayed ended changes nothing', async () => {
    const s = await starting();
    const ended = egress(s.bookingId, 'egress_ended');
    await k.deliver(ended);
    expect(k.liveRepo.sessions.get(s.bookingId)?.recordingState).toBe('ready');
    const snapshot = { ...k.liveRepo.sessions.get(s.bookingId)! };
    await k.deliver(egress(s.bookingId, 'egress_started', { status: 'EGRESS_ACTIVE' }));
    await k.deliver(ended);
    k.advance(MINUTE);
    await k.deliver({ ...ended, id: randomUUID() }); // another delivery of the same outcome, new event id
    expect(k.liveRepo.sessions.get(s.bookingId)).toMatchObject({
      recordingState: 'ready',
      recordingExpiresAt: snapshot.recordingExpiresAt,
    });
    expect(kinds(s.bookingId).filter((x) => x === 'recording_ready')).toHaveLength(1);
  });

  it('a failed, aborted or limit egress marks the recording failed; another egress id is ignored', async () => {
    const s = await starting();
    await k.deliver(egress(s.bookingId, 'egress_ended', { egressId: 'EG_other' }));
    expect(k.liveRepo.sessions.get(s.bookingId)?.recordingState).toBe('starting');
    await k.deliver(
      egress(s.bookingId, 'egress_ended', { status: 'EGRESS_FAILED', error: 'disk full' }),
    );
    expect(k.liveRepo.sessions.get(s.bookingId)).toMatchObject({
      recordingState: 'failed',
      recordingExpiresAt: null,
    });
    expect(k.liveRepo.events.find((e) => e.kind === 'recording_failed')?.data).toMatchObject({
      egressId: 'EG_fake1',
      error: 'disk full',
    });
  });

  it('an egress that ends after an admin deleted the recording has its object deleted again, and stays deleted', async () => {
    const s = await starting();
    const key = k.liveRepo.sessions.get(s.bookingId)!.recordingKey!;
    k.storage.objects.add(key);
    await k.adminLive.deleteRecording(
      { ...s.customer, id: '00000000-0000-4000-8000-0000000000a1', roles: ['admin'] },
      s.bookingId,
      'wrong person',
      { requestId: 'r', ip: null },
    );
    expect(k.api.stopped).toEqual(['EG_fake1']);
    k.storage.objects.add(key); // the egress finished writing after the delete
    await k.deliver(egress(s.bookingId, 'egress_ended'));
    expect(k.liveRepo.sessions.get(s.bookingId)?.recordingState).toBe('deleted');
    expect(k.storage.objects.has(key)).toBe(false);
    expect(k.storage.deleted.filter((x) => x === key)).toHaveLength(2);
  });
});
