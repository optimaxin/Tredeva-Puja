import { randomUUID } from 'node:crypto';
import { PANDIT_ACTIVE_STATUSES } from '../../../db/schema/bookings.js';
import { redactPii } from '../../admin/pii-mask.js';
import { addIstDays, addMinutes, istInstant, istParts } from '../../bookings/ist.js';
import type { BookingRecord } from '../../bookings/repositories/records.js';
import type { InMemoryBookingsRepository } from '../../bookings/testing/in-memory.js';
import { JOB_ACTIVE_STATUSES, JOB_LOAD_STATUSES, LOAD_WINDOW_DAYS } from '../constants.js';
import { planOtpAttempt } from '../otp-attempt.js';
import type {
  AuditInput,
  CandidateQuery,
  CandidateRow,
  ClaimResult,
  DispatchOfferRecord,
  DispatchRepository,
  DispatchRunRecord,
  JobListQuery,
  JobListRow,
  NewOffer,
  NewRun,
  OtpAttemptResult,
  OtpRecord,
  PanditRef,
  QueueQuery,
  QueueRow,
} from '../repositories/dispatch.repository.js';

function haversineKm(a: [number, number], b: [number, number]): number {
  const rad = (d: number) => (d * Math.PI) / 180;
  const dLat = rad(b[0] - a[0]);
  const dLon = rad(b[1] - a[1]);
  const h =
    Math.sin(dLat / 2) ** 2 + Math.cos(rad(a[0])) * Math.cos(rad(b[0])) * Math.sin(dLon / 2) ** 2;
  return 6371 * 2 * Math.asin(Math.sqrt(h));
}

const busyEnd = (b: { scheduledFor: Date; durationMinutes: number; bufferMinutes: number }) =>
  addMinutes(b.scheduledFor, b.durationMinutes + b.bufferMinutes);

/**
 * In-memory DispatchRepository (tests only) with the same semantics as the Drizzle one. It reads bookings and pandits
 * from the in-memory BookingsRepository it is given, so both see the same world.
 */
export class InMemoryDispatchRepository implements DispatchRepository {
  runs: DispatchRunRecord[] = [];
  offers: DispatchOfferRecord[] = [];
  otps = new Map<string, OtpRecord>();
  /** Fail the next `createOffer` with a conflict (null), to test retried steps. */
  private readonly chains = new Map<string, Promise<void>>();

  constructor(private readonly world: InMemoryBookingsRepository) {}

  private async serial<T>(key: string, fn: () => Promise<T>): Promise<T> {
    const prev = this.chains.get(key) ?? Promise.resolve();
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    this.chains.set(
      key,
      prev.then(() => gate),
    );
    await prev;
    try {
      return await fn();
    } finally {
      release();
    }
  }

  private audit(a: AuditInput): void {
    this.world.audits.push({
      ...structuredClone(a.entry),
      before: redactPii(a.entry.before),
      after: redactPii(a.entry.after),
      actorId: a.actorId,
    });
  }

  // ------------------------------------------------------------------ pandits
  private ref(id: string): PanditRef | null {
    const p = this.world.pandits.get(id);
    return p ? { id: p.id, userId: p.userId, status: p.status, fullName: p.fullName } : null;
  }

  async findPanditByUserId(userId: string) {
    const p = [...this.world.pandits.values()].find((x) => x.userId === userId);
    return p ? this.ref(p.id) : null;
  }

  async findPanditById(id: string) {
    return this.ref(id);
  }

  // ------------------------------------------------------------------ candidates
  async findCandidates(q: CandidateQuery): Promise<CandidateRow[]> {
    const busyStart = q.scheduledFor;
    const busyUntil = addMinutes(q.scheduledFor, q.durationMinutes + q.bufferMinutes);
    const load = new Set<string>(JOB_LOAD_STATUSES);
    const since = new Date(q.now.getTime() - LOAD_WINDOW_DAYS * 86_400_000);
    const out: CandidateRow[] = [];
    for (const p of this.world.pandits.values()) {
      if (p.status !== 'approved' || !p.specializations.includes(q.pujaSlug)) continue;
      if (!p.languages.includes(q.language) || q.excludePanditIds.includes(p.id)) continue;
      if (q.requireOnline && !p.isOnline) continue;
      if (p.blocked.includes(q.istDate)) continue;
      let distanceKm: number | null = null;
      if (q.point) {
        if (p.latitude === null || p.longitude === null) continue;
        distanceKm = haversineKm([p.latitude, p.longitude], [q.point.latitude, q.point.longitude]);
        const radius =
          p.travelOutsideCity && p.travelRadiusKm !== null
            ? Math.max(p.travelRadiusKm, p.radiusKm)
            : p.radiusKm;
        if (distanceKm > radius) continue;
      }
      const mine = [...this.world.bookings.values()].filter((b) => b.panditId === p.id);
      const overlaps = mine.some(
        (b) =>
          b.id !== q.bookingId &&
          (PANDIT_ACTIVE_STATUSES as readonly string[]).includes(b.status) &&
          b.scheduledFor < busyUntil &&
          busyEnd(b) > busyStart,
      );
      if (overlaps) continue;
      out.push({
        panditId: p.id,
        userId: p.userId,
        distanceKm,
        jobsLast7d: mine.filter((b) => load.has(b.status) && b.scheduledFor >= since).length,
        rating: null,
        weekly: structuredClone(p.weekly),
      });
    }
    return out;
  }

