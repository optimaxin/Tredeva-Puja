/* eslint-disable @typescript-eslint/no-explicit-any -- thrown HttpExceptions are inspected dynamically */
import { generateKeyPairSync, randomUUID } from 'node:crypto';
import { type HttpException } from '@nestjs/common';
import { describe, expect, it } from 'vitest';
import type { AuthUser } from '../auth/auth.types.js';
import type { BookingRecord } from '../bookings/repositories/records.js';
import type { BookingsRepository } from '../bookings/repositories/bookings.repository.js';
import { InMemoryPanditDirectory } from '../realtime/testing/in-memory-pandit-directory.js';
import {
  KIT_CODE_ALPHABET,
  KIT_CODE_RE,
  KitSigner,
  buildKitPayload,
  generateKitCode,
  parseKitPayload,
} from './kit-signing.js';
import { SamagriService } from './samagri.service.js';
import { InMemorySamagriRepository } from './testing/in-memory.js';

const b64 = (v: string | Buffer) => Buffer.from(v).toString('base64');
function keypair() {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  return {
    privateKeyB64: b64(privateKey.export({ type: 'pkcs8', format: 'pem' })),
    publicKeyB64: b64(publicKey.export({ type: 'spki', format: 'pem' })),
  };
}
const KP = keypair();
const KIT = randomUUID();

const code = (e: unknown) => ((e as HttpException).getResponse() as any).code as string;
async function fails(p: Promise<unknown>): Promise<HttpException> {
  try {
    await p;
  } catch (e) {
    return e as HttpException;
  }
  throw new Error('expected a failure');
}

describe('kit signing (Ed25519)', () => {
  const signer = new KitSigner(KP);

  it('codes are 12 unambiguous characters', () => {
    expect(KIT_CODE_ALPHABET).toHaveLength(32);
    expect(KIT_CODE_ALPHABET).not.toMatch(/[01IO]/);
    const seen = new Set<string>();
    for (let i = 0; i < 500; i++) {
      const c = generateKitCode();
      expect(c).toMatch(KIT_CODE_RE);
      seen.add(c);
    }
    expect(seen.size).toBe(500);
  });

  it('signs and verifies; the payload round-trips', () => {
    const c = generateKitCode();
    const sig = signer.sign(c, KIT);
    expect(sig).toMatch(/^[A-Za-z0-9_-]{86}$/);
    expect(signer.verify(c, KIT, sig)).toBe(true);
    const payload = buildKitPayload(c, sig);
    expect(payload).toBe(`TK1.${c}.${sig}`);
    expect(parseKitPayload(payload)).toEqual({ code: c, signature: sig });
  });

  it('rejects tampering: other code, other kit id, flipped signature bits, truncated or padded signatures', () => {
    const c = generateKitCode();
    const sig = signer.sign(c, KIT);
    expect(signer.verify(generateKitCode(), KIT, sig)).toBe(false);
    expect(signer.verify(c, randomUUID(), sig)).toBe(false); // wrong kit id
    const flipped = (sig[0] === 'A' ? 'B' : 'A') + sig.slice(1);
    expect(signer.verify(c, KIT, flipped)).toBe(false);
    expect(signer.verify(c, KIT, sig.slice(0, -1))).toBe(false);
    expect(signer.verify(c, KIT, `${sig}A`)).toBe(false);
    expect(signer.verify(c, KIT, '')).toBe(false);
    expect(signer.verify('not-a-code', KIT, sig)).toBe(false);
    // A signature from another keypair does not verify.
    const other = new KitSigner(keypair());
    expect(signer.verify(c, KIT, other.sign(c, KIT))).toBe(false);
  });

  it('rejects a non-canonical spelling of a valid signature (the last base64url char carries 2 ignored padding bits)', () => {
    const c = generateKitCode();
    const sig = signer.sign(c, KIT);
    expect(signer.verify(c, KIT, sig)).toBe(true);
    const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
    const base = alphabet.indexOf(sig[sig.length - 1]!) & 0b111100; // the 4 data bits, padding bits cleared
    let aliases = 0;
    for (let pad = 0; pad < 4; pad++) {
      const variant = sig.slice(0, -1) + alphabet[base | pad];
      if (variant === sig) continue;
      // Same decoded bytes, different string: must not verify.
      expect(Buffer.from(variant, 'base64url').equals(Buffer.from(sig, 'base64url'))).toBe(true);
      expect(signer.verify(c, KIT, variant)).toBe(false);
      aliases++;
    }
    expect(aliases).toBe(3);
  });

  it('malformed payloads parse to null', () => {
    const c = generateKitCode();
    const sig = signer.sign(c, KIT);
    for (const bad of [
      '',
      'TK2.' + c + '.' + sig,
      `TK1.${c}`,
      `TK1.${c}.${sig}.x`,
      `TK1.${c.toLowerCase()}.${sig}`,
      `TK1.${c}0.${sig}`,
      `TK1.${c}.${sig.slice(1)}`,
      'x'.repeat(500),
    ]) {
      expect(parseKitPayload(bad)).toBeNull();
    }
  });

  it('verifies with the public key alone; signing needs the private key; private-only derives the public key', () => {
    const c = generateKitCode();
    const sig = signer.sign(c, KIT);
    const verifyOnly = new KitSigner({ publicKeyB64: KP.publicKeyB64 });
    expect(verifyOnly.canSign).toBe(false);
    expect(verifyOnly.canVerify).toBe(true);
    expect(verifyOnly.verify(c, KIT, sig)).toBe(true);
    expect(() => verifyOnly.sign(c, KIT)).toThrow('KIT_SIGNING_NOT_CONFIGURED');
    const privOnly = new KitSigner({ privateKeyB64: KP.privateKeyB64 });
    expect(privOnly.verify(c, KIT, sig)).toBe(true);
    const none = new KitSigner({});
    expect(none.canSign || none.canVerify).toBe(false);
    expect(none.verify(c, KIT, sig)).toBe(false);
  });

  it('refuses non-Ed25519 keys', () => {
    const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
    expect(
      () =>
        new KitSigner({ privateKeyB64: b64(privateKey.export({ type: 'pkcs8', format: 'pem' })) }),
    ).toThrow(/Ed25519/);
  });
});

