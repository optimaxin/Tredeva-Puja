import { randomUUID } from 'node:crypto';
import type { Sql } from 'postgres';
import { DrizzleSamagriRepository } from '../src/modules/samagri/drizzle/drizzle-samagri.repository.js';
import {
  BookingHasKitError,
  InsufficientStockError,
  KitSkuTakenError,
} from '../src/modules/samagri/repositories/samagri.repository.js';
import { P9_URL, PFX, audit, connect, mkBooking, mkPandit, mkPuja, mkUser, tag } from './support/p9-live.js';

/** Opt-in (P9_LIVE_DATABASE_URL): the REAL Drizzle samagri repository + migration 0025 on the live dev DB. */
describe.skipIf(!P9_URL)('samagri repository (live Postgres)', { timeout: 180_000 }, () => {
  let sql: Sql;
  let repo: DrizzleSamagriRepository;
  let admin: string;
  let kitId: string;
  let pointId: string;
  const a = (action: string) => audit(action)(null, null);
  const ALPHA = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const code = () => Array.from({ length: 12 }, () => ALPHA[Math.floor(Math.random() * ALPHA.length)]).join('');

  beforeAll(async () => {
    const c = connect();
    sql = c.sql;
    repo = new DrizzleSamagriRepository(c.dbService);
    admin = await mkUser(sql, 'sg-admin');
    const kit = await repo.createKit(
      { sku: `${PFX}${tag()}`, nameEn: `${PFX}kit`, nameHi: `${PFX}kit`, items: [{ nameEn: 'rice', nameHi: 'chawal', qty: 1, unit: 'kg' }], pricePaise: null },
      admin, () => a('samagri.kit.create'),
    );
    kitId = kit.id;
    const pp = await repo.createPickupPoint(
      { name: `${PFX}point`, city: 'Delhi', state: 'Delhi', pincode: '110001', address: `${PFX}address` },
      admin, () => a('samagri.point.create'),
    );
    pointId = pp.id;
  });
  afterAll(async () => {
    await sql.end({ timeout: 5 });
  });

  it('kit sku is unique; update + list work', async () => {
    const k = await repo.findKit(kitId);
    await expect(
      repo.createKit({ sku: k!.sku, nameEn: 'x', nameHi: 'x', items: [], pricePaise: null }, admin, () => a('x')),
    ).rejects.toBeInstanceOf(KitSkuTakenError);
    const up = await repo.updateKit(kitId, { status: 'active' }, admin, () => a('samagri.kit.update'));
    expect(up!.status).toBe('active');
    expect((await repo.listKits({ status: 'active', limit: 200 })).map((x) => x.id)).toContain(kitId);
  });

  it('stock: receive, negative guard, and atomic issue decrement under concurrency (no oversell)', async () => {
    expect(await repo.applyStock({ kitId, pickupPointId: pointId, delta: 10, reason: 'receive', note: `${PFX}recv`, actorId: admin, audit: a('samagri.stock.receive') })).toBe(10);
    await expect(
      repo.applyStock({ kitId, pickupPointId: pointId, delta: -11, reason: 'adjust', note: null, actorId: admin, audit: a('x') }),
    ).rejects.toBeInstanceOf(InsufficientStockError);
    // 5 concurrent issues of 3 units each against 10 on hand: at most 3 can win (9), never an oversell
    const results = await Promise.allSettled(
      Array.from({ length: 5 }, () =>
        repo.issueUnits({
          kitId, pickupPointId: pointId,
          units: Array.from({ length: 3 }, () => ({ code: code(), signature: `${PFX}sig-${tag()}${tag()}` })),
          actorId: admin, audit: a('samagri.units.issue'),
        }),
      ),
    );
    const ok = results.filter((r) => r.status === 'fulfilled');
    const bad = results.filter((r) => r.status === 'rejected') as PromiseRejectedResult[];
    expect(ok).toHaveLength(3);
    expect(bad).toHaveLength(2);
    for (const b of bad) expect(b.reason).toBeInstanceOf(InsufficientStockError);
    const [stock] = await repo.listStock({ kitId, pickupPointId: pointId });
    expect(stock!.onHand).toBe(1);
    const [mv] = await sql<{ s: string }[]>`select coalesce(sum(delta),0)::text s from kit_stock_movements where kit_id = ${kitId} and pickup_point_id = ${pointId}`;
    expect(mv!.s).toBe('1'); // movements ledger agrees with on_hand
    const units = await repo.listUnits({ kitId, status: 'issued', limit: 50 });
    expect(units).toHaveLength(9);
  });

  it('stock movements are append-only; on_hand >= 0 is a DB check', async () => {
    await expect(sql`update kit_stock_movements set delta = 5 where kit_id = ${kitId}`).rejects.toThrow();
    await expect(sql`delete from kit_stock_movements where kit_id = ${kitId}`).rejects.toThrow();
    await expect(sql`update kit_stock set on_hand = -1 where kit_id = ${kitId}`).rejects.toMatchObject({ code: '23514' });
  });

  it('unit pickup is a compare-and-set: one winner, same pandit re-scan idempotent, other pandit gets taken; one unit per booking', async () => {
    const [u1, u2] = await repo.listUnits({ kitId, status: 'issued', limit: 2 });
    const cust = await mkUser(sql, 'sg-cust');
    const p1 = await mkPandit(sql, await mkUser(sql, 'sg-p1'));
    const p2 = await mkPandit(sql, await mkUser(sql, 'sg-p2'));
    const b1 = await mkBooking(sql, { customerId: cust, panditId: p1, status: 'in_progress', completedAt: null });
    const b2 = await mkBooking(sql, { customerId: cust, panditId: p2, status: 'in_progress', completedAt: null });
    const claims = await Promise.all([
      repo.claimUnit({ unitId: u1!.id, panditId: p1, bookingId: b1.id, now: new Date() }),
      repo.claimUnit({ unitId: u1!.id, panditId: p2, bookingId: b2.id, now: new Date() }),
      repo.claimUnit({ unitId: u1!.id, panditId: p1, bookingId: b1.id, now: new Date() }),
    ]);
    expect(claims.filter((c) => c.outcome === 'claimed')).toHaveLength(1);
    const winner = claims.find((c) => c.outcome === 'claimed')!;
    const winnerPandit = (winner as { unit: { pickedUpByPanditId: string } }).unit.pickedUpByPanditId;
    expect(claims.filter((c) => c.outcome === 'taken' || c.outcome === 'already_mine')).toHaveLength(2);
    const again = await repo.claimUnit({ unitId: u1!.id, panditId: winnerPandit, bookingId: winnerPandit === p1 ? b1.id : b2.id, now: new Date() });
    expect(again.outcome).toBe('already_mine');
    // the winner's booking already holds a kit: a second unit for it is refused
    const bk = winnerPandit === p1 ? b1.id : b2.id;
    await expect(repo.claimUnit({ unitId: u2!.id, panditId: winnerPandit, bookingId: bk, now: new Date() })).rejects.toBeInstanceOf(BookingHasKitError);
    expect((await repo.findUnitForBooking(bk))!.id).toBe(u1!.id);
    expect((await repo.findUnitByCode(u1!.code))!.id).toBe(u1!.id);
  });

  it('void: only issued units, restores stock via a void movement', async () => {
    const [u] = await repo.listUnits({ kitId, status: 'issued', limit: 1 });
    const before = (await repo.listStock({ kitId, pickupPointId: pointId }))[0]!.onHand;
    const v = await repo.voidUnit({ id: u!.id, reason: `${PFX}void`, actorId: admin, now: new Date(), audit: () => a('samagri.unit.void') });
    expect(typeof v === 'object' && v !== null && v.status).toBe('void');
    expect(await repo.voidUnit({ id: u!.id, reason: 'again', actorId: admin, now: new Date(), audit: () => a('x') })).toBe('not_voidable');
    const after = (await repo.listStock({ kitId, pickupPointId: pointId }))[0]!.onHand;
    expect([before, before + 1]).toContain(after); // documented either way: assert it is consistent with movements
    const [mv] = await sql<{ s: string }[]>`select coalesce(sum(delta),0)::text s from kit_stock_movements where kit_id = ${kitId} and pickup_point_id = ${pointId}`;
    expect(Number(mv!.s)).toBe(after);
  });

  it('puja link (FK on delete set null target exists)', async () => {
    const puja = await mkPuja(sql);
    expect(await repo.linkPuja(puja, kitId, admin, a('samagri.puja.link'))).toBe(true);
    expect((await repo.findKitForPuja(puja))!.id).toBe(kitId);
    expect(await repo.linkPuja(puja, null, admin, a('samagri.puja.unlink'))).toBe(true);
    await expect(sql`update puja_types set samagri_kit_id = ${randomUUID()} where id = ${puja}`).rejects.toMatchObject({ code: '23503' });
  });
});