  // ------------------------------------------------------------------ runs
  async createRun(run: NewRun, audit?: AuditInput) {
    return this.serial(`run:${run.bookingId}`, async () => {
      const active = this.runs.find((r) => r.bookingId === run.bookingId && r.status === 'active');
      if (active && run.status === 'active') return { run: structuredClone(active), created: false };
      const row: DispatchRunRecord = {
        id: randomUUID(),
        bookingId: run.bookingId,
        status: run.status,
        source: run.source,
        excludedPanditIds: [...run.excludedPanditIds],
        candidateSnapshot: structuredClone(run.candidateSnapshot),
        finishReason: run.finishReason,
        startedAt: run.now,
        finishedAt: run.status === 'active' ? null : run.now,
      };
      this.runs.push(row);
      if (audit) this.audit(audit);
      return { run: structuredClone(row), created: true };
    });
  }

  async findRun(id: string) {
    const r = this.runs.find((x) => x.id === id);
    return r ? structuredClone(r) : null;
  }

  async findActiveRun(bookingId: string) {
    const r = this.runs.find((x) => x.bookingId === bookingId && x.status === 'active');
    return r ? structuredClone(r) : null;
  }

  async listRuns(bookingId: string) {
    return this.runs
      .filter((r) => r.bookingId === bookingId)
      .map((r, i) => ({ r, i }))
      .sort((a, b) => b.r.startedAt.getTime() - a.r.startedAt.getTime() || b.i - a.i)
      .map((x) => structuredClone(x.r));
  }

  async finishRun(
    runId: string,
    from: readonly DispatchRunRecord['status'][],
    to: Exclude<DispatchRunRecord['status'], 'active'>,
    reason: string,
    now: Date,
  ) {
    return this.serial(`runrow:${runId}`, async () => {
      const r = this.runs.find((x) => x.id === runId);
      if (!r || !from.includes(r.status)) return null;
      Object.assign(r, { status: to, finishReason: reason, finishedAt: now });
      return structuredClone(r);
    });
  }

  // ------------------------------------------------------------------ offers
  async createOffer(offer: NewOffer) {
    return this.serial(`run:${offer.runId}`, async () => {
      const open = this.offers.some((o) => o.runId === offer.runId && o.status === 'offered');
      const dup = this.offers.some((o) => o.runId === offer.runId && o.panditId === offer.panditId);
      if (open || dup) return null;
      const row: DispatchOfferRecord = {
        id: randomUUID(),
        ...offer,
        status: 'offered',
        respondedAt: null,
        rejectReason: null,
        rejectNote: null,
      };
      this.offers.push(row);
      return structuredClone(row);
    });
  }

  async findOffer(id: string) {
    const o = this.offers.find((x) => x.id === id);
    return o ? structuredClone(o) : null;
  }

  async listOffers(runId: string) {
    return this.offers
      .filter((o) => o.runId === runId)
      .sort((a, b) => a.rank - b.rank)
      .map((o) => structuredClone(o));
  }

  async listOffersForBooking(bookingId: string) {
    return this.offers
      .filter((o) => o.bookingId === bookingId)
      .sort((a, b) => a.offeredAt.getTime() - b.offeredAt.getTime() || a.rank - b.rank)
      .map((o) => structuredClone(o));
  }

  async listLiveOffers(panditId: string, now: Date) {
    return this.offers
      .filter((o) => o.panditId === panditId && o.status === 'offered' && o.expiresAt > now)
      .sort((a, b) => a.expiresAt.getTime() - b.expiresAt.getTime())
      .map((o) => structuredClone(o));
  }

  async claimOffer(offerId: string, panditId: string, now: Date): Promise<ClaimResult> {
    return this.serial(`offer:${offerId}`, async () => {
      const o = this.offers.find((x) => x.id === offerId);
      if (!o || o.panditId !== panditId) return { kind: 'not_found' };
      if (o.status === 'accepted') return { kind: 'already', offer: structuredClone(o) };
      if (o.status === 'expired') return { kind: 'expired', offer: structuredClone(o) };
      if (o.status !== 'offered') return { kind: 'taken', offer: structuredClone(o) };
      if (o.expiresAt <= now) return { kind: 'expired', offer: structuredClone(o) };
      Object.assign(o, { status: 'accepted', respondedAt: now });
      return { kind: 'claimed', offer: structuredClone(o) };
    });
  }

