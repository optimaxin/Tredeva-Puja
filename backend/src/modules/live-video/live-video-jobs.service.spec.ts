import { OUTBOX_TOPIC } from '../../workers/outbox-topics.js';
import { LiveVideoHandlers } from './live-video.handlers.js';
import { createLiveKit, MINUTE, START_MS, type LiveKit } from './testing/kit.js';

let k: LiveKit;
const rows = (topic: string) => k.repo.outbox.filter((o) => o.topic === topic);
const kinds = (id: string) =>
  k.liveRepo.events.filter((e) => e.bookingId === id).map((e) => e.kind);

beforeEach(() => {
  k = createLiveKit();
});

describe('live.on-confirmed (the delayed room-open job)', () => {
  it('schedules live.open-room at scheduled_for - 15 min for an online booking, once', async () => {
    const s = await k.onlineAssigned('confirmed');
    await k.jobs.onConfirmed(s.bookingId);
    await k.jobs.onConfirmed(s.bookingId);
    const r = rows(OUTBOX_TOPIC.liveOpenRoom);
    expect(r).toHaveLength(1);
    expect(r[0]).toMatchObject({
      payload: { bookingId: s.bookingId },
      availableAt: new Date(START_MS - 15 * MINUTE),
    });
  });

  it('is due immediately when the slot is already inside 15 minutes, and ignores offline or unknown bookings', async () => {
    const s = await k.onlineAssigned('confirmed');
    k.at(START_MS - 5 * MINUTE);
    await k.jobs.onConfirmed(s.bookingId);
    expect(rows(OUTBOX_TOPIC.liveOpenRoom)[0]!.availableAt).toEqual(
      new Date(START_MS - 5 * MINUTE),
    );
    await k.jobs.onConfirmed('00000000-0000-4000-8000-000000000999');
    expect(rows(OUTBOX_TOPIC.liveOpenRoom)).toHaveLength(1);
    const other = createLiveKit();
    const off = await other.assigned();
    await other.jobs.onConfirmed(off.bookingId);
    expect(other.repo.outbox.filter((o) => o.topic === OUTBOX_TOPIC.liveOpenRoom)).toHaveLength(0);
  });

  it('is the job `booking.confirmed` fans out to, and the worker registers it with the other live jobs', () => {
    const registered: string[] = [];
    const queue = { process: (name: string) => registered.push(name) };
    new LiveVideoHandlers(k.jobs).register({
      queue,
      counted: (_n: string, h: unknown) => h,
    } as never);
    expect(registered).toEqual([
      'live.on-confirmed',
      'live.open-room',
      'live.start-recording',
      'live.retention',
    ]);
  });
});

