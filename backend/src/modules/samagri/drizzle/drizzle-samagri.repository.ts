import { Injectable } from '@nestjs/common';
import { and, asc, desc, eq, gt, lt, or, sql, type SQL } from 'drizzle-orm';
import { DbService } from '../../../db/db.module.js';
import { adminAuditLog } from '../../../db/schema/admin-audit-log.js';
import { pujaTypes } from '../../../db/schema/catalog.js';
import {
  kitStock,
  kitStockMovements,
  kitUnits,
  pickupPoints,
  samagriKits,
  type StockMovementReason,
} from '../../../db/schema/samagri.js';
import { redactPii } from '../../admin/pii-mask.js';
import { pgErrorCode } from '../../catalog/drizzle/pg-errors.js';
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

type Tx = Parameters<Parameters<DbService['client']['transaction']>[0]>[0];

const UNIQUE = '23505';

@Injectable()
export class DrizzleSamagriRepository implements SamagriRepository {
  constructor(private readonly dbService: DbService) {}

  private get db() {
    return this.dbService.client;
  }

  private async insertAudit(tx: Tx, actorId: string, a: TxAudit): Promise<void> {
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

  /**
   * THE stock write. A positive delta upserts; a negative one is a single guarded UPDATE (`on_hand + delta >= 0`), so two
   * concurrent issues can never both take the last kit (the row lock serialises them and the loser matches no row).
   * The `on_hand >= 0` CHECK is the backstop.
   */
  private async adjust(tx: Tx, kitId: string, pointId: string, delta: number): Promise<number> {
    if (delta > 0) {
      const [row] = await tx
        .insert(kitStock)
        .values({ kitId, pickupPointId: pointId, onHand: delta })
        .onConflictDoUpdate({
          target: [kitStock.kitId, kitStock.pickupPointId],
          set: { onHand: sql`${kitStock.onHand} + ${delta}`, updatedAt: sql`now()` },
        })
        .returning({ onHand: kitStock.onHand });
      return row!.onHand;
    }
    const [row] = await tx
      .update(kitStock)
      .set({ onHand: sql`${kitStock.onHand} + ${delta}`, updatedAt: sql`now()` })
      .where(
        and(
          eq(kitStock.kitId, kitId),
          eq(kitStock.pickupPointId, pointId),
          sql`${kitStock.onHand} + ${delta} >= 0`,
        ),
      )
      .returning({ onHand: kitStock.onHand });
    if (row) return row.onHand;
    const [cur] = await tx
      .select({ onHand: kitStock.onHand })
      .from(kitStock)
      .where(and(eq(kitStock.kitId, kitId), eq(kitStock.pickupPointId, pointId)));
    throw new InsufficientStockError(cur?.onHand ?? 0);
  }

  private async movement(
    tx: Tx,
    m: {
      kitId: string;
      pickupPointId: string;
      delta: number;
      reason: StockMovementReason;
      unitId?: string | null;
      actorId: string | null;
      note?: string | null;
    },
  ) {
    await tx.insert(kitStockMovements).values({
      kitId: m.kitId,
      pickupPointId: m.pickupPointId,
      delta: m.delta,
      reason: m.reason,
      unitId: m.unitId ?? null,
      actorUserId: m.actorId,
      note: m.note ?? null,
    });
  }

  // ------------------------------------------------------------------------------------------ kits
  async createKit(input: NewKit, actorId: string, audit: (a: KitRecord) => TxAudit) {
    try {
      return await this.db.transaction(async (tx) => {
        const [row] = await tx
          .insert(samagriKits)
          .values({
            sku: input.sku,
            nameEn: input.nameEn,
            nameHi: input.nameHi,
            items: input.items,
            pricePaise: input.pricePaise,
          })
          .returning();
        await this.insertAudit(tx, actorId, audit(row!));
        return row!;
      });
    } catch (e) {
      if (pgErrorCode(e) === UNIQUE) throw new KitSkuTakenError();
      throw e;
    }
  }

  async updateKit(
    id: string,
    patch: KitPatch,
    actorId: string,
    audit: (b: KitRecord, a: KitRecord) => TxAudit,
  ) {
    try {
      return await this.db.transaction(async (tx) => {
        const [before] = await tx
          .select()
          .from(samagriKits)
          .where(eq(samagriKits.id, id))
          .for('update');
        if (!before) return null;
        const [after] = await tx
          .update(samagriKits)
          .set(patch)
          .where(eq(samagriKits.id, id))
          .returning();
        await this.insertAudit(tx, actorId, audit(before, after!));
        return after!;
      });
    } catch (e) {
      if (pgErrorCode(e) === UNIQUE) throw new KitSkuTakenError();
      throw e;
    }
  }

  async findKit(id: string) {
    const [row] = await this.db.select().from(samagriKits).where(eq(samagriKits.id, id));
    return row ?? null;
  }

  async listKits(q: {
    status?: KitRecord['status'];
    after?: { sku: string; id: string };
    limit: number;
  }) {
    return this.db
      .select()
      .from(samagriKits)
      .where(
        and(
          q.status ? eq(samagriKits.status, q.status) : undefined,
          q.after
            ? or(
                gt(samagriKits.sku, q.after.sku),
                and(eq(samagriKits.sku, q.after.sku), gt(samagriKits.id, q.after.id)),
              )
            : undefined,
        ),
      )
      .orderBy(asc(samagriKits.sku), asc(samagriKits.id))
      .limit(q.limit);
  }

  async linkPuja(pujaTypeId: string, kitId: string | null, actorId: string, audit: TxAudit) {
    return this.db.transaction(async (tx) => {
      const rows = await tx
        .update(pujaTypes)
        .set({ samagriKitId: kitId })
        .where(eq(pujaTypes.id, pujaTypeId))
        .returning({ id: pujaTypes.id });
      if (rows.length === 0) return false;
      await this.insertAudit(tx, actorId, audit);
      return true;
    });
  }

  async findKitForPuja(pujaTypeId: string) {
    const [row] = await this.db
      .select({ kit: samagriKits })
      .from(pujaTypes)
      .innerJoin(samagriKits, eq(samagriKits.id, pujaTypes.samagriKitId))
      .where(eq(pujaTypes.id, pujaTypeId));
    return row?.kit ?? null;
  }

  // ------------------------------------------------------------------------------------------ pickup points
  async createPickupPoint(
    input: NewPickupPoint,
    actorId: string,
    audit: (a: PickupPointRecord) => TxAudit,
  ) {
    return this.db.transaction(async (tx) => {
      const [row] = await tx
        .insert(pickupPoints)
        .values({
          name: input.name,
          city: input.city,
          state: input.state,
          pincode: input.pincode,
          address: input.address,
          active: input.active ?? true,
        })
        .returning();
      await this.insertAudit(tx, actorId, audit(row!));
      return row!;
    });
  }

  async updatePickupPoint(
    id: string,
    patch: PickupPointPatch,
    actorId: string,
    audit: (b: PickupPointRecord, a: PickupPointRecord) => TxAudit,
  ) {
    return this.db.transaction(async (tx) => {
      const [before] = await tx
        .select()
        .from(pickupPoints)
        .where(eq(pickupPoints.id, id))
        .for('update');
      if (!before) return null;
      const [after] = await tx
        .update(pickupPoints)
        .set(patch)
        .where(eq(pickupPoints.id, id))
        .returning();
      await this.insertAudit(tx, actorId, audit(before, after!));
      return after!;
    });
  }

  async findPickupPoint(id: string) {
    const [row] = await this.db.select().from(pickupPoints).where(eq(pickupPoints.id, id));
    return row ?? null;
  }

  async listPickupPoints(q: {
    active?: boolean;
    after?: { name: string; id: string };
    limit: number;
  }) {
    return this.db
      .select()
      .from(pickupPoints)
      .where(
        and(
          q.active === undefined ? undefined : eq(pickupPoints.active, q.active),
          q.after
            ? or(
                gt(pickupPoints.name, q.after.name),
                and(eq(pickupPoints.name, q.after.name), gt(pickupPoints.id, q.after.id)),
              )
            : undefined,
        ),
      )
      .orderBy(asc(pickupPoints.name), asc(pickupPoints.id))
      .limit(q.limit);
  }

  // ------------------------------------------------------------------------------------------ stock
  async applyStock(i: {
    kitId: string;
    pickupPointId: string;
    delta: number;
    reason: StockMovementReason;
    note: string | null;
    actorId: string;
    audit: TxAudit;
  }) {
    return this.db.transaction(async (tx) => {
      const onHand = await this.adjust(tx, i.kitId, i.pickupPointId, i.delta);
      await this.movement(tx, { ...i, actorId: i.actorId });
      await this.insertAudit(tx, i.actorId, i.audit);
      return onHand;
    });
  }

  async listStock(q: { kitId?: string; pickupPointId?: string }): Promise<StockRecord[]> {
    const where: (SQL | undefined)[] = [
      q.kitId ? eq(kitStock.kitId, q.kitId) : undefined,
      q.pickupPointId ? eq(kitStock.pickupPointId, q.pickupPointId) : undefined,
    ];
    return this.db
      .select()
      .from(kitStock)
      .where(and(...where))
      .orderBy(asc(kitStock.kitId), asc(kitStock.pickupPointId));
  }

  // ------------------------------------------------------------------------------------------ units
  async issueUnits(i: {
    kitId: string;
    pickupPointId: string;
    units: { code: string; signature: string }[];
    actorId: string;
    audit: TxAudit;
  }) {
    try {
      return await this.db.transaction(async (tx) => {
        await this.adjust(tx, i.kitId, i.pickupPointId, -i.units.length);
        const rows = await tx
          .insert(kitUnits)
          .values(
            i.units.map((u) => ({
              code: u.code,
              signature: u.signature,
              kitId: i.kitId,
              pickupPointId: i.pickupPointId,
              issuedBy: i.actorId,
            })),
          )
          .returning();
        await this.movement(tx, {
          kitId: i.kitId,
          pickupPointId: i.pickupPointId,
          delta: -i.units.length,
          reason: 'issue',
          actorId: i.actorId,
          note: `${i.units.length} unit(s)`,
        });
        await this.insertAudit(tx, i.actorId, i.audit);
        return rows;
      });
    } catch (e) {
      if (pgErrorCode(e) === UNIQUE) throw new UnitCodeTakenError();
      throw e;
    }
  }

  async findUnit(id: string) {
    const [row] = await this.db.select().from(kitUnits).where(eq(kitUnits.id, id));
    return row ?? null;
  }
  async findUnitByCode(code: string) {
    const [row] = await this.db.select().from(kitUnits).where(eq(kitUnits.code, code));
    return row ?? null;
  }
  async findUnitForBooking(bookingId: string) {
    const [row] = await this.db.select().from(kitUnits).where(eq(kitUnits.bookingId, bookingId));
    return row ?? null;
  }

  async listUnits(q: UnitQuery) {
    return this.db
      .select()
      .from(kitUnits)
      .where(
        and(
          q.kitId ? eq(kitUnits.kitId, q.kitId) : undefined,
          q.pickupPointId ? eq(kitUnits.pickupPointId, q.pickupPointId) : undefined,
          q.status ? eq(kitUnits.status, q.status) : undefined,
          q.after
            ? or(
                lt(kitUnits.createdAt, new Date(q.after.ts)),
                and(eq(kitUnits.createdAt, new Date(q.after.ts)), lt(kitUnits.id, q.after.id)),
              )
            : undefined,
        ),
      )
      .orderBy(desc(kitUnits.createdAt), desc(kitUnits.id))
      .limit(q.limit);
  }

  async voidUnit(i: {
    id: string;
    reason: string;
    actorId: string;
    now: Date;
    audit: (b: UnitRecord, a: UnitRecord) => TxAudit;
  }) {
    return this.db.transaction(async (tx) => {
      const [before] = await tx.select().from(kitUnits).where(eq(kitUnits.id, i.id)).for('update');
      if (!before) return null;
      if (before.status === 'void' || before.status === 'used') return 'not_voidable' as const;
      const [after] = await tx
        .update(kitUnits)
        .set({ status: 'void', voidedAt: i.now, voidReason: i.reason })
        .where(eq(kitUnits.id, i.id))
        .returning();
      if (before.status === 'issued') {
        await this.adjust(tx, before.kitId, before.pickupPointId, 1);
        await this.movement(tx, {
          kitId: before.kitId,
          pickupPointId: before.pickupPointId,
          delta: 1,
          reason: 'void',
          unitId: before.id,
          actorId: i.actorId,
          note: i.reason,
        });
      }
      await this.insertAudit(tx, i.actorId, i.audit(before, after!));
      return after!;
    });
  }

  async claimUnit(i: {
    unitId: string;
    panditId: string;
    bookingId: string;
    now: Date;
  }): Promise<ClaimResult> {
    let claimed: UnitRecord | undefined;
    try {
      [claimed] = await this.db
        .update(kitUnits)
        .set({
          status: 'picked_up',
          bookingId: i.bookingId,
          pickedUpByPanditId: i.panditId,
          pickedUpAt: i.now,
        })
        .where(and(eq(kitUnits.id, i.unitId), eq(kitUnits.status, 'issued')))
        .returning();
    } catch (e) {
      if (pgErrorCode(e) === UNIQUE) throw new BookingHasKitError();
      throw e;
    }
    if (claimed) return { outcome: 'claimed', unit: claimed };
    const unit = await this.findUnit(i.unitId);
    if (!unit) return { outcome: 'not_found' };
    if (unit.status === 'void') return { outcome: 'void' };
    return unit.pickedUpByPanditId === i.panditId && unit.bookingId === i.bookingId
      ? { outcome: 'already_mine', unit }
      : { outcome: 'taken' };
  }
}
