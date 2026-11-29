/* eslint-disable @typescript-eslint/require-await -- in-memory fake: async only to satisfy the repository interface */
import { MAX_NETWORK_CHECKS, statesAllowing, type LiveTrigger } from '../live-session.js';
import type {
  AdminLiveQuery,
  AdminLiveRow,
  DeleteRecordingInput,
  LiveEventRecord,
  LiveParty,
  LiveSessionRecord,
  LiveVideoRepository,
  NetworkCheckInput,
  NetworkCheckRecord,
  NewLiveEvent,
  OutboxDraft,
  RecordingResult,
  TxAudit,
} from '../live-video.repository.js';
import type { BookingRecord } from '../../bookings/repositories/records.js';
import { randomUUID } from 'node:crypto';

export interface OutboxSink {
  enqueueOutbox(drafts: OutboxDraft[]): Promise<void>;
}
export interface BookingLookup {
  findById(id: string): Promise<BookingRecord | null>;
}

const IN_FLIGHT = ['starting', 'recording', 'processing'];

/** In-memory live sessions for unit and e2e tests (the Drizzle repository mirrors it, guard for guard). */
export class InMemoryLiveVideoRepository implements LiveVideoRepository {
  readonly sessions = new Map<string, LiveSessionRecord>();
  readonly events: (LiveEventRecord & { key: string | null })[] = [];
  readonly checks: NetworkCheckRecord[] = [];
  readonly audits: ({ actorId: string | null } & TxAudit)[] = [];
  now: () => Date = () => new Date();
  private seq = 0;

  constructor(
    private readonly outbox: OutboxSink,
    private readonly bookings: BookingLookup,
  ) {}

  private patch(id: string, p: Partial<LiveSessionRecord>): LiveSessionRecord {
    const next = { ...this.sessions.get(id)!, ...p, updatedAt: this.now() };
    this.sessions.set(id, next);
    return { ...next };
  }

  async ensureSession(bookingId: string, room: string) {
    if (!this.sessions.has(bookingId)) {
      const b = await this.bookings.findById(bookingId);
      if (!b || b.mode !== 'online') throw new Error('live_sessions need an online booking');
      const at = this.now();
      this.sessions.set(bookingId, {
        bookingId,
        room,
        state: 'scheduled',
        openedAt: null,
        startedAt: null,
        endedAt: null,
        customerJoinedAt: null,
        panditJoinedAt: null,
        recordingConsentAt: null,
        recordingConsentBy: null,
        panditRecordingConsentAt: null,
        panditRecordingConsentBy: null,
        recordingState: 'none',
        egressId: null,
        recordingKey: null,
        recordingDurationSeconds: null,
        recordingExpiresAt: null,
        createdAt: at,
        updatedAt: at,
      });
    }
    return { ...this.sessions.get(bookingId)! };
  }

  async findSession(bookingId: string) {
    const s = this.sessions.get(bookingId);
    return s ? { ...s } : null;
  }

  async transition(bookingId: string, trigger: Exclude<LiveTrigger, 'both_joined'>, at: Date) {
    const s = this.sessions.get(bookingId);
    if (!s || !statesAllowing(trigger).includes(s.state)) return null;
    if (trigger === 'open')
      return this.patch(bookingId, { state: 'open', openedAt: s.openedAt ?? at });
    if (trigger === 'room_finished') return this.patch(bookingId, { state: 'ended', endedAt: at });
    return this.patch(bookingId, { state: 'failed' });
  }

  async recordJoin(bookingId: string, party: LiveParty, at: Date) {
    const cur = this.sessions.get(bookingId);
    if (!cur) return { session: null, becameLive: false };
    const customerJoinedAt =
      party === 'customer' ? (cur.customerJoinedAt ?? at) : cur.customerJoinedAt;
    const panditJoinedAt = party === 'pandit' ? (cur.panditJoinedAt ?? at) : cur.panditJoinedAt;
    let { state, openedAt, startedAt } = cur;
    let becameLive = false;
    if (state !== 'ended') {
      if (state === 'scheduled' || state === 'failed') {
        state = 'open';
        openedAt = openedAt ?? at;
      }
      if (customerJoinedAt && panditJoinedAt && state !== 'live') {
        state = 'live';
        startedAt = startedAt ?? at;
        becameLive = true;
      }
    }
    return {
      session: this.patch(bookingId, {
        customerJoinedAt,
        panditJoinedAt,
        state,
        openedAt,
        startedAt,
      }),
      becameLive,
    };
  }

  async setConsent(bookingId: string, party: LiveParty, userId: string | null, at: Date) {
    const s = this.sessions.get(bookingId);
    if (!s) return 'missing' as const;
    if (!['scheduled', 'open', 'failed'].includes(s.state)) return 'started' as const;
    const stamp = userId === null ? null : at;
    this.patch(
      bookingId,
      party === 'customer'
        ? { recordingConsentAt: stamp, recordingConsentBy: userId }
        : { panditRecordingConsentAt: stamp, panditRecordingConsentBy: userId },
    );
    return 'ok' as const;
  }