  async resolveOffer(
    id: string,
    from: readonly DispatchOfferRecord['status'][],
    to: Exclude<DispatchOfferRecord['status'], 'offered'>,
    now: Date,
    extras: { rejectReason?: DispatchOfferRecord['rejectReason']; rejectNote?: string | null } = {},
  ) {
    return this.serial(`offer:${id}`, async () => {
      const o = this.offers.find((x) => x.id === id);
      if (!o || !from.includes(o.status)) return null;
      Object.assign(o, { status: to, respondedAt: now });
      if (extras.rejectReason) o.rejectReason = extras.rejectReason;
      if (extras.rejectNote !== undefined) o.rejectNote = extras.rejectNote;
      return structuredClone(o);
    });
  }

  async cancelOpenOffers(runId: string, now: Date) {
    const open = this.offers.filter((o) => o.runId === runId && o.status === 'offered');
    for (const o of open) Object.assign(o, { status: 'cancelled', respondedAt: now });
    return open.map((o) => structuredClone(o));
  }

  // ------------------------------------------------------------------ door OTP
  async findOtp(bookingId: string) {
    const o = this.otps.get(bookingId);
    return o ? structuredClone(o) : null;
  }

  async insertOtp(otp: { bookingId: string; otpEnc: string; otpHash: string }, now: Date) {
    const existing = this.otps.get(otp.bookingId);
    if (existing) return { otp: structuredClone(existing), created: false };
    const row: OtpRecord = {
      ...otp,
      attempts: 0,
      lockedUntil: null,
      verifiedAt: null,
      createdAt: now,
      regeneratedAt: null,
    };
    this.otps.set(otp.bookingId, row);
    return { otp: structuredClone(row), created: true };
  }

  async replaceOtp(
    bookingId: string,
    otp: { otpEnc: string; otpHash: string },
    now: Date,
    audit?: AuditInput,
  ) {
    const row = this.otps.get(bookingId);
    if (!row) return null;
    Object.assign(row, { ...otp, attempts: 0, lockedUntil: null, verifiedAt: null, regeneratedAt: now });
    if (audit) this.audit(audit);
    return structuredClone(row);
  }

  async deleteOtp(bookingId: string) {
    this.otps.delete(bookingId);
  }

  async attemptOtp(bookingId: string, expectedHash: string, now: Date): Promise<OtpAttemptResult> {
    return this.serial(`otp:${bookingId}`, async () => {
      const row = this.otps.get(bookingId);
      if (!row) return { kind: 'missing' };
      const plan = planOtpAttempt(row, expectedHash, now);
      Object.assign(row, plan.next);
      return plan.result;
    });
  }

  // ------------------------------------------------------------------ lists
  async listPanditJobs(q: JobListQuery): Promise<JobListRow[]> {
    const today = istParts(q.now).date;
    const todayStart = istInstant(today, 0);
    const tomorrowStart = istInstant(addIstDays(today, 1), 0);
    const load = JOB_LOAD_STATUSES as readonly string[];
    const active = JOB_ACTIVE_STATUSES as readonly string[];
    const inScope = (b: BookingRecord): boolean => {
      if (q.scope === 'today') {
        return b.scheduledFor >= todayStart && b.scheduledFor < tomorrowStart && load.includes(b.status);
      }
      if (q.scope === 'upcoming') return b.scheduledFor >= tomorrowStart && active.includes(b.status);
      return (
        b.scheduledFor < todayStart &&
        [...load, 'cancelled', 'refunded'].includes(b.status)
      );
    };
    const desc = q.scope === 'past';
    const key = (b: BookingRecord) => `${b.scheduledFor.toISOString()}|${b.id}`;
    const rows = [...this.world.bookings.values()]
      .filter((b) => b.panditId === q.panditId && inScope(b))
      .sort((a, b) => (desc ? key(b).localeCompare(key(a)) : key(a).localeCompare(key(b))));
    const after = q.after ? `${q.after.ts}|${q.after.id}` : null;
    return rows
      .filter((b) => after === null || (desc ? key(b) < after : key(b) > after))
      .slice(0, q.limit)
      .map((b) => ({ booking: structuredClone(b), cursorTs: b.scheduledFor.toISOString() }));
  }

  async listQueue(q: QueueQuery): Promise<QueueRow[]> {
    const until = new Date(q.now.getTime() + q.windowHours * 3_600_000);
    const after = q.after ? `${q.after.ts}|${q.after.id}` : null;
    const rows: QueueRow[] = [];
    for (const b of this.world.bookings.values()) {
      if (b.status !== 'confirmed' || b.panditId !== null) continue;
      const latestRun = (await this.listRuns(b.id))[0] ?? null;
      if (!(b.scheduledFor <= until || latestRun?.status === 'manual')) continue;
      rows.push({ booking: structuredClone(b), latestRun, cursorTs: b.scheduledFor.toISOString() });
    }
    const key = (r: QueueRow) => `${r.cursorTs}|${r.booking.id}`;
    return rows
      .sort((a, b) => key(a).localeCompare(key(b)))
      .filter((r) => after === null || key(r) > after)
      .slice(0, q.limit);
  }
}