// --------------------------------------------------------------------------------------------------- service
const ADMIN: AuthUser = { id: randomUUID(), roles: ['admin'] } as unknown as AuthUser;
const META = { requestId: 'r1', ip: '203.0.113.9' };

function setup(opts: { signing?: boolean } = {}) {
  const repo = new InMemorySamagriRepository();
  const directory = new InMemoryPanditDirectory();
  const events: any[] = [];
  const notified: any[] = [];
  const bookings = new Map<string, BookingRecord>();
  const fakeBookings = {
    findById: (id: string) => Promise.resolve(bookings.get(id) ?? null),
    withBookingLock: async (id: string, fn: (tx: any) => Promise<unknown>) => {
      const b = bookings.get(id)!;
      return fn({
        booking: b,
        findEventByKey: (k: string) =>
          Promise.resolve(events.find((e) => e.idempotencyKey === k) ?? null),
        insertEvent: (e: any) => {
          events.push(e);
          return Promise.resolve(e);
        },
      });
    },
  } as unknown as BookingsRepository;
  const notifications = {
    notify: (...args: unknown[]) => {
      notified.push(args);
      return Promise.resolve('n1');
    },
  } as any;
  const signer = new KitSigner(opts.signing === false ? { publicKeyB64: KP.publicKeyB64 } : KP);
  const svc = new SamagriService(repo, signer, fakeBookings, directory, notifications);
  return { repo, svc, directory, events, notified, bookings };
}
type Ctx = ReturnType<typeof setup>;

async function seedKit(c: Ctx, o: { status?: 'active' | 'draft'; stock?: number } = {}) {
  const kit = await c.svc.createKit(
    ADMIN,
    {
      sku: `SKU-${randomUUID().slice(0, 6)}`,
      nameEn: 'Katha kit',
      nameHi: 'कथा किट',
      items: [{ nameEn: 'Rice', nameHi: 'चावल', qty: 1, unit: 'kg' }],
      pricePaise: null,
    },
    META,
  );
  if ((o.status ?? 'active') === 'active')
    await c.svc.updateKit(ADMIN, kit.id, { status: 'active' }, META);
  const point = await c.svc.createPickupPoint(
    ADMIN,
    {
      name: 'Store',
      city: 'Varanasi',
      state: 'Uttar Pradesh',
      pincode: '221001',
      address: 'Godowlia',
      active: true,
    },
    META,
  );
  if (o.stock)
    await c.svc.receiveStock(
      ADMIN,
      { kitId: kit.id, pickupPointId: point.id, quantity: o.stock },
      META,
    );
  return { kit, point };
}

