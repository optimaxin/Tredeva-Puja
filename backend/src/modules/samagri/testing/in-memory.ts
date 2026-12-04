/* eslint-disable @typescript-eslint/require-await -- in-memory fake: async only to satisfy the repository interface.
   Every method runs to completion without awaiting, so each one is atomic like the SQL it mirrors. */
import { randomUUID } from 'node:crypto';
import type { StockMovementReason } from '../../../db/schema/samagri.js';
import {
  BookingHasKitError,
  InsufficientStockError,
  KitSkuTakenError,
  UnitCodeTakenError,
  type ClaimResult,
  type KitPatch,
  type KitRecord,
  type NewKit,
  type NewPickupPoint,
  type PickupPointPatch,
  type PickupPointRecord,
  type SamagriRepository,
  type StockRecord,
  type TxAudit,
  type UnitQuery,
  type UnitRecord,
} from '../repositories/samagri.repository.js';

export interface MovementRecord {
  kitId: string;
  pickupPointId: string;
  delta: number;
  reason: StockMovementReason;
  unitId: string | null;
  actorId: string | null;
  note: string | null;
  at: Date;
}

export class InMemorySamagriRepository implements SamagriRepository {
  readonly kits = new Map<string, KitRecord>();
  readonly points = new Map<string, PickupPointRecord>();
  readonly stock = new Map<string, StockRecord>();
  readonly movements: MovementRecord[] = [];
  readonly units = new Map<string, UnitRecord>();
  /** puja_types.samagri_kit_id */
  readonly pujaKit = new Map<string, string | null>();
  readonly audits: ({ actorId: string } & TxAudit)[] = [];
  now: () => Date = () => new Date();

  /** Test seam: a puja type that exists (the real FK target). */
  seedPuja(pujaTypeId: string): void {
    if (!this.pujaKit.has(pujaTypeId)) this.pujaKit.set(pujaTypeId, null);
  }

  private key = (k: string, p: string) => `${k}:${p}`;
  private audit(actorId: string, a: TxAudit) {
    this.audits.push({ actorId, ...structuredClone(a) });
  }
  private move(m: Omit<MovementRecord, 'at'>) {
    this.movements.push({ ...m, at: this.now() });
  }

  async createKit(input: NewKit, actorId: string, audit: (a: KitRecord) => TxAudit) {
    if ([...this.kits.values()].some((k) => k.sku === input.sku)) throw new KitSkuTakenError();
    const now = this.now();
    const row: KitRecord = {
      id: randomUUID(),
      ...structuredClone(input),
      status: 'draft',
      createdAt: now,
      updatedAt: now,
    };
    this.kits.set(row.id, row);
    this.audit(actorId, audit(row));
    return structuredClone(row);
  }

  async updateKit(
    id: string,
    patch: KitPatch,
    actorId: string,
    audit: (b: KitRecord, a: KitRecord) => TxAudit,
  ) {
    const before = this.kits.get(id);
    if (!before) return null;
    if (patch.sku && [...this.kits.values()].some((k) => k.sku === patch.sku && k.id !== id)) {
      throw new KitSkuTakenError();
    }
    const after: KitRecord = { ...before, ...structuredClone(patch), updatedAt: this.now() };
    this.kits.set(id, after);
    this.audit(actorId, audit(before, after));
    return structuredClone(after);
  }

  async findKit(id: string) {
    const k = this.kits.get(id);
    return k ? structuredClone(k) : null;
  }

  async listKits(q: {
    status?: KitRecord['status'];
    after?: { sku: string; id: string };
    limit: number;
  }) {
    return [...this.kits.values()]
      .filter((k) => !q.status || k.status === q.status)
      .sort((a, b) => a.sku.localeCompare(b.sku) || a.id.localeCompare(b.id))
      .filter(
        (k) => !q.after || k.sku > q.after.sku || (k.sku === q.after.sku && k.id > q.after.id),
      )
      .slice(0, q.limit)
      .map((k) => structuredClone(k));
  }

  async linkPuja(pujaTypeId: string, kitId: string | null, actorId: string, audit: TxAudit) {
    if (!this.pujaKit.has(pujaTypeId)) return false;
    this.pujaKit.set(pujaTypeId, kitId);
    this.audit(actorId, audit);
    return true;
  }

  async findKitForPuja(pujaTypeId: string) {
    const id = this.pujaKit.get(pujaTypeId);
    return id ? this.findKit(id) : null;
  }

  async createPickupPoint(
    input: NewPickupPoint,
    actorId: string,
    audit: (a: PickupPointRecord) => TxAudit,
  ) {
    const now = this.now();
    const row: PickupPointRecord = {
      id: randomUUID(),
      name: input.name,
      city: input.city,
      state: input.state,
      pincode: input.pincode,
      address: input.address,
      active: input.active ?? true,
      createdAt: now,
      updatedAt: now,
    };
    this.points.set(row.id, row);
    this.audit(actorId, audit(row));
    return { ...row };
  }

  async updatePickupPoint(
    id: string,
    patch: PickupPointPatch,
    actorId: string,
    audit: (b: PickupPointRecord, a: PickupPointRecord) => TxAudit,
  ) {
    const before = this.points.get(id);
    if (!before) return null;
    const after: PickupPointRecord = { ...before, ...patch, updatedAt: this.now() };
    this.points.set(id, after);
    this.audit(actorId, audit(before, after));
    return { ...after };
  }

  async findPickupPoint(id: string) {
    const p = this.points.get(id);
    return p ? { ...p } : null;
  }

