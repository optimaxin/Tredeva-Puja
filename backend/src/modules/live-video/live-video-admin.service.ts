import { Inject, Injectable, Logger } from '@nestjs/common';
import { buildPage, parsePageQuery, type Page } from '../../common/pagination/cursor.js';
import type { AuditMeta } from '../admin/audit/audit-context.js';
import type { AuthUser } from '../auth/auth.types.js';
import {
  BOOKINGS_REPOSITORY,
  type BookingsRepository,
} from '../bookings/repositories/bookings.repository.js';
import type { AdminListQuery } from './dto/schemas.js';
import {
  liveSessionNotFound,
  recordingNotAvailable,
  recordingStorageUnavailable,
} from './errors.js';
import { LIVEKIT_SERVER_API, type LiveKitServerApi } from './livekit-api.js';
import {
  LIVE_VIDEO_REPOSITORY,
  type AdminLiveRow,
  type LiveSessionRecord,
  type LiveVideoRepository,
} from './live-video.repository.js';
import {
  RECORDING_STORAGE,
  RecordingStorageError,
  type RecordingStorage,
} from './recording-storage.js';

const IST_OFFSET_MS = 5.5 * 3_600_000;
const DAY_MS = 86_400_000;
const EVENTS_SHOWN = 200;
const CHECKS_SHOWN = 20;

/** `[start, end)` of an IST calendar day (`YYYY-MM-DD`). */
export function istDayRange(date: string): { from: Date; to: Date } {
  const from = new Date(Date.parse(`${date}T00:00:00.000Z`) - IST_OFFSET_MS);
  return { from, to: new Date(from.getTime() + DAY_MS) };
}

export interface AdminSessionView {
  bookingId: string;
  bookingCode: string;
  bookingStatus: string;
  scheduledFor: string;
  durationMinutes: number;
  room: string;
  state: string;
  openedAt: string | null;
  startedAt: string | null;
  endedAt: string | null;
  customerJoinedAt: string | null;
  panditJoinedAt: string | null;
  recording: {
    customerConsent: boolean;
    panditConsent: boolean;
    state: string;
    durationSeconds: number | null;
    expiresAt: string | null;
  };
  createdAt: string;
}

export interface AdminSessionDetail extends AdminSessionView {
  events: {
    id: number;
    kind: string;
    actorId: string | null;
    data: Record<string, unknown>;
    createdAt: string;
  }[];
  networkChecks: {
    id: string;
    userId: string;
    downKbps: number;
    upKbps: number;
    rttMs: number;
    verdict: string;
    createdAt: string;
  }[];
}

const iso = (d: Date | null) => (d ? d.toISOString() : null);

/** Never exposes the egress id, the object key or any signed URL: support sees state, not the file. */
function toView(r: AdminLiveRow): AdminSessionView {
  const s = r.session;
  return {
    bookingId: s.bookingId,
    bookingCode: r.bookingCode,
    bookingStatus: r.bookingStatus,
    scheduledFor: r.scheduledFor.toISOString(),
    durationMinutes: r.durationMinutes,
    room: s.room,
    state: s.state,
    openedAt: iso(s.openedAt),
    startedAt: iso(s.startedAt),
    endedAt: iso(s.endedAt),
    customerJoinedAt: iso(s.customerJoinedAt),
    panditJoinedAt: iso(s.panditJoinedAt),
    recording: {
      customerConsent: s.recordingConsentAt !== null,
      panditConsent: s.panditRecordingConsentAt !== null,
      state: s.recordingState,
      durationSeconds: s.recordingDurationSeconds,
      expiresAt: iso(s.recordingExpiresAt),
    },
    createdAt: s.createdAt.toISOString(),
  };
}

const isCursor = (v: Record<string, unknown>): v is { at: string; id: string } =>
  typeof v['at'] === 'string' && typeof v['id'] === 'string';

/** Read and moderation side of live sessions (`bookings.manage`). */
@Injectable()
export class LiveVideoAdminService {
  private readonly logger = new Logger('LiveVideoAdmin');