function seedBooking(
  c: Ctx,
  o: { panditId: string; pujaTypeId: string; status?: BookingRecord['status'] },
) {
  const b = {
    id: randomUUID(),
    code: 'TD-1',
    customerId: randomUUID(),
    pujaTypeId: o.pujaTypeId,
    panditId: o.panditId,
    status: o.status ?? 'pandit_assigned',
  } as BookingRecord;
  c.bookings.set(b.id, b);
  return b;
}
function seedPandit(c: Ctx) {
  const user = { id: randomUUID(), roles: ['pandit'] } as unknown as AuthUser;
  const panditId = randomUUID();
  c.directory.link(panditId, user.id);
  return { user, panditId };
}

describe('SamagriService: kits and stock', () => {
  it('SKU is unique; a draft kit cannot be issued', async () => {
    const c = setup();
    const { kit, point } = await seedKit(c, { status: 'draft', stock: 3 });
    expect(
      await fails(
        c.svc.createKit(
          ADMIN,
          { sku: kit.sku, nameEn: 'x', nameHi: 'x', items: [], pricePaise: null },
          META,
        ),
      ),
    ).toMatchObject({ status: 409 });
    expect(
      code(
        await fails(
          c.svc.issueUnits(ADMIN, { kitId: kit.id, pickupPointId: point.id, count: 1 }, META),
        ),
      ),
    ).toBe('KIT_NOT_ACTIVE');
  });

  it('issuing without a private key is 503 KIT_SIGNING_NOT_CONFIGURED', async () => {
    const c = setup({ signing: false });
    const { kit, point } = await seedKit(c, { stock: 3 });
    const e = await fails(
      c.svc.issueUnits(ADMIN, { kitId: kit.id, pickupPointId: point.id, count: 1 }, META),
    );
    expect(e.getStatus()).toBe(503);
    expect(code(e)).toBe('KIT_SIGNING_NOT_CONFIGURED');
  });

  it('issue decrements stock, writes movements and audit; adjust cannot go below zero', async () => {
    const c = setup();
    const { kit, point } = await seedKit(c, { stock: 5 });
    const r = await c.svc.issueUnits(
      ADMIN,
      { kitId: kit.id, pickupPointId: point.id, count: 3 },
      META,
    );
    expect(r.items).toHaveLength(3);
    expect(r.items.every((u) => u.status === 'issued' && parseKitPayload(u.payload) !== null)).toBe(
      true,
    );
    expect(((await c.svc.listStock({})) as any).items[0].onHand).toBe(2);
    expect(c.repo.movements.map((m) => [m.reason, m.delta])).toEqual([
      ['receive', 5],
      ['issue', -3],
    ]);
    expect(c.repo.audits.some((a) => a.action === 'samagri.unit.issue')).toBe(true);
    const e = await fails(
      c.svc.adjustStock(
        ADMIN,
        { kitId: kit.id, pickupPointId: point.id, delta: -3, note: 'broken' },
        META,
      ),
    );
    expect(code(e)).toBe('INSUFFICIENT_STOCK');
    expect(c.repo.stock.get(`${kit.id}:${point.id}`)!.onHand).toBe(2);
  });

  it('insufficient stock fails the whole issue and writes nothing', async () => {
    const c = setup();
    const { kit, point } = await seedKit(c, { stock: 2 });
    const e = await fails(
      c.svc.issueUnits(ADMIN, { kitId: kit.id, pickupPointId: point.id, count: 3 }, META),
    );
    expect(code(e)).toBe('INSUFFICIENT_STOCK');
    expect((e.getResponse() as any).details).toEqual({ available: 2 });
    expect(c.repo.units.size).toBe(0);
    expect(c.repo.stock.get(`${kit.id}:${point.id}`)!.onHand).toBe(2);
  });

  it('stock never goes negative under concurrency (atomic decrement)', async () => {
    const c = setup();
    const { kit, point } = await seedKit(c, { stock: 5 });
    const results = await Promise.allSettled(
      Array.from({ length: 40 }, () =>
        c.svc.issueUnits(ADMIN, { kitId: kit.id, pickupPointId: point.id, count: 1 }, META),
      ),
    );
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(5);
    const rejected = results.filter((r): r is PromiseRejectedResult => r.status === 'rejected');
    expect(rejected).toHaveLength(35);
    expect(rejected.every((r) => code(r.reason) === 'INSUFFICIENT_STOCK')).toBe(true);
    expect(c.repo.stock.get(`${kit.id}:${point.id}`)!.onHand).toBe(0);
    expect(c.repo.units.size).toBe(5);
    expect(c.repo.movements.every((m) => m.delta !== 0)).toBe(true);
  });

  it('voiding an unpicked unit returns it to stock; voiding twice is refused', async () => {
    const c = setup();
    const { kit, point } = await seedKit(c, { stock: 1 });
    const { items } = await c.svc.issueUnits(
      ADMIN,
      { kitId: kit.id, pickupPointId: point.id, count: 1 },
      META,
    );
    const v = await c.svc.voidUnit(ADMIN, items[0]!.id, { reason: 'damaged print' }, META);
    expect(v.status).toBe('void');
    expect(c.repo.stock.get(`${kit.id}:${point.id}`)!.onHand).toBe(1);
    expect(c.repo.movements.at(-1)).toMatchObject({ reason: 'void', delta: 1 });
    expect(code(await fails(c.svc.voidUnit(ADMIN, items[0]!.id, { reason: 'again' }, META)))).toBe(
      'KIT_UNIT_NOT_VOIDABLE',
    );
    expect(code(await fails(c.svc.voidUnit(ADMIN, randomUUID(), { reason: 'nope' }, META)))).toBe(
      'KIT_UNIT_NOT_FOUND',
    );
  });
});