  async listPickupPoints(q: {
    active?: boolean;
    after?: { name: string; id: string };
    limit: number;
  }) {
    return [...this.points.values()]
      .filter((p) => q.active === undefined || p.active === q.active)
      .sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id))
      .filter(
        (p) => !q.after || p.name > q.after.name || (p.name === q.after.name && p.id > q.after.id),
      )
      .slice(0, q.limit)
      .map((p) => ({ ...p }));
  }

  /** The guarded decrement: check and write with no await in between. */
  private adjust(kitId: string, pointId: string, delta: number): number {
    const k = this.key(kitId, pointId);
    const row = this.stock.get(k);
    const next = (row?.onHand ?? 0) + delta;
    if (next < 0) throw new InsufficientStockError(row?.onHand ?? 0);
    this.stock.set(k, { kitId, pickupPointId: pointId, onHand: next, updatedAt: this.now() });
    return next;
  }

  async applyStock(i: {
    kitId: string;
    pickupPointId: string;
    delta: number;
    reason: StockMovementReason;
    note: string | null;
    actorId: string;
    audit: TxAudit;
  }) {
    const next = this.adjust(i.kitId, i.pickupPointId, i.delta);
    this.move({
      kitId: i.kitId,
      pickupPointId: i.pickupPointId,
      delta: i.delta,
      reason: i.reason,
      unitId: null,
      actorId: i.actorId,
      note: i.note,
    });
    this.audit(i.actorId, i.audit);
    return next;
  }

  async listStock(q: { kitId?: string; pickupPointId?: string }) {
    return [...this.stock.values()]
      .filter(
        (s) =>
          (!q.kitId || s.kitId === q.kitId) &&
          (!q.pickupPointId || s.pickupPointId === q.pickupPointId),
      )
      .map((s) => ({ ...s }));
  }

  async issueUnits(i: {
    kitId: string;
    pickupPointId: string;
    units: { code: string; signature: string }[];
    actorId: string;
    audit: TxAudit;
  }) {
    const existing = new Set([...this.units.values()].map((u) => u.code));
    if (i.units.some((u) => existing.has(u.code))) throw new UnitCodeTakenError();
    this.adjust(i.kitId, i.pickupPointId, -i.units.length);
    const now = this.now();
    const rows = i.units.map<UnitRecord>((u) => ({
      id: randomUUID(),
      code: u.code,
      signature: u.signature,
      kitId: i.kitId,
      pickupPointId: i.pickupPointId,
      status: 'issued',
      bookingId: null,
      pickedUpByPanditId: null,
      pickedUpAt: null,
      issuedBy: i.actorId,
      voidedAt: null,
      voidReason: null,
      createdAt: now,
    }));
    for (const r of rows) this.units.set(r.id, r);
    this.move({
      kitId: i.kitId,
      pickupPointId: i.pickupPointId,
      delta: -i.units.length,
      reason: 'issue',
      unitId: null,
      actorId: i.actorId,
      note: `${i.units.length} unit(s)`,
    });
    this.audit(i.actorId, i.audit);
    return rows.map((r) => ({ ...r }));
  }

  async findUnit(id: string) {
    const u = this.units.get(id);
    return u ? { ...u } : null;
  }
  async findUnitByCode(code: string) {
    const u = [...this.units.values()].find((x) => x.code === code);
    return u ? { ...u } : null;
  }
  async findUnitForBooking(bookingId: string) {
    const u = [...this.units.values()].find((x) => x.bookingId === bookingId);
    return u ? { ...u } : null;
  }

  async listUnits(q: UnitQuery) {
    return [...this.units.values()]
      .filter(
        (u) =>
          (!q.kitId || u.kitId === q.kitId) &&
          (!q.pickupPointId || u.pickupPointId === q.pickupPointId) &&
          (!q.status || u.status === q.status),
      )
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime() || b.id.localeCompare(a.id))
      .filter((u) => {
        if (!q.after) return true;
        const t = new Date(q.after.ts).getTime();
        return u.createdAt.getTime() < t || (u.createdAt.getTime() === t && u.id < q.after.id);
      })
      .slice(0, q.limit)
      .map((u) => ({ ...u }));
  }

  async voidUnit(i: {
    id: string;
    reason: string;
    actorId: string;
    now: Date;
    audit: (b: UnitRecord, a: UnitRecord) => TxAudit;
  }) {
    const before = this.units.get(i.id);
    if (!before) return null;
    if (before.status === 'void' || before.status === 'used') return 'not_voidable' as const;
    const after: UnitRecord = { ...before, status: 'void', voidedAt: i.now, voidReason: i.reason };
    this.units.set(i.id, after);
    if (before.status === 'issued') {
      this.adjust(before.kitId, before.pickupPointId, 1);
      this.move({
        kitId: before.kitId,
        pickupPointId: before.pickupPointId,
        delta: 1,
        reason: 'void',
        unitId: before.id,
        actorId: i.actorId,
        note: i.reason,
      });
    }
    this.audit(i.actorId, i.audit(before, after));
    return { ...after };
  }

  async claimUnit(i: {
    unitId: string;
    panditId: string;
    bookingId: string;
    now: Date;
  }): Promise<ClaimResult> {
    const u = this.units.get(i.unitId);
    if (!u) return { outcome: 'not_found' };
    if (u.status === 'void') return { outcome: 'void' };
    if (u.status === 'issued') {
      const other = [...this.units.values()].find((x) => x.bookingId === i.bookingId);
      if (other) throw new BookingHasKitError();
      const after: UnitRecord = {
        ...u,
        status: 'picked_up',
        bookingId: i.bookingId,
        pickedUpByPanditId: i.panditId,
        pickedUpAt: i.now,
      };
      this.units.set(u.id, after);
      return { outcome: 'claimed', unit: { ...after } };
    }
    return u.pickedUpByPanditId === i.panditId && u.bookingId === i.bookingId
      ? { outcome: 'already_mine', unit: { ...u } }
      : { outcome: 'taken' };
  }
}
