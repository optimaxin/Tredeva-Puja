import { randomUUID } from 'node:crypto';
import { redactPii } from '../../admin/pii-mask.js';
import type { AuditBuilder, CrudResult } from '../../bookings/repositories/bookings.repository.js';
import type { TxAudit } from '../../bookings/repositories/records.js';
import type {
  MysteryShopCompletion,
  MysteryShopQuery,
  MysteryShopRecord,
  NewMysteryShop,
  NewPenalty,
  PenaltyDecision,
  PenaltyQuery,
  PenaltyRecord,
  RejectingPanditHit,
  RepeatDropHit,
  TrustOpsRepository,
  TrustRulesRecord,
  TrustRulesValues,
} from '../trust-ops.repository.js';

const DAY_MS = 86_400_000;

/** Test seeds for the anomaly queries: only the columns the SQL reads. */
export interface SeedOffer {
  panditId: string;
  panditUserId: string;
  online: boolean;
  status: 'accepted' | 'rejected' | 'expired' | 'offered' | 'cancelled' | 'failed';
  offeredAt: Date;
}
export interface SeedBooking {
  customerId: string;
  panditId: string | null;
  panditUserId: string | null;
  status: string;
  createdAt: Date;
  completedAt: Date | null;
}

export const defaultRules = (): TrustRulesRecord => ({
  version: 1,
  isActive: true,
  isPlaceholder: true,
  rejectWindowDays: 7,
  rejectMinOffers: 10,
  rejectRatioBps: 7000,
  repeatMinCompleted: 3,
  repeatWindowDays: 90,
  repeatGapDays: 45,
  penaltyWindowDays: 180,
  penaltyStep1Paise: 200000,
  penaltyStep2Paise: 500000,
  createdBy: null,
  createdAt: new Date(0),
});

export class InMemoryTrustOpsRepository implements TrustOpsRepository {
  readonly rules: TrustRulesRecord[] = [defaultRules()];
  readonly shops: MysteryShopRecord[] = [];
  readonly penalties: PenaltyRecord[] = [];
  readonly audits: (TxAudit & { actorId: string })[] = [];
  readonly offers: SeedOffer[] = [];
  readonly bookings: SeedBooking[] = [];

  private record<T>(actorId: string, build: AuditBuilder<T>, before: T | null, after: T | null) {
    const a = build(before, after);
    this.audits.push({ ...a, before: redactPii(a.before), after: redactPii(a.after), actorId });
  }

  activeRules() {
    return Promise.resolve(this.rules.find((r) => r.isActive)!);
  }

  saveRules(values: TrustRulesValues, actorId: string, at: Date, audit: AuditBuilder<TrustRulesRecord>) {
    const before = this.rules.find((r) => r.isActive)!;
    const snapshot = { ...before };
    before.isActive = false;
    const after: TrustRulesRecord = {
      ...values,
      version: Math.max(...this.rules.map((r) => r.version)) + 1,
      isActive: true,
      isPlaceholder: false,
      createdBy: actorId,
      createdAt: at,
    };
    this.rules.push(after);
    this.record(actorId, audit, snapshot, after);
    return Promise.resolve(after);
  }

  findRejectingPandits(since: Date, rules: TrustRulesRecord): Promise<RejectingPanditHit[]> {
    const by = new Map<string, { userId: string; offers: number; bad: number }>();
    for (const o of this.offers) {
      if (!o.online || o.offeredAt < since || !['accepted', 'rejected', 'expired'].includes(o.status)) continue;
      const e = by.get(o.panditId) ?? { userId: o.panditUserId, offers: 0, bad: 0 };
      e.offers++;
      if (o.status !== 'accepted') e.bad++;
      by.set(o.panditId, e);
    }
    return Promise.resolve(
      [...by.entries()]
        .filter(([, e]) => e.offers >= rules.rejectMinOffers && e.bad * 10000 >= rules.rejectRatioBps * e.offers)
        .sort(([a], [b]) => (a < b ? -1 : 1))
        .map(([panditId, e]) => ({ panditId, userId: e.userId, offers: e.offers, rejectedOrExpired: e.bad })),
    );
  }