describe('SamagriService: public verify', () => {
  it('a live unit verifies; void, unknown, forged and malformed codes all answer the same 404', async () => {
    const c = setup();
    const { kit, point } = await seedKit(c, { stock: 3 });
    const { items } = await c.svc.issueUnits(
      ADMIN,
      { kitId: kit.id, pickupPointId: point.id, count: 2 },
      META,
    );
    const ok = await c.svc.publicVerify(items[0]!.code);
    expect(ok).toMatchObject({
      status: 'VALID',
      kit: { nameEn: 'Katha kit' },
      pickupPoint: { city: 'Varanasi' },
    });
    expect(Object.keys(ok).sort()).toEqual(['issuedAt', 'kit', 'pickupPoint', 'status']);

    await c.svc.voidUnit(ADMIN, items[1]!.id, { reason: 'lost label' }, META);
    // A unit whose stored signature was tampered with in the database.
    c.repo.units.get(items[0]!.id)!.signature = new KitSigner(keypair()).sign(
      items[0]!.code,
      kit.id,
    );
    const bodies = [];
    for (const code of [items[1]!.code, items[0]!.code, generateKitCode(), 'garbage', '']) {
      const e = await fails(c.svc.publicVerify(code));
      expect(e.getStatus()).toBe(404);
      bodies.push(JSON.stringify(e.getResponse()));
    }
    expect(new Set(bodies).size).toBe(1);
    expect(bodies[0]).toContain('INVALID');
  });

  it('verifyUnit reports VALID | INVALID | VOID | UNKNOWN', async () => {
    const c = setup();
    const { kit, point } = await seedKit(c, { stock: 3 });
    const { items } = await c.svc.issueUnits(
      ADMIN,
      { kitId: kit.id, pickupPointId: point.id, count: 3 },
      META,
    );
    expect((await c.svc.verifyUnit(items[0]!.code)).verdict).toBe('VALID');
    await c.svc.voidUnit(ADMIN, items[1]!.id, { reason: 'lost label' }, META);
    expect((await c.svc.verifyUnit(items[1]!.code)).verdict).toBe('VOID');
    c.repo.units.get(items[2]!.id)!.kitId = randomUUID(); // wrong kit id for the stored signature
    expect((await c.svc.verifyUnit(items[2]!.code)).verdict).toBe('INVALID');
    expect((await c.svc.verifyUnit(generateKitCode())).verdict).toBe('UNKNOWN');
    const noKey = setup({ signing: false });
    expect((await noKey.svc.verifyUnit(items[0]!.code)).verdict).toBe('UNKNOWN');
  });
});

