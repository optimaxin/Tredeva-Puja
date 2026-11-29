import { Injectable } from '@nestjs/common';
import {
  and,
  asc,
  desc,
  eq,
  gte,
  inArray,
  isNotNull,
  isNull,
  lt,
  lte,
  or,
  sql,
  type SQL,
} from 'drizzle-orm';
import { DbService } from '../../../db/db.module.js';
import { adminAuditLog } from '../../../db/schema/admin-audit-log.js';
import { bookings, outbox } from '../../../db/schema/bookings.js';
import {
  liveNetworkChecks,
  liveSessionEvents,
  liveSessions,
  type LiveSessionEventRow,
  type LiveSessionRow,
} from '../../../db/schema/live-video.js';
import { redactPii } from '../../admin/pii-mask.js';
import { pgErrorCode } from '../../catalog/drizzle/pg-errors.js';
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

type Tx = Parameters<Parameters<DbService['client']['transaction']>[0]>[0];
type Q = Pick<Tx, 'insert' | 'select' | 'update' | 'delete' | 'execute'>;

const toSession = (r: LiveSessionRow): LiveSessionRecord => ({ ...r });
const toEvent = (r: LiveSessionEventRow): LiveEventRecord => ({
  id: r.id,
  bookingId: r.bookingId,
  kind: r.kind,
  actorId: r.actorId,
  data: r.data,
  createdAt: r.createdAt,
});

const OPEN_FOR_CONSENT = ['scheduled', 'open', 'failed'] as const;
const IN_FLIGHT = ['starting', 'recording', 'processing'] as const;

@Injectable()
export class DrizzleLiveVideoRepository implements LiveVideoRepository {
  constructor(private readonly dbService: DbService) {}

  private get db() {
    return this.dbService.client;
  }

  private async insertAudit(tx: Q, actorId: string | null, a: TxAudit): Promise<void> {
    await tx.insert(adminAuditLog).values({
      actorUserId: actorId,
      action: a.action,
      targetType: a.targetType,
      targetId: a.targetId,
      before: redactPii(a.before),
      after: redactPii(a.after),
      requestId: a.requestId,
      ip: a.ip,
    });
  }

  private async insertEvent(q: Q, bookingId: string, e: NewLiveEvent): Promise<boolean> {
    const rows = await q
      .insert(liveSessionEvents)
      .values({
        bookingId,
        kind: e.kind,
        actorId: e.actorId ?? null,
        data: e.data ?? {},
        eventKey: e.key ?? null,
      })
      .onConflictDoNothing()
      .returning({ id: liveSessionEvents.id });
    return rows.length > 0;
  }

  async ensureSession(bookingId: string, room: string): Promise<LiveSessionRecord> {
    await this.db.insert(liveSessions).values({ bookingId, room }).onConflictDoNothing();
    const found = await this.findSession(bookingId);
    if (!found) throw new Error('live session vanished after insert');
    return found;
  }

  async findSession(bookingId: string): Promise<LiveSessionRecord | null> {
    const [row] = await this.db
      .select()
      .from(liveSessions)
      .where(eq(liveSessions.bookingId, bookingId));
    return row ? toSession(row) : null;
  }

  async transition(
    bookingId: string,
    trigger: Exclude<LiveTrigger, 'both_joined'>,
    at: Date,
  ): Promise<LiveSessionRecord | null> {
    const set =
      trigger === 'open'
        ? {
            state: 'open' as const,
            openedAt: sql`coalesce(${liveSessions.openedAt}, ${at.toISOString()}::timestamptz)`,
          }
        : trigger === 'room_finished'
          ? { state: 'ended' as const, endedAt: at }
          : { state: 'failed' as const };
    const [row] = await this.db
      .update(liveSessions)
      .set(set)
      .where(
        and(
          eq(liveSessions.bookingId, bookingId),
          inArray(liveSessions.state, statesAllowing(trigger)),
        ),
      )
      .returning();
    return row ? toSession(row) : null;
  }