  findRepeatThenDrop(now: Date, rules: TrustRulesRecord): Promise<RepeatDropHit[]> {
    const quietSince = new Date(now.getTime() - rules.repeatGapDays * DAY_MS);
    const windowStart = new Date(quietSince.getTime() - rules.repeatWindowDays * DAY_MS);
    const pairs = new Map<string, { c: string; p: string; pu: string; n: number; last: Date }>();
    for (const b of this.bookings) {
      if (!b.completedAt || !b.panditId || b.completedAt < windowStart || b.completedAt >= quietSince) continue;
      const k = `${b.customerId}|${b.panditId}`;
      const e = pairs.get(k) ?? { c: b.customerId, p: b.panditId, pu: b.panditUserId!, n: 0, last: b.completedAt };
      e.n++;
      if (b.completedAt > e.last) e.last = b.completedAt;
      pairs.set(k, e);
    }
    const booked = (b: SeedBooking) => !['created', 'failed'].includes(b.status);
    const hits: RepeatDropHit[] = [];
    for (const e of pairs.values()) {
      if (e.n < rules.repeatMinCompleted) continue;
      const together = this.bookings.some(
        (b) => b.customerId === e.c && b.panditId === e.p && b.createdAt >= quietSince && booked(b),
      );
      if (together) continue;
      const customerActive = this.bookings.some(
        (b) => b.customerId === e.c && b.panditId && b.panditId !== e.p && b.createdAt >= quietSince && booked(b),
      );
      const panditActive = this.bookings.some(
        (b) => b.panditId === e.p && b.completedAt && b.completedAt >= quietSince && b.customerId !== e.c,
      );
      if (customerActive || panditActive) {
        hits.push({ customerId: e.c, panditId: e.p, panditUserId: e.pu, completed: e.n, lastCompletedAt: e.last });
      }
    }
    return Promise.resolve(hits);
  }

  createShop(shop: NewMysteryShop, audit: AuditBuilder<MysteryShopRecord>) {
    const row: MysteryShopRecord = {
      ...shop,
      id: randomUUID(),
      status: 'assigned',
      outcome: null,
      notes: null,
      completedAt: null,
      flagId: null,
    };
    this.shops.push(row);
    this.record(shop.createdBy, audit, null, row);
    return Promise.resolve(row);
  }

  findShop(id: string) {
    return Promise.resolve(this.shops.find((s) => s.id === id) ?? null);
  }

  listShops(q: MysteryShopQuery) {
    const rows = this.shops
      .filter((s) => !q.status || s.status === q.status)
      .filter((s) => !q.shopperUserId || s.shopperUserId === q.shopperUserId)
      .filter((s) => !q.panditId || s.panditId === q.panditId)
      .filter((s) => {
        if (!q.after) return true;
        const d = q.after.ts.toISOString().slice(0, 10);
        return s.dueDate > d || (s.dueDate === d && s.id > q.after.id);
      })
      .sort((a, b) => (a.dueDate === b.dueDate ? (a.id < b.id ? -1 : 1) : a.dueDate < b.dueDate ? -1 : 1));
    return Promise.resolve(rows.slice(0, q.limit));
  }

  private shopStep(
    id: string,
    patch: Partial<MysteryShopRecord>,
    actorId: string,
    audit: AuditBuilder<MysteryShopRecord>,
  ): Promise<CrudResult<MysteryShopRecord, 'not_found' | 'not_assigned'>> {
    const s = this.shops.find((x) => x.id === id);
    if (!s) return Promise.resolve({ ok: false, reason: 'not_found' });
    if (s.status !== 'assigned') return Promise.resolve({ ok: false, reason: 'not_assigned' });
    const before = { ...s };
    Object.assign(s, patch);
    this.record(actorId, audit, before, s);
    return Promise.resolve({ ok: true, value: s });
  }

  completeShop(id: string, c: MysteryShopCompletion, actorId: string, audit: AuditBuilder<MysteryShopRecord>) {
    return this.shopStep(
      id,
      { status: 'done', outcome: c.outcome, notes: c.notes, completedAt: c.at, flagId: c.flagId },
      actorId,
      audit,
    );
  }

