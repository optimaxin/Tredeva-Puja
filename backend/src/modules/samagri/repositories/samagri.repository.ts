import type {
  KitItem,
  KitStatus,
  KitUnitStatus,
  StockMovementReason,
} from '../../../db/schema/samagri.js';
import type { TxAudit } from '../../bookings/repositories/records.js';

export const SAMAGRI_REPOSITORY = Symbol('SAMAGRI_REPOSITORY');
export type { TxAudit };

export interface KitRecord {
  id: string;
  sku: string;
  nameEn: string;
  nameHi: string;
  items: KitItem[];
  pricePaise: number | null;
  status: KitStatus;
  createdAt: Date;
  updatedAt: Date;
}
export interface PickupPointRecord {
  id: string;
  name: string;
  city: string;
  state: string;
  pincode: string;
  address: string;
  active: boolean;
  createdAt: Date;
  updatedAt: Date;
}
export interface StockRecord {
  kitId: string;
  pickupPointId: string;
  onHand: number;
  updatedAt: Date;
}
export interface UnitRecord {
  id: string;
  code: string;
  signature: string;
  kitId: string;
  pickupPointId: string;
  status: KitUnitStatus;
  bookingId: string | null;
  pickedUpByPanditId: string | null;
  pickedUpAt: Date | null;
  issuedBy: string | null;
  voidedAt: Date | null;
  voidReason: string | null;
  createdAt: Date;
}

export type NewKit = Pick<KitRecord, 'sku' | 'nameEn' | 'nameHi' | 'items' | 'pricePaise'>;
export type KitPatch = Partial<NewKit & { status: KitStatus }>;
export type NewPickupPoint = Pick<
  PickupPointRecord,
  'name' | 'city' | 'state' | 'pincode' | 'address'
> & { active?: boolean };
export type PickupPointPatch = Partial<NewPickupPoint>;

export class KitSkuTakenError extends Error {
  constructor() {
    super('sku taken');
    this.name = 'KitSkuTakenError';
  }
}
/** `on_hand` would go below zero. `available` is what was there. */
export class InsufficientStockError extends Error {
  constructor(readonly available: number) {
    super('insufficient stock');
    this.name = 'InsufficientStockError';
  }
}
export class UnitCodeTakenError extends Error {
  constructor() {
    super('unit code taken');
    this.name = 'UnitCodeTakenError';
  }
}
export class BookingHasKitError extends Error {
  constructor() {
    super('booking already holds a kit unit');
    this.name = 'BookingHasKitError';
  }
}

export type ClaimResult =
  | { outcome: 'claimed'; unit: UnitRecord }
  | { outcome: 'already_mine'; unit: UnitRecord }
  | { outcome: 'taken' | 'void' | 'not_found' };

export interface UnitQuery {
  kitId?: string;
  pickupPointId?: string;
  status?: KitUnitStatus;
  after?: { ts: string; id: string };
  limit: number;
}

export interface SamagriRepository {
  // ---- kits
  createKit(
    input: NewKit,
    actorId: string,
    audit: (after: KitRecord) => TxAudit,
  ): Promise<KitRecord>;
  updateKit(
    id: string,
    patch: KitPatch,
    actorId: string,
    audit: (before: KitRecord, after: KitRecord) => TxAudit,
  ): Promise<KitRecord | null>;
  findKit(id: string): Promise<KitRecord | null>;
  listKits(q: {
    status?: KitStatus;
    after?: { sku: string; id: string };
    limit: number;
  }): Promise<KitRecord[]>;
  /** Points `puja_types.samagri_kit_id` at the kit (or clears it). False when the puja type does not exist. */
  linkPuja(
    pujaTypeId: string,
    kitId: string | null,
    actorId: string,
    audit: TxAudit,
  ): Promise<boolean>;
  /** The kit a puja type points at, whatever its status (callers decide whether to show it). */
  findKitForPuja(pujaTypeId: string): Promise<KitRecord | null>;

  // ---- pickup points
  createPickupPoint(
    input: NewPickupPoint,
    actorId: string,
    audit: (after: PickupPointRecord) => TxAudit,
  ): Promise<PickupPointRecord>;
  updatePickupPoint(
    id: string,
    patch: PickupPointPatch,
    actorId: string,
    audit: (before: PickupPointRecord, after: PickupPointRecord) => TxAudit,
  ): Promise<PickupPointRecord | null>;
  findPickupPoint(id: string): Promise<PickupPointRecord | null>;
  listPickupPoints(q: {
    active?: boolean;
    after?: { name: string; id: string };
    limit: number;
  }): Promise<PickupPointRecord[]>;

  // ---- stock
  /**
   * Adds `delta` (positive or negative) to the stock of (kit, point) in ONE guarded statement, upserting the row for a
   * positive delta and writing the movement row, all in one transaction. Throws InsufficientStockError when the result
   * would be negative. Returns the new on-hand count.
   */
  applyStock(input: {
    kitId: string;
    pickupPointId: string;
    delta: number;
    reason: StockMovementReason;
    note: string | null;
    actorId: string;
    audit: TxAudit;
  }): Promise<number>;
  listStock(q: { kitId?: string; pickupPointId?: string }): Promise<StockRecord[]>;

  // ---- units
  /**
   * Decrements the stock by `units.length` (atomically, InsufficientStockError when short), inserts the units and one
   * `issue` movement per call, all in one transaction. UnitCodeTakenError when a code clashes (nothing is written).
   */
  issueUnits(input: {
    kitId: string;
    pickupPointId: string;
    units: { code: string; signature: string }[];
    actorId: string;
    audit: TxAudit;
  }): Promise<UnitRecord[]>;
  findUnit(id: string): Promise<UnitRecord | null>;
  findUnitByCode(code: string): Promise<UnitRecord | null>;
  findUnitForBooking(bookingId: string): Promise<UnitRecord | null>;
  listUnits(q: UnitQuery): Promise<UnitRecord[]>;
  /**
   * Marks an `issued` unit void; an unpicked unit goes back into stock (`void` movement). `null` when it is not found,
   * `'not_voidable'` when it is already void or used.
   */
  voidUnit(input: {
    id: string;
    reason: string;
    actorId: string;
    now: Date;
    audit: (before: UnitRecord, after: UnitRecord) => TxAudit;
  }): Promise<UnitRecord | 'not_voidable' | null>;
  /**
   * Compare-and-set `issued -> picked_up` for (unit, pandit, booking). Re-claim by the same pandit for the same booking
   * is `already_mine`. BookingHasKitError when the booking already holds another unit.
   */
  claimUnit(input: {
    unitId: string;
    panditId: string;
    bookingId: string;
    now: Date;
  }): Promise<ClaimResult>;
}
