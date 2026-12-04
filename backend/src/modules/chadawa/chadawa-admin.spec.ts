import { PERMISSIONS } from '../../db/schema/permissions.js';
import { PERMISSION_DESCRIPTIONS } from '../staff/permissions.js';
import {
  TempleOrderEventRegistry,
  type TempleOrderEvent,
  type TempleOrderEventHandler,
} from '../bookings/payments/temple-order-events.js';
import { validateEnv } from '../../config/env.js';
import { ChadawaConfigService } from './chadawa-config.service.js';
import { chadawaConfigDataSchema } from './config.js';
import { ADMIN_USER, META, TEST_CONFIG, createChadawaKit } from './testing/kit.js';
import { InMemoryChadawaRepository } from './testing/in-memory.js';

const code = async (p: Promise<unknown>): Promise<string | undefined> => {
  try {
    await p;
    return undefined;
  } catch (err) {
    return (err as { getResponse(): { code?: string } }).getResponse().code;
  }
};

describe('permissions', () => {
  it('knows temples.manage, temples.settlement and chadawa.manage next to the 19 older ones, all described', () => {
    expect(PERMISSIONS).toHaveLength(28);
    for (const p of ['temples.manage', 'temples.settlement', 'chadawa.manage'] as const) {
      expect(PERMISSIONS).toContain(p);
      expect(PERMISSION_DESCRIPTIONS[p].length).toBeGreaterThan(10);
    }
  });
});

describe('chadawa config', () => {
  it('every save is a NEW version that is a placeholder unless the business confirmed it; one active at a time', async () => {
    const k = createChadawaKit({ config: false });
    // no config at all: quoting is impossible (503 CONFIG_MISSING), never a silent default
    const { temple, fixed } = await k.bookableTemple();
    expect(
      await code(k.chadawa.quote(k.user(), { templeId: temple.id, offeringId: fixed.id })),
    ).toBe('CONFIG_MISSING');

    const a = await k.chadawaRepo.putConfig(
      { data: TEST_CONFIG, isPlaceholder: true, note: 'seed' },
      ADMIN_USER.id,
      () => ({
        action: 's',
        targetType: 's',
        targetId: '1',
        requestId: null,
        ip: null,
        before: null,
        after: null,
      }),
    );
    expect(a.isPlaceholder).toBe(true);
    const view = await k.config.put(
      ADMIN_USER,
      {
        data: { ...TEST_CONFIG, feeBps: 250 },
        confirmedByBusiness: true,
        note: 'approved by finance',
      },
      META,
    );
    expect(view.active).toMatchObject({
      version: a.version + 1,
      isActive: true,
      isPlaceholder: false,
      note: 'approved by finance',
    });
    expect(view.active.data.feeBps).toBe(250);
    expect(k.chadawaRepo.configs.filter((c) => c.isActive)).toHaveLength(1);
    const unconfirmed = await k.config.put(
      ADMIN_USER,
      { data: TEST_CONFIG, confirmedByBusiness: false },
      META,
    );
    expect(unconfirmed.active.isPlaceholder).toBe(true);
    expect(unconfirmed.history.map((h) => h.version)).toEqual([3, 2, 1]);
    expect(k.chadawaRepo.audits.filter((x) => x.action === 'chadawa.config.update')).toHaveLength(
      2,
    );
  });

  it('in prod a placeholder config refuses payment (503 CONFIG_PLACEHOLDER) unless the escape hatch is set; other environments never refuse', () => {
    const repo = new InMemoryChadawaRepository({ enqueueOutbox: () => Promise.resolve() });
    const placeholder = repo.seedConfig(TEST_CONFIG, true);
    const confirmed = { ...placeholder, isPlaceholder: false };
    const env = (extra: Record<string, string>) =>
      ({ ...validateEnv({ APP_ENV: 'dev', NODE_ENV: 'test' }), ...extra }) as never;
    const prod = new ChadawaConfigService(repo, env({ APP_ENV: 'prod' }));
    try {
      prod.assertConfirmed(placeholder);
      expect.unreachable();
    } catch (err) {
      expect((err as { getResponse(): { code: string } }).getResponse().code).toBe(
        'CONFIG_PLACEHOLDER',
      );
      expect((err as { getStatus(): number }).getStatus()).toBe(503);
    }
    expect(() => prod.assertConfirmed(confirmed)).not.toThrow();
    expect(() =>
      new ChadawaConfigService(repo, {
        ...(env({ APP_ENV: 'prod' }) as object),
        BOOKING_PRICING_ALLOW_PLACEHOLDER: true,
      } as never).assertConfirmed(placeholder),
    ).not.toThrow();
    expect(() =>
      new ChadawaConfigService(repo, env({ APP_ENV: 'staging' })).assertConfirmed(placeholder),
    ).not.toThrow();
    expect(() =>
      new ChadawaConfigService(repo, env({})).assertConfirmed(placeholder),
    ).not.toThrow();
  });

  it('a hand-edited row that breaks the schema is refused on read (never prices an offering wrongly)', async () => {
    const k = createChadawaKit();
    k.chadawaRepo.configs[0]!.data = { ...TEST_CONFIG, feeMinPaise: 9_999_999 };
    expect(chadawaConfigDataSchema.safeParse(k.chadawaRepo.configs[0]!.data).success).toBe(false);
    expect(await code(k.config.requireActive())).toBe('VALIDATION_ERROR');
  });

  it('in prod the quote still works on a placeholder (quotes are never refused) but pay is refused before any order exists', async () => {
    const k = createChadawaKit({ config: false });
    k.chadawaRepo.seedConfig(TEST_CONFIG, true);
    const prodConfig = new ChadawaConfigService(k.chadawaRepo, {
      ...(k.env as object),
      APP_ENV: 'prod',
    } as never);
    const { ChadawaService } = await import('./chadawa.service.js');
    const svc = new ChadawaService(
      k.chadawaRepo,
      k.temples,
      prodConfig,
      k.split,
      k.store,
      k.identity.users,
      k.crypto,
      k.clock,
    );
    const { temple, fixed } = await k.bookableTemple();
    const u = k.user();
    const quote = await svc.quote(u, { templeId: temple.id, offeringId: fixed.id });
    expect(await code(svc.pay(u, quote.quoteId))).toBe('CONFIG_PLACEHOLDER');
    expect(k.gateway.orderRequests).toHaveLength(0);
  });
});

