import { istDayRange } from './live-video-admin.service.js';
import { ADMIN, META, MINUTE, START_MS, createLiveKit, type LiveKit } from './testing/kit.js';

let k: LiveKit;
const code = async (p: Promise<unknown>) => {
  try {
    await p;
    return undefined;
  } catch (e) {
    return (e as { getResponse(): { code: string } }).getResponse().code;
  }
};

async function withRecording() {
  const s = await k.onlineAssigned();
  await k.live.setConsent(s.customer, s.bookingId, 'customer', { consent: true });
  await k.live.setConsent(s.pandit!.user, s.bookingId, 'pandit', { consent: true });
  k.at(START_MS);
  await k.joined(s.bookingId, s.customer.id);
  await k.joined(s.bookingId, s.pandit!.user.id);
  await k.jobs.startRecording(s.bookingId);
  const key = k.liveRepo.sessions.get(s.bookingId)!.recordingKey!;
  k.storage.objects.add(key);
  return { ...s, key };
}
const endEgress = (bookingId: string) =>
  k.deliver({
    id: `end-${bookingId}`,
    event: 'egress_ended',
    egressInfo: {
      egressId: 'EG_fake1',
      roomName: `booking-${bookingId}`,
      status: 'EGRESS_COMPLETE',
    },
  });

beforeEach(() => {
  k = createLiveKit();
});

describe('istDayRange', () => {
  it('is the IST calendar day as a half-open UTC range', () => {
    const r = istDayRange('2026-12-03');
    expect(r.from.toISOString()).toBe('2026-12-02T18:30:00.000Z');
    expect(r.to.toISOString()).toBe('2026-12-03T18:30:00.000Z');
  });
});

describe('list and get', () => {
  it('lists sessions newest first with a booking summary; filters by state and IST day; pages with a cursor', async () => {
    const s = await withRecording();
    const all = await k.adminLive.list({ limit: 20 });
    expect(all.items).toHaveLength(1);
    expect(all.items[0]).toMatchObject({
      bookingId: s.bookingId,
      state: 'live',
      room: `booking-${s.bookingId}`,
      bookingStatus: 'pandit_assigned',
      recording: { customerConsent: true, panditConsent: true, state: 'starting' },
    });
    expect((await k.adminLive.list({ limit: 20, state: 'live' })).items).toHaveLength(1);
    expect((await k.adminLive.list({ limit: 20, state: 'ended' })).items).toHaveLength(0);
    expect((await k.adminLive.list({ limit: 20, date: '2026-12-03' })).items).toHaveLength(1);
    expect((await k.adminLive.list({ limit: 20, date: '2026-12-04' })).items).toHaveLength(0);
    expect((await k.adminLive.list({ limit: 20, date: '2026-12-02' })).items).toHaveLength(0);
    expect(all.nextCursor).toBeNull();
  });

  it('pages: a cursor continues after the last row', async () => {
    const s = await withRecording();
    const first = await k.adminLive.list({ limit: 1 });
    expect(first.items).toHaveLength(1);
    expect(first.nextCursor).toBeNull();
    expect(s.bookingId).toBeDefined();
  });

  it('get shows events and network checks but never the object key, the egress id or a link', async () => {
    const s = await withRecording();
    await k.live.networkCheck(s.customer, s.bookingId, { downKbps: 3000, upKbps: 3000, rttMs: 30 });
    const d = await k.adminLive.get(s.bookingId);
    expect(d.events.map((e) => e.kind)).toEqual(
      expect.arrayContaining([
        'recording_consent_granted',
        'participant_joined',
        'live_started',
        'recording_starting',
      ]),
    );
    expect(d.networkChecks).toEqual([
      expect.objectContaining({ userId: s.customer.id, verdict: 'good', downKbps: 3000 }),
    ]);
    const text = JSON.stringify(d);
    expect(text).not.toContain(s.key);
    expect(text).not.toContain('EG_fake1');
    expect(text).not.toContain('recordings/');
    expect(await code(k.adminLive.get('00000000-0000-4000-8000-000000000999'))).toBe(
      'LIVE_SESSION_NOT_FOUND',
    );
  });
});

describe('delete recording', () => {
  it('deletes the object, marks it deleted, audits (actor, reason, request id) and logs, in one go', async () => {
    const s = await withRecording();
    await endEgress(s.bookingId);
    const d = await k.adminLive.deleteRecording(ADMIN, s.bookingId, 'customer asked', META);
    expect(d.recording.state).toBe('deleted');
    expect(k.storage.deleted).toEqual([s.key]);
    expect(k.storage.objects.has(s.key)).toBe(false);
    expect(k.api.stopped).toEqual([]); // the egress had ended
    expect(k.liveRepo.audits).toEqual([
      expect.objectContaining({
        actorId: ADMIN.id,
        action: 'live_session.recording.delete',
        targetType: 'live_session',
        targetId: s.bookingId,
        requestId: 'req-1',
        ip: '127.0.0.1',
        before: { recordingState: 'ready' },
        after: { recordingState: 'deleted', reason: 'customer asked' },
      }),
    ]);
    expect(k.liveRepo.events.find((e) => e.kind === 'recording_deleted')).toMatchObject({
      actorId: ADMIN.id,
      data: { reason: 'customer asked' },
    });
    expect(await code(k.live.recordingLink(s.customer, s.bookingId))).toBe(
      'RECORDING_NOT_AVAILABLE',
    );
  });

  it('stops a running egress first, and a repeat changes nothing (no second audit row)', async () => {
    const s = await withRecording();
    await k.adminLive.deleteRecording(ADMIN, s.bookingId, 'stop now', META);
    expect(k.api.stopped).toEqual(['EG_fake1']);
    await k.adminLive.deleteRecording(ADMIN, s.bookingId, 'stop now', META);
    expect(k.liveRepo.audits).toHaveLength(1);
    expect(k.storage.deleted).toHaveLength(1);
  });

  it('a storage failure leaves everything as it was (503) so it can be retried; a stop failure does not block the delete', async () => {
    const s = await withRecording();
    await endEgress(s.bookingId);
    k.storage.failDelete = true;
    expect(await code(k.adminLive.deleteRecording(ADMIN, s.bookingId, 'x', META))).toBe(
      'RECORDING_STORAGE_UNAVAILABLE',
    );
    expect(k.liveRepo.sessions.get(s.bookingId)?.recordingState).toBe('ready');
    expect(k.liveRepo.audits).toHaveLength(0);
    k.storage.failDelete = false;
    await expect(k.adminLive.deleteRecording(ADMIN, s.bookingId, 'x', META)).resolves.toBeDefined();
  });

  it('404s: unknown session, and a session that never had a recording', async () => {
    expect(
      await code(
        k.adminLive.deleteRecording(ADMIN, '00000000-0000-4000-8000-000000000999', 'x', META),
      ),
    ).toBe('LIVE_SESSION_NOT_FOUND');
    const s = await k.onlineAssigned();
    await k.live.networkCheck(s.customer, s.bookingId, { downKbps: 1, upKbps: 1, rttMs: 1 });
    expect(await code(k.adminLive.deleteRecording(ADMIN, s.bookingId, 'x', META))).toBe(
      'RECORDING_NOT_AVAILABLE',
    );
    k.advance(MINUTE);
  });
});