describe('live.open-room', () => {
  it('creates the room (emptyTimeout, metadata) and moves the session to open, idempotently', async () => {
    const s = await k.onlineAssigned();
    k.at(START_MS - 15 * MINUTE);
    await k.jobs.openRoom(s.bookingId);
    expect(k.api.rooms).toEqual([
      {
        name: `booking-${s.bookingId}`,
        emptyTimeoutSeconds: 1800,
        departureTimeoutSeconds: 120,
        metadata: JSON.stringify({ bookingId: s.bookingId }),
      },
    ]);
    expect(k.liveRepo.sessions.get(s.bookingId)).toMatchObject({
      state: 'open',
      openedAt: new Date(START_MS - 15 * MINUTE),
    });
    await k.jobs.openRoom(s.bookingId);
    expect(k.api.rooms).toHaveLength(1);
    expect(kinds(s.bookingId)).toEqual(['room_opened']);
  });

  it("also opens a booking that is paid but has no pandit yet (the room is the booking's, not the pandit's)", async () => {
    const s = await k.onlineAssigned('confirmed');
    k.at(START_MS - 10 * MINUTE);
    await k.jobs.openRoom(s.bookingId);
    expect(k.liveRepo.sessions.get(s.bookingId)?.state).toBe('open');
  });

  it('does not run early: it queues itself for the opening time instead', async () => {
    const s = await k.onlineAssigned();
    k.at(START_MS - 60 * MINUTE);
    await k.jobs.openRoom(s.bookingId);
    expect(k.api.rooms).toHaveLength(0);
    const again = rows(OUTBOX_TOPIC.liveOpenRoom);
    expect(again).toHaveLength(1);
    expect(again[0]!.availableAt).toEqual(new Date(START_MS - 15 * MINUTE));
    await k.jobs.openRoom(s.bookingId);
    expect(rows(OUTBOX_TOPIC.liveOpenRoom)).toHaveLength(1); // de-duplicated
  });

  it('skips cancelled, offline and past-window bookings, and does nothing when LiveKit is not configured', async () => {
    const other = createLiveKit();
    const off = await other.assigned();
    other.at(START_MS - 15 * MINUTE);
    await other.jobs.openRoom(off.bookingId);
    expect(other.api.rooms).toHaveLength(0);
    expect(other.liveRepo.sessions.has(off.bookingId)).toBe(false);
    const s = await k.onlineAssigned();
    k.at(START_MS + 3 * 60 * MINUTE);
    await k.jobs.openRoom(s.bookingId);
    k.at(START_MS - 15 * MINUTE);
    k.api.configured = false;
    await k.jobs.openRoom(s.bookingId);
    expect(k.api.rooms).toHaveLength(0);
    expect(k.liveRepo.sessions.has(s.bookingId)).toBe(false);
  });

  it('skips a cancelled booking', async () => {
    const s = await k.onlineAssigned();
    await k.transitions.apply(
      s.bookingId,
      'cancel',
      { userId: s.customer.id, role: 'customer' },
      { reason: 'x' },
    );
    k.at(START_MS - 15 * MINUTE);
    await k.jobs.openRoom(s.bookingId);
    expect(k.api.rooms).toHaveLength(0);
  });

  it('a LiveKit failure throws so the queue retries; the FINAL attempt marks the session failed and ends; a join recovers it', async () => {
    const s = await k.onlineAssigned();
    k.at(START_MS - 15 * MINUTE);
    k.api.failCreateRoom = 2;
    await expect(k.jobs.openRoom(s.bookingId, { isFinalAttempt: false })).rejects.toThrow();
    expect(k.liveRepo.sessions.get(s.bookingId)?.state).toBe('scheduled');
    await expect(k.jobs.openRoom(s.bookingId, { isFinalAttempt: true })).resolves.toBeUndefined();
    expect(k.liveRepo.sessions.get(s.bookingId)?.state).toBe('failed');
    expect(kinds(s.bookingId)).toEqual(['room_open_failed']);
    // a failed open never blocks the session: tokens still issue and the first join (room auto-created) opens it
    await expect(
      k.live.issueToken(s.customer, s.bookingId, 'customer', false),
    ).resolves.toBeDefined();
    await k.joined(s.bookingId, s.customer.id);
    expect(k.liveRepo.sessions.get(s.bookingId)?.state).toBe('open');
  });

  it('a later successful run re-opens a failed session', async () => {
    const s = await k.onlineAssigned();
    k.at(START_MS - 15 * MINUTE);
    k.api.failCreateRoom = 1;
    await k.jobs.openRoom(s.bookingId, { isFinalAttempt: true });
    expect(k.liveRepo.sessions.get(s.bookingId)?.state).toBe('failed');
    await k.jobs.openRoom(s.bookingId);
    expect(k.liveRepo.sessions.get(s.bookingId)?.state).toBe('open');
  });
});