describe('offerings admin', () => {
  it('creates fixed and custom offerings, edits the amount model, and audits every write', async () => {
    const k = createChadawaKit();
    const temple = k.temples.seedBookable();
    const fixed = await k.offeringsAdmin.create(
      ADMIN_USER,
      temple.id,
      { slug: 'aarti', name: 'Aarti', amountPaise: 21_000 },
      META,
    );
    expect(fixed).toMatchObject({
      amountPaise: 21_000,
      minPaise: 21_000,
      maxPaise: 21_000,
      isActive: true,
    });
    const custom = await k.offeringsAdmin.create(
      ADMIN_USER,
      temple.id,
      { slug: 'daan', name: 'Daan', minPaise: 10_000, maxPaise: 500_000 },
      META,
    );
    expect(custom).toMatchObject({ amountPaise: null, minPaise: 10_000, maxPaise: 500_000 });
    expect(
      await code(
        k.offeringsAdmin.create(
          ADMIN_USER,
          temple.id,
          { slug: 'aarti', name: 'Again', amountPaise: 100 },
          META,
        ),
      ),
    ).toBe('OFFERING_SLUG_TAKEN');

    // fixed -> custom needs a sane range; custom -> fixed pins min = max = amount
    expect(
      await code(
        k.offeringsAdmin.update(
          ADMIN_USER,
          temple.id,
          fixed.id,
          { amountPaise: null, minPaise: 20_000, maxPaise: 10_000 },
          META,
        ),
      ),
    ).toBe('VALIDATION_ERROR');
    const nowCustom = await k.offeringsAdmin.update(
      ADMIN_USER,
      temple.id,
      fixed.id,
      { amountPaise: null, minPaise: 10_000, maxPaise: 30_000 },
      META,
    );
    expect(nowCustom).toMatchObject({ amountPaise: null, minPaise: 10_000, maxPaise: 30_000 });
    const nowFixed = await k.offeringsAdmin.update(
      ADMIN_USER,
      temple.id,
      custom.id,
      { amountPaise: 51_000 },
      META,
    );
    expect(nowFixed).toMatchObject({ amountPaise: 51_000, minPaise: 51_000, maxPaise: 51_000 });
    expect(
      await code(
        k.offeringsAdmin.update(ADMIN_USER, temple.id, custom.id, { slug: 'aarti' }, META),
      ),
    ).toBe('OFFERING_SLUG_TAKEN');
    // an offering of another temple is not found through this temple's route
    const other = k.temples.seedBookable();
    expect(
      await code(k.offeringsAdmin.update(ADMIN_USER, other.id, custom.id, { name: 'x' }, META)),
    ).toBe('OFFERING_NOT_FOUND');
    expect((await k.offeringsAdmin.list(temple.id)).items).toHaveLength(2);
    expect(k.chadawaRepo.audits.map((a) => a.action)).toEqual(
      expect.arrayContaining(['chadawa.offering.create', 'chadawa.offering.update']),
    );
  });

  it('deleting an offering that was quoted is refused (deactivate instead); an untouched one is deleted', async () => {
    const k = createChadawaKit();
    const { temple, fixed, custom } = await k.bookableTemple();
    await k.chadawa.quote(k.user(), { templeId: temple.id, offeringId: fixed.id });
    expect(await code(k.offeringsAdmin.remove(ADMIN_USER, temple.id, fixed.id, META))).toBe(
      'OFFERING_IN_USE',
    );
    await k.offeringsAdmin.remove(ADMIN_USER, temple.id, custom.id, META);
    expect(k.chadawaRepo.offerings.has(custom.id)).toBe(false);
    expect(await code(k.offeringsAdmin.remove(ADMIN_USER, temple.id, custom.id, META))).toBe(
      'OFFERING_NOT_FOUND',
    );
  });
});

