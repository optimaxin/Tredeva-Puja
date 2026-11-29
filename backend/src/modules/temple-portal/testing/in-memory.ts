/* eslint-disable @typescript-eslint/require-await -- in-memory fake: async only to satisfy the repository interface */
import { randomUUID } from 'node:crypto';
import type { Role } from '../../../db/schema/enums.js';
import type { PortalMemberStatus, PortalRole } from '../../../db/schema/temple-portal.js';
import { redactPii } from '../../admin/pii-mask.js';
import type { InMemoryChadawaRepository } from '../../chadawa/testing/in-memory.js';
import type { InMemoryTemplePujasRepository } from '../../temple-pujas/testing/in-memory.js';
import type { InMemoryTemplesRepository } from '../../temples/testing/in-memory.js';
import type { InMemoryIdentityStore } from '../../users/testing/in-memory.js';
import { bucketStart, istDay, type Bucket } from '../range.js';
import type {
  ApproveInput,
  AuditBuilder,
  BookingFilter,
  CancelSlotInput,
  CancelSlotResult,
  ChadawaFilter,
  ChadawaStatsRow,
  CreateAccountInput,
  CreateAccountResult,
  CreateRequestResult,
  DecideInput,
  DecideResult,
  InstantRange,
  Keyset,
  MarkPasswordIssuedInput,
  MemberAdminRow,
  MemberRecord,
  NewRequest,
  OfferingBreakdownRow,
  OutboxDraft,
  PendingRef,
  PortalBookingRecord,
  PortalChadawaRecord,
  PortalSlotRecord,
  PujaBreakdownRow,
  PujaStatsRow,
  PujaWithCounts,
  RequestListQuery,
  RequestRecord,
  RequestRow,
  RosterRecord,
  ScopeRecord,
  SeriesMetric,
  SeriesRow,
  SlotQuery,
  TemplePortalRepository,
  TxAudit,
  UpcomingStatsRow,
} from '../repositories/temple-portal.repository.js';

export interface OutboxSink {
  enqueueOutbox(drafts: OutboxDraft[]): Promise<void>;
}

const inRange = (d: Date | null | undefined, r: InstantRange): d is Date =>
  d !== null && d !== undefined && d >= r.start && d < r.end;
const clone = <T>(v: T): T => structuredClone(v);

/** `(at, id)` strictly before the keyset (newest first). */
const olderThan = (at: Date, id: string, after?: Keyset): boolean =>
  !after || at.toISOString() < after.at || (at.toISOString() === after.at && id < after.id);

/**
 * In-memory temple portal for unit and e2e tests. It reads the SAME in-memory stores the chadawa / temple puja / temples /
 * identity fakes write (so a booking made through the real services shows up here), and re-implements the SQL of the Drizzle
 * repository over them (IST day buckets, the same status filters). The Drizzle queries are proven against Postgres separately
 * (test/temple-portal-db.e2e-spec.ts, opt-in) with the same numbers as the unit tests here.
 */
export class InMemoryTemplePortalRepository implements TemplePortalRepository {
  readonly members = new Map<string, MemberRecord>();
  readonly requests = new Map<string, RequestRecord>();
  readonly audits: ({ actorId: string | null } & TxAudit)[] = [];
  now: () => Date = () => new Date();
  /** Test hook: the next `createAccount` transaction writes everything, then fails with this (and rolls back). */
  createAccountFault: Error | null = null;
  private readonly locks = new Map<string, Promise<unknown>>();

  constructor(
    private readonly identity: InMemoryIdentityStore,
    private readonly temples: InMemoryTemplesRepository,
    private readonly chadawa: InMemoryChadawaRepository,
    private readonly pujas: InMemoryTemplePujasRepository,
    private readonly outbox: OutboxSink,
  ) {}

  private audit(actorId: string | null, a: TxAudit) {
    // Like the real repository: redacted before it is stored.
    this.audits.push({
      actorId,
      ...a,
      before: redactPii(clone(a.before)),
      after: redactPii(clone(a.after)),
    });
  }