  cancelShop(id: string, actorId: string, audit: AuditBuilder<MysteryShopRecord>) {
    return this.shopStep(id, { status: 'cancelled' }, actorId, audit);
  }

  createPenalty(p: NewPenalty, audit: AuditBuilder<PenaltyRecord>): Promise<CrudResult<PenaltyRecord, 'duplicate'>> {
    if (this.penalties.some((x) => x.flagId === p.flagId && x.status !== 'rejected')) {
      return Promise.resolve({ ok: false, reason: 'duplicate' });
    }
    const row: PenaltyRecord = {
      ...p,
      id: randomUUID(),
      status: 'proposed',
      step: null,
      kind: null,
      deductionPaise: null,
      rulesVersion: null,
      decidedBy: null,
      decidedAt: null,
      decisionNote: null,
      appliedAt: null,
    };
    this.penalties.push(row);
    this.record(p.proposedBy, audit, null, row);
    return Promise.resolve({ ok: true, value: row });
  }

  findPenalty(id: string) {
    return Promise.resolve(this.penalties.find((p) => p.id === id) ?? null);
  }

  listPenalties(q: PenaltyQuery) {
    const rows = this.penalties
      .filter((p) => !q.status || p.status === q.status)
      .filter((p) => !q.panditId || p.panditId === q.panditId)
      .filter(
        (p) =>
          !q.after ||
          p.createdAt < q.after.ts ||
          (p.createdAt.getTime() === q.after.ts.getTime() && p.id < q.after.id),
      )
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime() || (a.id < b.id ? 1 : -1));
    return Promise.resolve(rows.slice(0, q.limit));
  }

  countApprovedSince(panditId: string, since: Date) {
    return Promise.resolve(
      this.penalties.filter((p) => p.panditId === panditId && p.status === 'approved' && p.decidedAt! >= since).length,
    );
  }

  decidePenalty(
    id: string,
    d: PenaltyDecision,
    audit: AuditBuilder<PenaltyRecord>,
  ): Promise<CrudResult<PenaltyRecord, 'not_found' | 'not_proposed' | 'self_approval'>> {
    const p = this.penalties.find((x) => x.id === id);
    if (!p) return Promise.resolve({ ok: false, reason: 'not_found' });
    if (p.status !== 'proposed') return Promise.resolve({ ok: false, reason: 'not_proposed' });
    if (p.proposedBy === d.by) return Promise.resolve({ ok: false, reason: 'self_approval' });
    const before = { ...p };
    Object.assign(
      p,
      d.approve
        ? {
            status: 'approved',
            decidedBy: d.by,
            decidedAt: d.at,
            decisionNote: d.note,
            step: d.step,
            kind: d.kind,
            deductionPaise: d.deductionPaise,
            rulesVersion: d.rulesVersion,
          }
        : { status: 'rejected', decidedBy: d.by, decidedAt: d.at, decisionNote: d.note },
    );
    this.record(d.by, audit, before, p);
    return Promise.resolve({ ok: true, value: p });
  }

  markApplied(id: string, at: Date) {
    const p = this.penalties.find((x) => x.id === id);
    if (p && p.status === 'approved' && !p.appliedAt) p.appliedAt = at;
    return Promise.resolve();
  }

  listUnapplied(limit: number) {
    return Promise.resolve(
      this.penalties
        .filter((p) => p.status === 'approved' && !p.appliedAt)
        .sort((a, b) => a.decidedAt!.getTime() - b.decidedAt!.getTime())
        .slice(0, limit),
    );
  }

  listApprovedForPandit(panditId: string, limit: number, after?: { ts: Date; id: string }) {
    return Promise.resolve(
      this.penalties
        .filter((p) => p.panditId === panditId && p.status === 'approved')
        .filter(
          (p) =>
            !after ||
            p.decidedAt! < after.ts ||
            (p.decidedAt!.getTime() === after.ts.getTime() && p.id < after.id),
        )
        .sort((a, b) => b.decidedAt!.getTime() - a.decidedAt!.getTime() || (a.id < b.id ? 1 : -1))
        .slice(0, limit),
    );
  }
}