  recordJoin(bookingId: string, party: LiveParty, at: Date) {
    return this.db.transaction(async (tx) => {
      const [cur] = await tx
        .select()
        .from(liveSessions)
        .where(eq(liveSessions.bookingId, bookingId))
        .for('update');
      if (!cur) return { session: null, becameLive: false };
      const customerJoinedAt =
        party === 'customer' ? (cur.customerJoinedAt ?? at) : cur.customerJoinedAt;
      const panditJoinedAt = party === 'pandit' ? (cur.panditJoinedAt ?? at) : cur.panditJoinedAt;
      let state = cur.state;
      let openedAt = cur.openedAt;
      let startedAt = cur.startedAt;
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
      const [row] = await tx
        .update(liveSessions)
        .set({ customerJoinedAt, panditJoinedAt, state, openedAt, startedAt })
        .where(eq(liveSessions.bookingId, bookingId))
        .returning();
      return { session: row ? toSession(row) : null, becameLive };
    });
  }

  async setConsent(bookingId: string, party: LiveParty, userId: string | null, at: Date) {
    const stamp = userId === null ? null : at;
    const cols =
      party === 'customer'
        ? { recordingConsentAt: stamp, recordingConsentBy: userId }
        : { panditRecordingConsentAt: stamp, panditRecordingConsentBy: userId };
    const rows = await this.db
      .update(liveSessions)
      .set(cols)
      .where(
        and(
          eq(liveSessions.bookingId, bookingId),
          inArray(liveSessions.state, [...OPEN_FOR_CONSENT]),
        ),
      )
      .returning({ id: liveSessions.bookingId });
    if (rows.length > 0) return 'ok' as const;
    return (await this.findSession(bookingId)) ? ('started' as const) : ('missing' as const);
  }

  async beginRecording(bookingId: string, key: string) {
    const [row] = await this.db
      .update(liveSessions)
      .set({ recordingState: 'starting', recordingKey: key })
      .where(
        and(
          eq(liveSessions.bookingId, bookingId),
          eq(liveSessions.state, 'live'),
          eq(liveSessions.recordingState, 'none'),
          isNotNull(liveSessions.recordingConsentAt),
          isNotNull(liveSessions.panditRecordingConsentAt),
        ),
      )
      .returning();
    return row ? toSession(row) : null;
  }

  async attachEgress(bookingId: string, egressId: string) {
    const rows = await this.db
      .update(liveSessions)
      .set({ egressId })
      .where(
        and(
          eq(liveSessions.bookingId, bookingId),
          inArray(liveSessions.recordingState, ['starting', 'recording']),
          isNull(liveSessions.egressId),
        ),
      )
      .returning({ id: liveSessions.bookingId });
    return rows.length > 0;
  }

  async markRecordingStarted(bookingId: string, egressId: string) {
    const rows = await this.db
      .update(liveSessions)
      .set({ recordingState: 'recording', egressId })
      .where(
        and(
          eq(liveSessions.bookingId, bookingId),
          eq(liveSessions.recordingState, 'starting'),
          or(isNull(liveSessions.egressId), eq(liveSessions.egressId, egressId)),
        ),
      )
      .returning({ id: liveSessions.bookingId });
    return rows.length > 0;
  }

  async endRecording(bookingId: string, egressId: string, result: RecordingResult) {
    const [row] = await this.db
      .update(liveSessions)
      .set({
        recordingState: result.ready ? 'ready' : 'failed',
        egressId,
        recordingDurationSeconds: result.durationSeconds,
        recordingExpiresAt: result.ready ? result.expiresAt : null,
      })
      .where(
        and(
          eq(liveSessions.bookingId, bookingId),
          inArray(liveSessions.recordingState, [...IN_FLIGHT]),
          or(isNull(liveSessions.egressId), eq(liveSessions.egressId, egressId)),
        ),
      )
      .returning();
    return row ? toSession(row) : null;
  }

  async failRecording(bookingId: string) {
    const rows = await this.db
      .update(liveSessions)
      .set({ recordingState: 'failed' })
      .where(
        and(
          eq(liveSessions.bookingId, bookingId),
          inArray(liveSessions.recordingState, [...IN_FLIGHT]),
        ),
      )
      .returning({ id: liveSessions.bookingId });
    return rows.length > 0;
  }