  private async locked<T>(key: string, fn: () => Promise<T>): Promise<T> {
    const prev = this.locks.get(key) ?? Promise.resolve();
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    this.locks.set(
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

  async writeAudit(actorId: string | null, audit: TxAudit) {
    this.audit(actorId, audit);
  }
  async enqueueOutbox(drafts: OutboxDraft[]) {
    await this.outbox.enqueueOutbox(drafts);
  }

  // ------------------------------------------------------------------ membership
  async findScope(userId: string): Promise<ScopeRecord | null> {
    const m = this.members.get(userId);
    const t = m && this.temples.temples.get(m.templeId);
    return m && t ? { ...clone(m), templeStatus: t.status } : null;
  }

  async touchLastSeen(userId: string, now: Date, olderThanDate: Date) {
    const m = this.members.get(userId);
    if (m && (!m.lastSeenAt || m.lastSeenAt < olderThanDate)) {
      m.lastSeenAt = now;
      m.updatedAt = now;
    }
  }

  private adminRow(m: MemberRecord): MemberAdminRow {
    const u = this.identity.users.find((x) => x.id === m.userId);
    return {
      ...clone(m),
      loginEmailEnc: u?.emailEnc ?? null,
      mustChangePassword: u?.mustChangePassword ?? false,
    };
  }

  async listMembers(templeId: string) {
    return [...this.members.values()]
      .filter((m) => m.templeId === templeId)
      .sort(
        (a, b) => a.createdAt.getTime() - b.createdAt.getTime() || a.userId.localeCompare(b.userId),
      )
      .map((m) => this.adminRow(m));
  }

  async findMember(templeId: string, userId: string) {
    const m = this.members.get(userId);
    return m && m.templeId === templeId ? this.adminRow(m) : null;
  }

  async createAccount(input: CreateAccountInput): Promise<CreateAccountResult> {
    if (!this.temples.temples.has(input.templeId)) return { ok: false, reason: 'temple_not_found' };
    if (
      this.identity.users.some(
        (u) => u.emailHash === input.loginEmailHash || u.firebaseUid === input.firebaseUid,
      )
    ) {
      return { ok: false, reason: 'email_in_use' };
    }
    const usersBefore = this.identity.users.length;
    const rolesBefore = this.identity.roles.length;
    const userId = randomUUID();
    const at = this.identity.now();
    this.identity.users.push({
      id: userId,
      firebaseUid: input.firebaseUid,
      displayName: input.displayName,
      emailEnc: input.loginEmailEnc,
      emailHash: input.loginEmailHash,
      phoneEnc: null,
      phoneHash: null,
      photoUrl: null,
      locale: 'en',
      phoneVerifiedAt: null,
      mustChangePassword: true,
      passwordBaselineAt: input.passwordBaselineAt,
      createdAt: at,
    });
    const roles: Role[] = ['customer', 'temple_admin'];
    for (const role of roles) {
      this.identity.roles.push({ userId, role, grantedBy: input.actorUserId });
    }
    const now = this.now();
    this.members.set(userId, {
      userId,
      templeId: input.templeId,
      portalRole: input.portalRole,
      status: 'active',
      displayName: input.displayName,
      createdBy: input.actorUserId,
      createdAt: now,
      updatedAt: now,
      disabledAt: null,
      lastSeenAt: null,
    });
    this.audit(input.actorUserId, { ...input.audit, targetId: userId });
    if (this.createAccountFault) {
      const fault = this.createAccountFault;
      this.createAccountFault = null;
      // Roll everything back, like a failed transaction.
      this.identity.users.length = usersBefore;
      this.identity.roles.length = rolesBefore;
      this.members.delete(userId);
      this.audits.pop();
      throw fault;
    }
    return { ok: true, userId, roles };
  }

  async markPasswordIssued(input: MarkPasswordIssuedInput) {
    const u = this.identity.users.find((x) => x.id === input.userId);
    if (!u) return false;
    u.mustChangePassword = true;
    u.passwordBaselineAt = input.baselineAt;
    this.audit(input.actorUserId, input.audit);
    return true;
  }

  async updateMember(
    templeId: string,
    userId: string,
    patch: { portalRole?: PortalRole; displayName?: string },
    actorId: string,
    audit: AuditBuilder<MemberRecord>,
  ) {
    const m = this.members.get(userId);
    if (!m || m.templeId !== templeId) return null;
    const before = clone(m);
    if (patch.portalRole !== undefined) m.portalRole = patch.portalRole;
    if (patch.displayName !== undefined) {
      m.displayName = patch.displayName;
      const u = this.identity.users.find((x) => x.id === userId);
      if (u) u.displayName = patch.displayName;
    }
    m.updatedAt = this.now();
    this.audit(actorId, audit(before, clone(m)));
    return clone(m);
  }

  async setMemberStatus(
    templeId: string,
    userId: string,
    status: PortalMemberStatus,
    actorId: string,
    now: Date,
    audit: AuditBuilder<MemberRecord>,
  ) {
    const m = this.members.get(userId);
    if (!m || m.templeId !== templeId) return null;
    const before = clone(m);
    m.status = status;
    m.disabledAt = status === 'disabled' ? now : null;
    m.updatedAt = now;
    this.audit(actorId, audit(before, clone(m)));
    return clone(m);
  }

  // ------------------------------------------------------------------ stats
  private chadawaOf(templeId: string) {
    return [...this.chadawa.transactions.values()].filter((t) => t.templeId === templeId);
  }
  private bookingsOf(templeId: string) {
    return [...this.pujas.bookings.values()].filter((b) => b.templeId === templeId);
  }
  private slotsOf(templeId: string) {
    const pujaIds = new Set(
      [...this.pujas.pujas.values()].filter((p) => p.templeId === templeId).map((p) => p.id),
    );
    return [...this.pujas.slots.values()].filter((s) => pujaIds.has(s.templePujaId));
  }
  private confirmedOn(slotId: string): number {
    return [...this.pujas.bookings.values()].filter(
      (b) => b.slotId === slotId && b.status === 'confirmed',
    ).length;
  }

  async chadawaStats(templeId: string, r: InstantRange): Promise<ChadawaStatsRow> {
    const rows = this.chadawaOf(templeId).filter(
      (t) => (t.status === 'paid' || t.status === 'refunded') && inRange(t.capturedAt, r),
    );
    const paid = rows.filter((t) => t.status === 'paid');
    const refunded = rows.filter((t) => t.status === 'refunded');
    const sum = (list: typeof rows, f: (t: (typeof rows)[number]) => number) =>
      list.reduce((n, t) => n + f(t), 0);
    return {
      receivedCount: paid.length,
      offeringPaise: sum(paid, (t) => t.offeringPaise),
      transferredPaise: sum(
        paid.filter((t) => t.transferStatus === 'processed'),
        (t) => t.transferPaise,
      ),
      pendingTransferPaise: sum(
        paid.filter((t) => t.transferStatus === 'pending'),
        (t) => t.transferPaise,
      ),
      failedTransferCount: paid.filter((t) => t.transferStatus === 'failed').length,
      reversedPaise: sum(rows, (t) => t.transferReversedPaise),
      refundedCount: refunded.length,
      refundedPaise: sum(refunded, (t) => t.offeringPaise),
      uniqueDevotees: new Set(paid.map((t) => t.userId)).size,
    };
  }

  private seatsIn(templeId: string, r: InstantRange) {
    const slots = this.slotsOf(templeId).filter(
      (s) => s.status !== 'cancelled' && inRange(s.startsAt, r),
    );
    return {
      offered: slots.reduce((n, s) => n + s.capacity, 0),
      sold: slots.reduce((n, s) => n + this.confirmedOn(s.id), 0),
    };
  }

  async pujaStats(templeId: string, r: InstantRange): Promise<PujaStatsRow> {
    const rows = this.bookingsOf(templeId).filter((b) => inRange(b.capturedAt, r));
    const confirmed = rows.filter((b) => b.status === 'confirmed');
    const seats = this.seatsIn(templeId, r);
    return {
      bookingsConfirmed: confirmed.length,
      grossPaise: confirmed.reduce((n, b) => n + b.pricePaise, 0),
      commissionPaise: confirmed.reduce((n, b) => n + b.commissionPaise, 0),
      netPaise: confirmed.reduce((n, b) => n + b.transferPaise, 0),
      seatsSold: seats.sold,
      seatsOffered: seats.offered,
      cancelledCount: rows.filter((b) => b.status === 'cancelled' || b.status === 'refunded')
        .length,
      refundedPaise: rows
        .filter((b) => b.status === 'refunded')
        .reduce((n, b) => n + b.pricePaise, 0),
    };
  }

  async upcomingStats(templeId: string, now: Date): Promise<UpcomingStatsRow> {
    const slots = this.slotsOf(templeId).filter(
      (s) => s.status !== 'cancelled' && s.startsAt > now,
    );
    return {
      slots: slots.length,
      seatsBooked: slots.reduce((n, s) => n + this.confirmedOn(s.id), 0),
    };
  }

  async timeseries(
    templeId: string,
    metric: SeriesMetric,
    bucket: Bucket,
    r: InstantRange,
  ): Promise<SeriesRow[]> {
    const points: { at: Date; value: number }[] =
      metric === 'chadawa_offering' || metric === 'chadawa_count'
        ? this.chadawaOf(templeId)
            .filter((t) => t.status === 'paid' && inRange(t.capturedAt, r))
            .map((t) => ({
              at: t.capturedAt!,
              value: metric === 'chadawa_count' ? 1 : t.offeringPaise,
            }))
        : this.bookingsOf(templeId)
            .filter((b) => b.status === 'confirmed' && inRange(b.capturedAt, r))
            .map((b) => ({
              at: b.capturedAt!,
              value: metric === 'puja_bookings' ? 1 : b.pricePaise,
            }));
    const byBucket = new Map<string, number>();
    for (const p of points) {
      const key = bucketStart(istDay(p.at), bucket);
      byBucket.set(key, (byBucket.get(key) ?? 0) + p.value);
    }
    return [...byBucket.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([b, value]) => ({ bucket: b, value }));
  }

  async offeringBreakdown(templeId: string, r: InstantRange): Promise<OfferingBreakdownRow[]> {
    const paid = this.chadawaOf(templeId).filter(
      (t) => t.status === 'paid' && inRange(t.capturedAt, r),
    );
    return [...this.chadawa.offerings.values()]
      .filter((o) => o.templeId === templeId)
      .sort((a, b) => a.sort - b.sort || a.name.localeCompare(b.name) || a.id.localeCompare(b.id))
      .map((o) => {
        const mine = paid.filter((t) => t.offeringId === o.id);
        return {
          offeringId: o.id,
          name: o.name,
          nameHi: o.nameHi,
          isActive: o.isActive,
          count: mine.length,
          offeringPaise: mine.reduce((n, t) => n + t.offeringPaise, 0),
        };
      });
  }

  async pujaBreakdown(templeId: string, r: InstantRange): Promise<PujaBreakdownRow[]> {
    const bookings = this.bookingsOf(templeId).filter(
      (b) => b.status === 'confirmed' && inRange(b.capturedAt, r),
    );
    return [...this.pujas.pujas.values()]
      .filter((p) => p.templeId === templeId)
      .sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id))
      .map((p) => {
        const mine = bookings.filter((b) => b.templePujaId === p.id);
        const slots = [...this.pujas.slots.values()].filter(
          (s) => s.templePujaId === p.id && s.status !== 'cancelled' && inRange(s.startsAt, r),
        );
        return {
          templePujaId: p.id,
          name: p.name,
          nameHi: p.nameHi,
          isActive: p.isActive,
          bookings: mine.length,
          grossPaise: mine.reduce((n, b) => n + b.pricePaise, 0),
          seatsSold: slots.reduce((n, s) => n + this.confirmedOn(s.id), 0),
          seatsOffered: slots.reduce((n, s) => n + s.capacity, 0),
        };
      });
  }