describe('SamagriService: pandit scan', () => {
  async function scene() {
    const c = setup();
    const { kit, point } = await seedKit(c, { stock: 4 });
    const pujaTypeId = randomUUID();
    c.repo.seedPuja(pujaTypeId);
    await c.svc.linkPuja(ADMIN, pujaTypeId, kit.id, META);
    const pandit = seedPandit(c);
    const booking = seedBooking(c, { panditId: pandit.panditId, pujaTypeId });
    const { items } = await c.svc.issueUnits(
      ADMIN,
      { kitId: kit.id, pickupPointId: point.id, count: 2 },
      META,
    );
    return { c, kit, point, pandit, booking, units: items, pujaTypeId };
  }

  it('collects a unit: marks picked_up, links the booking, writes an event note, notifies the customer', async () => {
    const { c, pandit, booking, units } = await scene();
    const r = await c.svc.scan(pandit.user, { payload: units[0]!.payload, bookingId: booking.id });
    expect(r.alreadyCollected).toBe(false);
    expect(r.unit).toMatchObject({ code: units[0]!.code, status: 'picked_up' });
    const u = c.repo.units.get(units[0]!.id)!;
    expect(u).toMatchObject({
      status: 'picked_up',
      bookingId: booking.id,
      pickedUpByPanditId: pandit.panditId,
    });
    expect(c.events).toHaveLength(1);
    expect(c.events[0]).toMatchObject({
      event: 'samagri_kit_collected',
      fromStatus: 'pandit_assigned',
      toStatus: 'pandit_assigned',
      actorRole: 'pandit',
    });
    expect(c.notified[0]![0]).toBe(booking.customerId);
    expect(c.notified[0]![1]).toBe('samagri_kit_collected');
    // Stock was NOT touched again by the scan (issue already decremented it).
    expect([...c.repo.stock.values()][0]!.onHand).toBe(2);
    // The booking detail view now says collected.
    expect(await c.svc.kitFor(booking)).toMatchObject({ status: 'collected', nameEn: 'Katha kit' });
  });

  it('re-scan by the same pandit is idempotent (no second event or notification)', async () => {
    const { c, pandit, booking, units } = await scene();
    await c.svc.scan(pandit.user, { payload: units[0]!.payload, bookingId: booking.id });
    const again = await c.svc.scan(pandit.user, {
      payload: units[0]!.payload,
      bookingId: booking.id,
    });
    expect(again.alreadyCollected).toBe(true);
    expect(c.events).toHaveLength(1);
    expect(c.notified).toHaveLength(1);
    // Still idempotent after the booking moved on.
    booking.status = 'in_progress';
    expect(
      (await c.svc.scan(pandit.user, { payload: units[0]!.payload, bookingId: booking.id }))
        .alreadyCollected,
    ).toBe(true);
  });

  it('another pandit scanning a taken unit gets 409 KIT_ALREADY_TAKEN', async () => {
    const { c, pandit, booking, units, pujaTypeId } = await scene();
    await c.svc.scan(pandit.user, { payload: units[0]!.payload, bookingId: booking.id });
    const other = seedPandit(c);
    const b2 = seedBooking(c, { panditId: other.panditId, pujaTypeId });
    const e = await fails(c.svc.scan(other.user, { payload: units[0]!.payload, bookingId: b2.id }));
    expect(e.getStatus()).toBe(409);
    expect(code(e)).toBe('KIT_ALREADY_TAKEN');
  });

  it('two pandits racing for one unit: exactly one wins', async () => {
    const { c, pandit, booking, units, pujaTypeId } = await scene();
    const other = seedPandit(c);
    const b2 = seedBooking(c, { panditId: other.panditId, pujaTypeId });
    const results = await Promise.allSettled([
      c.svc.scan(pandit.user, { payload: units[0]!.payload, bookingId: booking.id }),
      c.svc.scan(other.user, { payload: units[0]!.payload, bookingId: b2.id }),
    ]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const lost = results.find((r): r is PromiseRejectedResult => r.status === 'rejected')!;
    expect(code(lost.reason)).toBe('KIT_ALREADY_TAKEN');
  });

  it('refuses tampered, wrong-kit, void, malformed and unknown QR codes with the same KIT_INVALID', async () => {
    const { c, pandit, booking, units, kit } = await scene();
    const codes: string[] = [];
    const attempt = async (payload: string) => {
      const e = await fails(c.svc.scan(pandit.user, { payload, bookingId: booking.id }));
      expect(e.getStatus()).toBe(422);
      codes.push(code(e));
    };
    const [t1, t2] = units;
    const parsed = parseKitPayload(t1!.payload)!;
    await attempt(
      `TK1.${parsed.code}.${parsed.signature[0] === 'A' ? 'B' : 'A'}${parsed.signature.slice(1)}`,
    ); // tampered signature
    await attempt(`TK1.${generateKitCode()}.${parsed.signature}`); // signature of another code
    await attempt('TK1.nope'); // malformed
    await attempt(
      buildKitPayload(generateKitCode(), new KitSigner(KP).sign(generateKitCode(), kit.id)),
    ); // unknown unit
    c.repo.units.get(t2!.id)!.kitId = randomUUID(); // unit now belongs to another kit than it was signed for
    await attempt(t2!.payload);
    await c.svc.voidUnit(ADMIN, t1!.id, { reason: 'x void' }, META);
    await attempt(t1!.payload); // void
    expect(new Set(codes)).toEqual(new Set(['KIT_INVALID']));
    expect(c.repo.units.get(t1!.id)!.status).toBe('void');
    expect(c.events).toHaveLength(0);
  });

  it("only the booking's assigned pandit (404 otherwise) and only while assigned / en route", async () => {
    const { c, pandit, booking, units } = await scene();
    const stranger = seedPandit(c);
    expect(
      code(
        await fails(
          c.svc.scan(stranger.user, { payload: units[0]!.payload, bookingId: booking.id }),
        ),
      ),
    ).toBe('BOOKING_NOT_FOUND');
    expect(
      code(
        await fails(
          c.svc.scan(pandit.user, { payload: units[0]!.payload, bookingId: randomUUID() }),
        ),
      ),
    ).toBe('BOOKING_NOT_FOUND');
    const notPandit = { id: randomUUID(), roles: ['pandit'] } as unknown as AuthUser;
    expect(
      code(
        await fails(c.svc.scan(notPandit, { payload: units[0]!.payload, bookingId: booking.id })),
      ),
    ).toBe('PANDIT_NOT_APPROVED');
    booking.status = 'pandit_arrived';
    expect(
      code(
        await fails(c.svc.scan(pandit.user, { payload: units[0]!.payload, bookingId: booking.id })),
      ),
    ).toBe('BOOKING_NOT_SCANNABLE');
    booking.status = 'pandit_en_route';
    expect(
      (await c.svc.scan(pandit.user, { payload: units[0]!.payload, bookingId: booking.id }))
        .alreadyCollected,
    ).toBe(false);
  });

  it("a kit that is not the puja type's kit, or a second kit for the same booking, is refused", async () => {
    const { c, pandit, booking, units, point } = await scene();
    const other = await seedKit(c, { stock: 1 });
    const foreign = (
      await c.svc.issueUnits(
        ADMIN,
        { kitId: other.kit.id, pickupPointId: other.point.id, count: 1 },
        META,
      )
    ).items[0]!;
    expect(
      code(
        await fails(c.svc.scan(pandit.user, { payload: foreign.payload, bookingId: booking.id })),
      ),
    ).toBe('KIT_MISMATCH');
    await c.svc.scan(pandit.user, { payload: units[0]!.payload, bookingId: booking.id });
    expect(
      code(
        await fails(c.svc.scan(pandit.user, { payload: units[1]!.payload, bookingId: booking.id })),
      ),
    ).toBe('BOOKING_HAS_KIT');
    expect(point.id).toBeTruthy();
  });

  it('kitFor: pending before the scan, hidden for draft kits or puja types without a kit', async () => {
    const { c, booking, kit, pujaTypeId } = await scene();
    expect(await c.svc.kitFor(booking)).toMatchObject({
      status: 'pending',
      items: [{ nameEn: 'Rice', qty: 1 }],
    });
    await c.svc.updateKit(ADMIN, kit.id, { status: 'retired' }, META);
    expect(await c.svc.kitFor(booking)).toBeNull();
    await c.svc.linkPuja(ADMIN, pujaTypeId, null, META);
    expect(await c.svc.kitFor(booking)).toBeNull();
    expect(code(await fails(c.svc.linkPuja(ADMIN, randomUUID(), null, META)))).toBe(
      'PUJA_TYPE_NOT_FOUND',
    );
  });
});