  markRecordingDeleted(bookingId: string, input: DeleteRecordingInput) {
    return this.db.transaction(async (tx) => {
      const [cur] = await tx
        .select()
        .from(liveSessions)
        .where(eq(liveSessions.bookingId, bookingId))
        .for('update');
      if (!cur || cur.recordingState === 'none' || cur.recordingState === 'deleted') return null;
      const [row] = await tx
        .update(liveSessions)
        .set({ recordingState: 'deleted' })
        .where(eq(liveSessions.bookingId, bookingId))
        .returning();
      const before = toSession(cur);
      const after = toSession(row!);
      await this.insertEvent(tx, bookingId, {
        kind: input.kind,
        actorId: input.actorId,
        data: { reason: input.reason },
      });
      await this.insertAudit(tx, input.actorId, input.audit(before, after));
      return { before, after };
    });
  }

  async listExpiredRecordings(now: Date, limit: number) {
    const rows = await this.db
      .select()
      .from(liveSessions)
      .where(
        and(eq(liveSessions.recordingState, 'ready'), lte(liveSessions.recordingExpiresAt, now)),
      )
      .orderBy(asc(liveSessions.recordingExpiresAt))
      .limit(limit);
    return rows.map(toSession);
  }

  appendEvent(bookingId: string, event: NewLiveEvent) {
    return this.insertEvent(this.db, bookingId, event);
  }

  async listEvents(bookingId: string, limit: number) {
    const rows = await this.db
      .select()
      .from(liveSessionEvents)
      .where(eq(liveSessionEvents.bookingId, bookingId))
      .orderBy(asc(liveSessionEvents.id))
      .limit(limit);
    return rows.map(toEvent);
  }

  async addNetworkCheck(input: NetworkCheckInput) {
    try {
      // The cap trigger in 0016 serialises and refuses the 21st; the count here only avoids a doomed insert in the common case.
      const [{ n } = { n: 0 }] = await this.db
        .select({ n: sql<number>`count(*)::int` })
        .from(liveNetworkChecks)
        .where(eq(liveNetworkChecks.bookingId, input.bookingId));
      if (n >= MAX_NETWORK_CHECKS) return false;
      await this.db.insert(liveNetworkChecks).values(input);
      return true;
    } catch (err) {
      if (
        pgErrorCode(err) === '23514' &&
        /live_network_checks_cap|at most 20/.test(String((err as Error).message))
      ) {
        return false;
      }
      throw err;
    }
  }

  async listNetworkChecks(bookingId: string, limit: number): Promise<NetworkCheckRecord[]> {
    const rows = await this.db
      .select()
      .from(liveNetworkChecks)
      .where(eq(liveNetworkChecks.bookingId, bookingId))
      .orderBy(desc(liveNetworkChecks.createdAt), desc(liveNetworkChecks.id))
      .limit(limit);
    return rows.map((r) => ({ ...r }));
  }

  async listForAdmin(q: AdminLiveQuery): Promise<AdminLiveRow[]> {
    const where: SQL[] = [];
    if (q.state) where.push(eq(liveSessions.state, q.state));
    if (q.from) where.push(gte(bookings.scheduledFor, q.from));
    if (q.to) where.push(lt(bookings.scheduledFor, q.to));
    if (q.after) {
      const at = new Date(q.after.at);
      where.push(
        or(
          lt(liveSessions.createdAt, at),
          and(eq(liveSessions.createdAt, at), lt(liveSessions.bookingId, q.after.id)),
        )!,
      );
    }
    const rows = await this.db
      .select({
        session: liveSessions,
        code: bookings.code,
        status: bookings.status,
        scheduledFor: bookings.scheduledFor,
        durationMinutes: bookings.durationMinutes,
      })
      .from(liveSessions)
      .innerJoin(bookings, eq(bookings.id, liveSessions.bookingId))
      .where(where.length ? and(...where) : undefined)
      .orderBy(desc(liveSessions.createdAt), desc(liveSessions.bookingId))
      .limit(q.limit);
    return rows.map((r) => ({
      session: toSession(r.session),
      bookingCode: r.code,
      bookingStatus: r.status,
      scheduledFor: r.scheduledFor,
      durationMinutes: r.durationMinutes,
    }));
  }

  async enqueueOutbox(drafts: OutboxDraft[]): Promise<void> {
    if (drafts.length === 0) return;
    await this.db
      .insert(outbox)
      .values(
        drafts.map((d) => ({
          topic: d.topic,
          payload: d.payload,
          dedupeKey: d.dedupeKey ?? null,
          ...(d.availableAt ? { availableAt: d.availableAt } : {}),
        })),
      )
      .onConflictDoNothing();
  }
}