  // ------------------------------------------------------------------ lists
  private matchesQ(q: string | undefined, reference: string, name: string | null): boolean {
    if (!q) return true;
    const needle = q.toLowerCase();
    return (
      reference.toLowerCase().startsWith(needle) || (name ?? '').toLowerCase().includes(needle)
    );
  }

  private chadawaRows(templeId: string, f: ChadawaFilter): PortalChadawaRecord[] {
    return this.chadawaOf(templeId)
      .filter((t) =>
        f.status ? t.status === f.status : t.status === 'paid' || t.status === 'refunded',
      )
      .filter((t) => !f.transferStatus || t.transferStatus === f.transferStatus)
      .filter((t) => !f.offeringId || t.offeringId === f.offeringId)
      .filter((t) => !f.range || inRange(t.capturedAt, f.range))
      .filter((t) => this.matchesQ(f.q, t.reference, t.devoteeName))
      .map((t): PortalChadawaRecord => ({
        id: t.id,
        reference: t.reference,
        createdAt: t.createdAt,
        capturedAt: t.capturedAt!,
        offeringName: t.offeringName,
        offeringNameHi: t.offeringNameHi,
        offeringPaise: t.offeringPaise,
        devoteeName: t.devoteeName,
        sankalpNames: t.sankalpNames,
        status: t.status,
        transferStatus: t.transferStatus,
        transferReversedPaise: t.transferReversedPaise,
        receiptNumber: this.chadawa.receipts.get(t.id)?.number ?? null,
      }))
      .sort((a, b) => b.capturedAt.getTime() - a.capturedAt.getTime() || b.id.localeCompare(a.id));
  }