describe('live.start-recording', () => {
  async function live(consent = true) {
    const s = await k.onlineAssigned();
    if (consent) {
      await k.live.setConsent(s.customer, s.bookingId, 'customer', { consent: true });
      await k.live.setConsent(s.pandit!.user, s.bookingId, 'pandit', { consent: true });
    }
    k.at(START_MS);
    await k.joined(s.bookingId, s.customer.id);
    await k.joined(s.bookingId, s.pandit!.user.id);
    return s;
  }

  it('starts ONE room-composite egress into the PRIVATE bucket under recordings/<booking>/<id>.mp4, however often it runs', async () => {
    const s = await live();
    await k.jobs.startRecording(s.bookingId);
    await k.jobs.startRecording(s.bookingId);
    expect(k.api.recordings).toHaveLength(1);
    const r = k.api.recordings[0]!;
    expect(r.roomName).toBe(`booking-${s.bookingId}`);
    expect(r.key).toMatch(new RegExp(`^recordings/${s.bookingId}/[0-9a-f-]{36}\\.mp4$`));
    expect(r.target.bucket).toBe('recordings-private');
    expect(r.target.bucket).not.toBe('public-catalog');
    expect(k.liveRepo.sessions.get(s.bookingId)).toMatchObject({
      recordingState: 'starting',
      egressId: r.egressId,
      recordingKey: r.key,
    });
    expect(kinds(s.bookingId)).toContain('recording_starting');
  });

  it('never starts without BOTH consents (no egress, no state change, a skipped event)', async () => {
    const s = await live(false);
    await k.live
      .setConsent(s.customer, s.bookingId, 'customer', { consent: true })
      .catch(() => undefined); // too late: live
    await k.jobs.startRecording(s.bookingId);
    expect(k.api.recordings).toHaveLength(0);
    expect(k.liveRepo.sessions.get(s.bookingId)?.recordingState).toBe('none');
    expect(k.liveRepo.events.find((e) => e.kind === 'recording_skipped')?.data).toEqual({
      reason: 'no_consent_or_not_live',
    });
  });

  it('does nothing when recording is off, or LiveKit or the private bucket is not configured', async () => {
    const s = await live();
    k.storage.configured = false;
    await k.jobs.startRecording(s.bookingId);
    k.storage.configured = true;
    k.api.configured = false;
    await k.jobs.startRecording(s.bookingId);
    expect(k.api.recordings).toHaveLength(0);
    expect(k.liveRepo.sessions.get(s.bookingId)?.recordingState).toBe('none');
  });

  it('a start failure throws (retry) and resumes with the same object key; the FINAL attempt marks the recording failed', async () => {
    const s = await live();
    k.api.failStartRecording = 2;
    await expect(k.jobs.startRecording(s.bookingId, { isFinalAttempt: false })).rejects.toThrow();
    const key = k.liveRepo.sessions.get(s.bookingId)!.recordingKey;
    expect(k.liveRepo.sessions.get(s.bookingId)?.recordingState).toBe('starting');
    await expect(
      k.jobs.startRecording(s.bookingId, { isFinalAttempt: true }),
    ).resolves.toBeUndefined();
    expect(k.liveRepo.sessions.get(s.bookingId)).toMatchObject({
      recordingState: 'failed',
      recordingKey: key,
    });
    expect(kinds(s.bookingId)).toContain('recording_failed');
    // the session itself carries on
    expect(k.liveRepo.sessions.get(s.bookingId)?.state).toBe('live');
  });

  it('a retry after a failed first attempt starts the egress with the same key', async () => {
    const s = await live();
    k.api.failStartRecording = 1;
    await expect(k.jobs.startRecording(s.bookingId)).rejects.toThrow();
    const key = k.liveRepo.sessions.get(s.bookingId)!.recordingKey;
    await k.jobs.startRecording(s.bookingId);
    expect(k.api.recordings).toHaveLength(1);
    expect(k.api.recordings[0]!.key).toBe(key);
  });
});

describe('live.retention', () => {
  async function readyRecording() {
    const s = await k.onlineAssigned();
    await k.live.setConsent(s.customer, s.bookingId, 'customer', { consent: true });
    await k.live.setConsent(s.pandit!.user, s.bookingId, 'pandit', { consent: true });
    k.at(START_MS);
    await k.joined(s.bookingId, s.customer.id);
    await k.joined(s.bookingId, s.pandit!.user.id);
    await k.jobs.startRecording(s.bookingId);
    const key = k.liveRepo.sessions.get(s.bookingId)!.recordingKey!;
    k.storage.objects.add(key);
    await k.deliver({
      id: 'end1',
      event: 'egress_ended',
      egressInfo: {
        egressId: 'EG_fake1',
        roomName: `booking-${s.bookingId}`,
        status: 'EGRESS_COMPLETE',
      },
    });
    return { ...s, key };
  }

  it('deletes recordings past their expiry from the private bucket, marks them deleted, audits and logs; others are kept', async () => {
    const s = await readyRecording();
    k.advance(89 * 86_400_000);
    expect(await k.jobs.retention()).toEqual({ checked: 0, deleted: 0, errors: 0 });
    k.advance(2 * 86_400_000);
    expect(await k.jobs.retention()).toEqual({ checked: 1, deleted: 1, errors: 0 });
    expect(k.storage.deleted).toEqual([s.key]);
    expect(k.liveRepo.sessions.get(s.bookingId)?.recordingState).toBe('deleted');
    expect(kinds(s.bookingId)).toContain('recording_expired');
    expect(k.liveRepo.audits).toHaveLength(1);
    expect(k.liveRepo.audits[0]).toMatchObject({
      actorId: null,
      action: 'live_session.recording.expire',
      targetType: 'live_session',
      targetId: s.bookingId,
    });
    expect(await k.jobs.retention()).toEqual({ checked: 0, deleted: 0, errors: 0 }); // idempotent
  });

  it('a storage failure leaves the row ready for the next pass', async () => {
    const s = await readyRecording();
    k.advance(91 * 86_400_000);
    k.storage.failDelete = true;
    expect(await k.jobs.retention()).toEqual({ checked: 1, deleted: 0, errors: 1 });
    expect(k.liveRepo.sessions.get(s.bookingId)?.recordingState).toBe('ready');
    k.storage.failDelete = false;
    expect(await k.jobs.retention()).toEqual({ checked: 1, deleted: 1, errors: 0 });
  });

  it('does nothing without the private bucket configured', async () => {
    await readyRecording();
    k.advance(91 * 86_400_000);
    k.storage.configured = false;
    expect(await k.jobs.retention()).toEqual({ checked: 0, deleted: 0, errors: 0 });
  });
});