  async beginRecording(bookingId: string, key: string) {
    const s = this.sessions.get(bookingId);
    if (
      !s ||
      s.state !== 'live' ||
      s.recordingState !== 'none' ||
      !s.recordingConsentAt ||
      !s.panditRecordingConsentAt
    ) {
      return null;
    }
    return this.patch(bookingId, { recordingState: 'starting', recordingKey: key });
  }

  async attachEgress(bookingId: string, egressId: string) {
    const s = this.sessions.get(bookingId);
    if (!s || !['starting', 'recording'].includes(s.recordingState) || s.egressId) return false;
    this.patch(bookingId, { egressId });
    return true;
  }

  async markRecordingStarted(bookingId: string, egressId: string) {
    const s = this.sessions.get(bookingId);
    if (!s || s.recordingState !== 'starting' || (s.egressId && s.egressId !== egressId))
      return false;
    this.patch(bookingId, { recordingState: 'recording', egressId });
    return true;
  }

  async endRecording(bookingId: string, egressId: string, result: RecordingResult) {
    const s = this.sessions.get(bookingId);
    if (!s || !IN_FLIGHT.includes(s.recordingState) || (s.egressId && s.egressId !== egressId))
      return null;
    return this.patch(bookingId, {
      recordingState: result.ready ? 'ready' : 'failed',
      egressId,
      recordingDurationSeconds: result.durationSeconds,
      recordingExpiresAt: result.ready ? result.expiresAt : null,
    });
  }

  async failRecording(bookingId: string) {
    const s = this.sessions.get(bookingId);
    if (!s || !IN_FLIGHT.includes(s.recordingState)) return false;
    this.patch(bookingId, { recordingState: 'failed' });
    return true;
  }

  async markRecordingDeleted(bookingId: string, input: DeleteRecordingInput) {
    const before = this.sessions.get(bookingId);
    if (!before || before.recordingState === 'none' || before.recordingState === 'deleted')
      return null;
    const after = this.patch(bookingId, { recordingState: 'deleted' });
    await this.appendEvent(bookingId, {
      kind: input.kind,
      actorId: input.actorId,
      data: { reason: input.reason },
    });
    this.audits.push({
      actorId: input.actorId,
      ...structuredClone(input.audit({ ...before }, after)),
    });
    return { before: { ...before }, after };
  }

  async listExpiredRecordings(now: Date, limit: number) {
    return [...this.sessions.values()]
      .filter(
        (s) => s.recordingState === 'ready' && s.recordingExpiresAt && s.recordingExpiresAt <= now,
      )
      .sort((a, b) => a.recordingExpiresAt!.getTime() - b.recordingExpiresAt!.getTime())
      .slice(0, limit)
      .map((s) => ({ ...s }));
  }

  async appendEvent(bookingId: string, e: NewLiveEvent) {
    if (e.key && this.events.some((x) => x.bookingId === bookingId && x.key === e.key))
      return false;
    this.events.push({
      id: ++this.seq,
      bookingId,
      kind: e.kind,
      actorId: e.actorId ?? null,
      data: structuredClone(e.data ?? {}),
      createdAt: this.now(),
      key: e.key ?? null,
    });
    return true;
  }

  async listEvents(bookingId: string, limit: number) {
    return this.events
      .filter((e) => e.bookingId === bookingId)
      .slice(0, limit)
      .map(({ key: _key, ...rest }) => rest);
  }

  async addNetworkCheck(input: NetworkCheckInput) {
    if (this.checks.filter((c) => c.bookingId === input.bookingId).length >= MAX_NETWORK_CHECKS)
      return false;
    this.checks.push({ ...input, id: randomUUID(), createdAt: this.now() });
    return true;
  }

  async listNetworkChecks(bookingId: string, limit: number) {
    return this.checks
      .filter((c) => c.bookingId === bookingId)
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
      .slice(0, limit);
  }

  async listForAdmin(q: AdminLiveQuery): Promise<AdminLiveRow[]> {
    const rows: AdminLiveRow[] = [];
    for (const s of this.sessions.values()) {
      const b = await this.bookings.findById(s.bookingId);
      if (!b) continue;
      if (q.state && s.state !== q.state) continue;
      if (q.from && b.scheduledFor < q.from) continue;
      if (q.to && b.scheduledFor >= q.to) continue;
      rows.push({
        session: { ...s },
        bookingCode: b.code,
        bookingStatus: b.status,
        scheduledFor: b.scheduledFor,
        durationMinutes: b.durationMinutes,
      });
    }
    rows.sort(
      (a, b) =>
        b.session.createdAt.getTime() - a.session.createdAt.getTime() ||
        b.session.bookingId.localeCompare(a.session.bookingId),
    );
    const after = q.after;
    return rows
      .filter(
        (r) =>
          !after ||
          r.session.createdAt.toISOString() < after.at ||
          (r.session.createdAt.toISOString() === after.at && r.session.bookingId < after.id),
      )
      .slice(0, q.limit);
  }

  enqueueOutbox(drafts: OutboxDraft[]) {
    return this.outbox.enqueueOutbox(drafts);
  }
}