  async listChadawa(
    templeId: string,
    filter: ChadawaFilter,
    after: Keyset | undefined,
    limit: number,
  ) {
    return clone(
      this.chadawaRows(templeId, filter)
        .filter((r) => olderThan(r.capturedAt, r.id, after))
        .slice(0, limit),
    );
  }
  async countChadawa(templeId: string, filter: ChadawaFilter) {
    return this.chadawaRows(templeId, filter).length;
  }
  async findChadawa(templeId: string, id: string) {
    const r = this.chadawaRows(templeId, {}).find((x) => x.id === id);
    return r ? clone(r) : null;
  }
  async findChadawaReceiptKey(templeId: string, id: string) {
    const t = this.chadawa.transactions.get(id);
    if (!t || t.templeId !== templeId || (t.status !== 'paid' && t.status !== 'refunded'))
      return null;
    const r = this.chadawa.receipts.get(id);
    return r ? { storageKey: r.storageKey, number: r.number } : null;
  }

  private bookingRows(templeId: string, f: BookingFilter): PortalBookingRecord[] {
    return this.bookingsOf(templeId)
      .filter((b) => b.capturedAt !== null)
      .filter((b) => !f.status || b.status === f.status)
      .filter((b) => !f.pujaId || b.templePujaId === f.pujaId)
      .filter((b) => !f.slotId || b.slotId === f.slotId)
      .filter((b) => !f.range || inRange(b.capturedAt, f.range))
      .filter((b) => this.matchesQ(f.q, b.reference, b.devoteeName))
      .map((b): PortalBookingRecord => ({
        id: b.id,
        reference: b.reference,
        createdAt: b.createdAt,
        capturedAt: b.capturedAt!,
        templePujaId: b.templePujaId,
        pujaName: b.pujaName,
        pujaNameHi: b.pujaNameHi,
        slotId: b.slotId,
        slotStartsAt: this.pujas.slots.get(b.slotId)!.startsAt,
        viewingMode: b.viewingMode,
        devoteeName: b.devoteeName,
        sankalpNames: b.sankalpNames,
        pricePaise: b.pricePaise,
        commissionPaise: b.commissionPaise,
        netPaise: b.transferPaise,
        status: b.status,
        transferStatus: b.transferStatus,
      }))
      .sort((a, b) => b.capturedAt.getTime() - a.capturedAt.getTime() || b.id.localeCompare(a.id));
  }