  constructor(
    @Inject(LIVE_VIDEO_REPOSITORY) private readonly repo: LiveVideoRepository,
    @Inject(BOOKINGS_REPOSITORY) private readonly bookings: BookingsRepository,
    @Inject(LIVEKIT_SERVER_API) private readonly api: LiveKitServerApi,
    @Inject(RECORDING_STORAGE) private readonly storage: RecordingStorage,
  ) {}

  async list(q: AdminListQuery): Promise<Page<AdminSessionView>> {
    const page = parsePageQuery<{ at: string; id: string }>(q, {
      validate: isCursor,
      maxLimit: 50,
    });
    const range = q.date ? istDayRange(q.date) : null;
    const rows = await this.repo.listForAdmin({
      ...(q.state ? { state: q.state } : {}),
      ...(range ? { from: range.from, to: range.to } : {}),
      ...(page.after ? { after: page.after } : {}),
      limit: page.fetchLimit,
    });
    const built = buildPage(rows, page.limit, (r) => ({
      at: r.session.createdAt.toISOString(),
      id: r.session.bookingId,
    }));
    return { items: built.items.map(toView), nextCursor: built.nextCursor };
  }

  private async row(session: LiveSessionRecord): Promise<AdminLiveRow> {
    const b = await this.bookings.findById(session.bookingId);
    if (!b) throw liveSessionNotFound();
    return {
      session,
      bookingCode: b.code,
      bookingStatus: b.status,
      scheduledFor: b.scheduledFor,
      durationMinutes: b.durationMinutes,
    };
  }

  async get(bookingId: string): Promise<AdminSessionDetail> {
    const session = await this.repo.findSession(bookingId);
    if (!session) throw liveSessionNotFound();
    const [row, events, checks] = await Promise.all([
      this.row(session),
      this.repo.listEvents(bookingId, EVENTS_SHOWN),
      this.repo.listNetworkChecks(bookingId, CHECKS_SHOWN),
    ]);
    return {
      ...toView(row),
      events: events.map((e) => ({
        id: e.id,
        kind: e.kind,
        actorId: e.actorId,
        data: e.data,
        createdAt: e.createdAt.toISOString(),
      })),
      networkChecks: checks.map((c) => ({
        id: c.id,
        userId: c.userId,
        downKbps: c.downKbps,
        upKbps: c.upKbps,
        rttMs: c.rttMs,
        verdict: c.verdict,
        createdAt: c.createdAt.toISOString(),
      })),
    };
  }

  /**
   * Deletes a recording now: stops the egress when one is still running (best effort), deletes the object from the private
   * bucket, and only then marks the row `deleted` with its audit row and event in ONE transaction. A storage failure leaves
   * everything as it was (503) so the admin can retry. Deleting an already deleted recording changes nothing.
   */
  async deleteRecording(
    actor: AuthUser,
    bookingId: string,
    reason: string,
    meta: AuditMeta,
  ): Promise<AdminSessionDetail> {
    const session = await this.repo.findSession(bookingId);
    if (!session) throw liveSessionNotFound();
    if (session.recordingState === 'none') throw recordingNotAvailable();
    if (session.recordingState !== 'deleted') {
      if (
        ['starting', 'recording', 'processing'].includes(session.recordingState) &&
        session.egressId
      ) {
        try {
          await this.api.stopEgress(session.egressId);
        } catch (err) {
          this.logger.warn(
            `could not stop egress of booking ${bookingId}: ${(err as Error).message}`,
          );
        }
      }
      if (session.recordingKey) {
        try {
          await this.storage.delete(session.recordingKey);
        } catch (err) {
          if (err instanceof RecordingStorageError) throw recordingStorageUnavailable();
          throw err;
        }
      }
      await this.repo.markRecordingDeleted(bookingId, {
        actorId: actor.id,
        kind: 'recording_deleted',
        reason,
        audit: (before, after) => ({
          action: 'live_session.recording.delete',
          targetType: 'live_session',
          targetId: bookingId,
          requestId: meta.requestId,
          ip: meta.ip,
          before: { recordingState: before.recordingState },
          after: { recordingState: after.recordingState, reason },
        }),
      });
    }
    return this.get(bookingId);
  }
}