describe('admin chadawa list', () => {
  it('lists newest first with a cursor, filters by temple and status, and shows the money trail without contact details', async () => {
    const k = createChadawaKit();
    const a = await k.bookableTemple();
    const b = await k.bookableTemple();
    for (let i = 0; i < 3; i++) {
      await k.paidAndVerified(k.user(), a.fixed);
      await k.advance(1000);
    }
    await k.pay(k.user(), b.fixed); // created, never paid
    await k.pump();

    const all = await k.adminList.list({ limit: 2 });
    expect(all.items).toHaveLength(2);
    expect(all.nextCursor).not.toBeNull();
    const rest = await k.adminList.list({ limit: 2, cursor: all.nextCursor! });
    expect(rest.items).toHaveLength(2);
    expect(rest.nextCursor).toBeNull();
    const times = [...all.items, ...rest.items].map((x) => x.createdAt);
    expect([...times].sort().reverse()).toEqual(times);

    expect((await k.adminList.list({ limit: 20, temple: b.temple.id })).items).toHaveLength(1);
    expect((await k.adminList.list({ limit: 20, status: 'paid' })).items).toHaveLength(3);
    const row = (await k.adminList.list({ limit: 20, status: 'paid' })).items[0]!;
    expect(row.transfer.amountPaise).toBe(row.offeringPaise);
    expect(row.receipt.available).toBe(true);
    expect(JSON.stringify(row)).not.toMatch(/@|"phone"|"email"|"contact"|"devoteeName"/i);
    expect(await code(k.adminList.get('00000000-0000-4000-8000-000000000000'))).toBe(
      'CHADAWA_NOT_FOUND',
    );
  });
});

describe('TempleOrderEventRegistry', () => {
  const event: TempleOrderEvent = {
    kind: 'payment',
    event: 'captured',
    eventId: 'e1',
    orderId: 'order_1',
    paymentId: 'pay_1',
    status: 'captured',
    amountPaise: 100,
    method: null,
    capturedAt: null,
    errorCode: null,
    errorDescription: null,
  };
  const handler = (
    owner: TempleOrderEventHandler['owner'],
    owns: boolean,
    log: string[],
  ): TempleOrderEventHandler => ({
    owner,
    handle: (e) => {
      log.push(`${owner}:${e.kind}`);
      return Promise.resolve(owns ? { owned: true, note: `by-${owner}` } : { owned: false });
    },
  });

  it('offers an event to handlers in order; the first owner wins; nobody owning it is `unknown_*`', async () => {
    const log: string[] = [];
    const r = new TempleOrderEventRegistry();
    r.register(handler('chadawa', false, log));
    r.register(handler('temple_puja', true, log));
    r.register(handler('temples', true, log));
    expect(await r.dispatch(event)).toBe('by-temple_puja');
    expect(log).toEqual(['chadawa:payment', 'temple_puja:payment']);
    const none = new TempleOrderEventRegistry();
    expect(await none.dispatch(event)).toBe('unknown_order');
    expect(
      await none.dispatch({
        kind: 'transfer',
        event: 'processed',
        eventId: 'e',
        transferId: 't',
        source: null,
        recipient: null,
        amountPaise: null,
        amountReversedPaise: null,
        status: null,
        errorCode: null,
        errorDescription: null,
        reference: null,
      }),
    ).toBe('unknown_transfer');
    expect(
      await none.dispatch({
        kind: 'linked_account',
        event: 'x',
        eventId: 'e',
        productId: null,
        accountId: null,
      }),
    ).toBe('unknown_linked_account');
  });

  it('registers an owner once (a module initialised twice) and propagates a handler error so the webhook retries', async () => {
    const r = new TempleOrderEventRegistry();
    const log: string[] = [];
    r.register(handler('chadawa', true, log));
    r.register(handler('chadawa', true, log));
    expect(r.owners).toEqual(['chadawa']);
    r.register({ owner: 'temples', handle: () => Promise.reject(new Error('db down')) });
    const failing = new TempleOrderEventRegistry();
    failing.register({ owner: 'temples', handle: () => Promise.reject(new Error('db down')) });
    await expect(failing.dispatch(event)).rejects.toThrow('db down');
  });
});