  async listBookings(
    templeId: string,
    filter: BookingFilter,
    after: Keyset | undefined,
    limit: number,
  ) {
    return clone(
      this.bookingRows(templeId, filter)
        .filter((r) => olderThan(r.capturedAt, r.id, after))
        .slice(0, limit),
    );
  }
  async countBookings(templeId: string, filter: BookingFilter) {
    return this.bookingRows(templeId, filter).length;
  }

  private slotRecord(s: { id: string }): PortalSlotRecord {
    const slot = this.pujas.slots.get(s.id)!;
    const puja = this.pujas.pujas.get(slot.templePujaId)!;
    return clone({
      id: slot.id,
      templePujaId: slot.templePujaId,
      pujaName: puja.name,
      pujaNameHi: puja.nameHi,
      pujaCapacity: puja.capacity,
      startsAt: slot.startsAt,
      endsAt: slot.endsAt,
      capacity: slot.capacity,
      booked: slot.booked,
      status: slot.status,
      streamUrl: slot.streamUrl,
      recordingUrl: slot.recordingUrl,
    });
  }

  async listSlots(templeId: string, q: SlotQuery) {
    return this.slotsOf(templeId)
      .filter((s) => inRange(s.startsAt, q.range))
      .filter((s) => !q.pujaId || s.templePujaId === q.pujaId)
      .filter((s) => !q.status || s.status === q.status)
      .sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime() || a.id.localeCompare(b.id))
      .slice(0, q.limit)
      .map((s) => this.slotRecord(s));
  }

  async findSlot(templeId: string, slotId: string) {
    const s = this.slotsOf(templeId).find((x) => x.id === slotId);
    return s ? this.slotRecord(s) : null;
  }

  private rosterRows(templeId: string, slotId: string) {
    return this.bookingsOf(templeId)
      .filter((b) => b.slotId === slotId && b.status === 'confirmed')
      .sort(
        (a, b) =>
          (a.capturedAt?.getTime() ?? 0) - (b.capturedAt?.getTime() ?? 0) ||
          a.id.localeCompare(b.id),
      );
  }
  async listRoster(templeId: string, slotId: string, limit: number): Promise<RosterRecord[]> {
    return this.rosterRows(templeId, slotId)
      .slice(0, limit)
      .map((b) => ({
        reference: b.reference,
        devoteeName: b.devoteeName,
        sankalpNames: b.sankalpNames,
        viewingMode: b.viewingMode,
        status: b.status,
      }));
  }
  async countRoster(templeId: string, slotId: string) {
    return this.rosterRows(templeId, slotId).length;
  }

  async listPujasWithCounts(templeId: string, now: Date): Promise<PujaWithCounts[]> {
    return [...this.pujas.pujas.values()]
      .filter((p) => p.templeId === templeId)
      .sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id))
      .map((p) => ({
        ...clone(p),
        upcomingSlots: [...this.pujas.slots.values()].filter(
          (s) => s.templePujaId === p.id && s.startsAt > now && s.status !== 'cancelled',
        ).length,
      }));
  }

  async listPendingRefs(templeId: string): Promise<PendingRef[]> {
    return [...this.requests.values()]
      .filter((r) => r.templeId === templeId && r.status === 'pending')
      .slice(0, 200)
      .map((r) => ({ id: r.id, kind: r.kind, targetId: r.targetId }));
  }

  // ------------------------------------------------------------------ requests
  private row(r: RequestRecord): RequestRow {
    const temple = this.temples.temples.get(r.templeId);
    return {
      ...clone(r),
      templeName: temple?.name ?? '',
      requestedByName: this.members.get(r.requestedBy)?.displayName ?? null,
      decidedByName: r.decidedBy
        ? (this.identity.users.find((u) => u.id === r.decidedBy)?.displayName ?? null)
        : null,
    };
  }

  async createRequest(
    input: NewRequest,
    maxPending: number,
    audit: AuditBuilder<RequestRecord>,
    outboxFor: (r: RequestRecord) => OutboxDraft[],
  ): Promise<CreateRequestResult> {
    const pending = [...this.requests.values()].filter(
      (r) => r.templeId === input.templeId && r.status === 'pending',
    );
    if (pending.length >= maxPending) return { ok: false, reason: 'limit' };
    if (pending.some((r) => r.kind === input.kind && r.targetId === input.targetId)) {
      return { ok: false, reason: 'duplicate' };
    }
    const rec: RequestRecord = {
      id: randomUUID(),
      ...clone(input),
      status: 'pending',
      decidedBy: null,
      decidedAt: null,
      decisionNote: null,
      appliedAt: null,
      createdAt: this.now(),
    };
    this.requests.set(rec.id, rec);
    this.audit(input.requestedBy, audit(null, clone(rec)));
    await this.outbox.enqueueOutbox(outboxFor(clone(rec)));
    return { ok: true, request: clone(rec) };
  }

  async findRequest(templeId: string | null, id: string) {
    const r = this.requests.get(id);
    return r && (templeId === null || r.templeId === templeId) ? this.row(r) : null;
  }

  async listRequests(q: RequestListQuery): Promise<RequestRow[]> {
    const cmp = (a: RequestRecord, b: RequestRecord) =>
      a.createdAt.getTime() - b.createdAt.getTime() || a.id.localeCompare(b.id);
    return [...this.requests.values()]
      .filter((r) => !q.templeId || r.templeId === q.templeId)
      .filter((r) => !q.status || r.status === q.status)
      .sort((a, b) => (q.oldestFirst ? cmp(a, b) : cmp(b, a)))
      .filter((r) => {
        if (!q.after) return true;
        const at = r.createdAt.toISOString();
        return q.oldestFirst
          ? at > q.after.at || (at === q.after.at && r.id > q.after.id)
          : at < q.after.at || (at === q.after.at && r.id < q.after.id);
      })
      .slice(0, q.limit)
      .map((r) => this.row(r));
  }

  async withdrawRequest(
    templeId: string,
    id: string,
    input: { byUserId: string; now: Date; audit: AuditBuilder<RequestRecord> },
  ): Promise<DecideResult> {
    return this.locked(id, async () => {
      const r = this.requests.get(id);
      if (!r || r.templeId !== templeId) return { ok: false, reason: 'not_found' };
      if (r.status !== 'pending') return { ok: false, reason: 'not_pending', status: r.status };
      const before = clone(r);
      r.status = 'withdrawn';
      r.decidedBy = input.byUserId;
      r.decidedAt = input.now;
      this.audit(input.byUserId, input.audit(before, clone(r)));
      return { ok: true, request: this.row(r) };
    });
  }

  async rejectRequest(id: string, input: DecideInput): Promise<DecideResult> {
    return this.locked(id, async () => {
      const r = this.requests.get(id);
      if (!r) return { ok: false, reason: 'not_found' };
      if (r.status !== 'pending') return { ok: false, reason: 'not_pending', status: r.status };
      const before = clone(r);
      r.status = 'rejected';
      r.decidedBy = input.decidedBy;
      r.decidedAt = input.now;
      r.decisionNote = input.note;
      this.audit(input.decidedBy, input.audit(before, clone(r)));
      await this.outbox.enqueueOutbox(input.outbox(clone(r)));
      return { ok: true, request: this.row(r) };
    });
  }

  async approveRequest(id: string, input: ApproveInput): Promise<DecideResult> {
    return this.locked(id, async () => {
      const r = this.requests.get(id);
      if (!r) return { ok: false, reason: 'not_found' };
      if (r.status !== 'pending') return { ok: false, reason: 'not_pending', status: r.status };
      const before = clone(r);
      await input.apply(clone(r)); // a throw leaves the request untouched (still pending)
      r.status = 'approved';
      r.decidedBy = input.decidedBy;
      r.decidedAt = input.now;
      r.decisionNote = input.note;
      r.appliedAt = input.now;
      this.audit(input.decidedBy, input.audit(before, clone(r)));
      await this.outbox.enqueueOutbox(input.outbox(clone(r)));
      return { ok: true, request: this.row(r) };
    });
  }

  async cancelSlot(slotId: string, input: CancelSlotInput): Promise<CancelSlotResult> {
    const slot = this.slotsOf(input.templeId).find((s) => s.id === slotId);
    if (!slot) return { ok: false, reason: 'not_found' };
    if (slot.status === 'cancelled') return { ok: false, reason: 'already_cancelled' };
    if (slot.startsAt <= input.now) return { ok: false, reason: 'past' };
    const before = clone(slot);
    slot.status = 'cancelled';
    slot.updatedAt = input.now;
    this.audit(input.actorId, input.audit(before, clone(slot)));
    await this.outbox.enqueueOutbox(input.outbox);
    return { ok: true, slot: clone(slot), confirmedBookings: this.confirmedOn(slotId) };
  }

  async listConfirmedBookingIds(slotId: string, limit: number) {
    return [...this.pujas.bookings.values()]
      .filter((b) => b.slotId === slotId && b.status === 'confirmed')
      .sort(
        (a, b) =>
          (a.capturedAt?.getTime() ?? 0) - (b.capturedAt?.getTime() ?? 0) ||
          a.id.localeCompare(b.id),
      )
      .slice(0, limit)
      .map((b) => b.id);
  }

  // ------------------------------------------------------------------ test helpers
  /** A membership without going through the credential flow (the user must exist in the identity store). */
  seedMember(m: Partial<MemberRecord> & Pick<MemberRecord, 'userId' | 'templeId'>): MemberRecord {
    const now = this.now();
    const rec: MemberRecord = {
      portalRole: 'manager',
      status: 'active',
      displayName: 'Temple user',
      createdBy: null,
      createdAt: now,
      updatedAt: now,
      disabledAt: null,
      lastSeenAt: null,
      ...m,
    };
    this.members.set(rec.userId, rec);
    return rec;
  }
}
