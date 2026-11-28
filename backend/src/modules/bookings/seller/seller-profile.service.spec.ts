import { putSellerSchema } from './seller.dto.js';
import { resolveSeller, sellerFromEnv } from './seller.js';
import { ADMIN_USER, META, TEST_SELLER, createBookingsKit } from '../testing/kit.js';

const BODY = {
  legalName: 'Tredeva Puja Services Pvt Ltd',
  gstin: '29ABCDE1234F1Z5',
  address: '12 Residency Road, Bengaluru 560025',
  state: 'Karnataka',
};

describe('putSellerSchema', () => {
  it('accepts a valid seller, trims, upper-cases the GSTIN and canonicalises the state', () => {
    expect(
      putSellerSchema.parse({
        legalName: '  Tredeva Puja  ',
        gstin: ' 29abcde1234f1z5 ',
        address: ' 12 Residency Road ',
        state: 'orissa',
      }),
    ).toEqual({
      legalName: 'Tredeva Puja',
      gstin: '29ABCDE1234F1Z5',
      address: '12 Residency Road',
      state: 'Odisha',
    });
  });

  it.each([
    ['a GSTIN of the wrong shape', { gstin: '29ABCDE1234F1Z' }],
    ['a GSTIN with a bad 13th character', { gstin: '29ABCDE1234F0Z5' }],
    ['a state that is not one of the 36', { state: 'Atlantis' }],
    ['an empty state', { state: '' }],
    ['a too short legal name', { legalName: 'A' }],
    ['a blank address', { address: '   ' }],
    ['an unknown key', { extra: 1 }],
  ])('refuses %s', (_name, over) => {
    expect(putSellerSchema.safeParse({ ...BODY, ...over }).success).toBe(false);
  });

  it('accepts every one of the 36 states', async () => {
    const { INDIA_STATES } = await import('../../../common/geo/india-states.js');
    expect(INDIA_STATES).toHaveLength(36);
    for (const state of INDIA_STATES) {
      expect(putSellerSchema.parse({ ...BODY, state }).state).toBe(state);
    }
  });
});

describe('resolveSeller', () => {
  const env = {
    SELLER_LEGAL_NAME: 'Env Seller',
    SELLER_GSTIN: '27ABCDE1234F1Z5',
    SELLER_ADDRESS: '2 Env Road',
    SELLER_STATE: 'maharashtra',
  };
  const row = { ...TEST_SELLER, updatedBy: null, updatedAt: new Date() };

  it('prefers the database, then a COMPLETE env fallback, else nobody', () => {
    expect(resolveSeller(row, env)).toMatchObject({ source: 'database', seller: TEST_SELLER });
    expect(resolveSeller(null, env)).toEqual({
      source: 'env',
      seller: {
        legalName: 'Env Seller',
        gstin: '27ABCDE1234F1Z5',
        address: '2 Env Road',
        state: 'Maharashtra',
      },
    });
    expect(resolveSeller(null, { ...env, SELLER_GSTIN: undefined })).toEqual({
      source: 'none',
      seller: null,
    });
    expect(sellerFromEnv({})).toBeNull();
  });
});

describe('SellerProfileService', () => {
  it('starts unconfigured: seller null, sellerConfigured false, source none', async () => {
    const k = createBookingsKit({ seller: false });
    expect(await k.sellers.getSettings()).toEqual({
      seller: null,
      updatedAt: null,
      updatedBy: null,
      sellerConfigured: false,
      source: 'none',
    });
    expect(await k.sellers.isConfigured()).toBe(false);
  });

  it('save then read: the profile, who and when, sellerConfigured true, source database', async () => {
    const k = createBookingsKit({ seller: false });
    k.time.now = new Date('2026-12-02T08:00:00Z');
    const saved = await k.sellers.putSettings(ADMIN_USER, putSellerSchema.parse(BODY), META);
    expect(saved).toEqual({
      seller: BODY,
      updatedAt: '2026-12-02T08:00:00.000Z',
      updatedBy: ADMIN_USER.id,
      sellerConfigured: true,
      source: 'database',
    });
    expect(await k.sellers.getSettings()).toEqual(saved);
    expect(await k.sellers.isConfigured()).toBe(true);
    // A second save replaces the singleton (still one row).
    const next = await k.sellers.putSettings(
      ADMIN_USER,
      putSellerSchema.parse({ ...BODY, state: 'Kerala' }),
      META,
    );
    expect(next.seller?.state).toBe('Kerala');
    expect(k.repo.sellerRow?.state).toBe('Kerala');
  });

  it('sellerConfigured is true with a complete env fallback and no DB profile (source env)', async () => {
    const k = createBookingsKit({
      seller: false,
      env: {
        SELLER_LEGAL_NAME: 'Env Seller',
        SELLER_GSTIN: '27ABCDE1234F1Z5',
        SELLER_ADDRESS: '2 Env Road',
        SELLER_STATE: 'Maharashtra',
      },
    });
    expect(await k.sellers.getSettings()).toMatchObject({
      seller: null,
      sellerConfigured: true,
      source: 'env',
    });
  });

  it('audits in the same write as settings.seller.update, with before and after, and no key starting with "name"', async () => {
    const k = createBookingsKit({ seller: TEST_SELLER });
    await k.sellers.putSettings(ADMIN_USER, putSellerSchema.parse(BODY), META);
    const audit = k.repo.audits.at(-1)!;
    expect(audit).toMatchObject({
      action: 'settings.seller.update',
      targetType: 'seller_profile',
      targetId: '1',
      actorId: ADMIN_USER.id,
      requestId: META.requestId,
      ip: META.ip,
    });
    expect(audit.before).toMatchObject({
      legalName: TEST_SELLER.legalName,
      gstin: TEST_SELLER.gstin,
    });
    expect(audit.after).toMatchObject({ legalName: BODY.legalName, state: 'Karnataka' });
    // The redactor blanks keys that start with "name": the audit rows must still carry the values.
    for (const side of [audit.before, audit.after] as Record<string, unknown>[]) {
      for (const key of Object.keys(side)) expect(key.toLowerCase().startsWith('name')).toBe(false);
      expect(Object.values(side)).not.toContain('[REDACTED]');
    }
  });

  it('a failing audit write leaves the profile untouched (one transaction)', async () => {
    const k = createBookingsKit({ seller: TEST_SELLER });
    k.repo.auditFault = new Error('audit down');
    await expect(
      k.sellers.putSettings(ADMIN_USER, putSellerSchema.parse(BODY), META),
    ).rejects.toThrow('audit down');
    expect(k.repo.sellerRow?.legalName).toBe(TEST_SELLER.legalName);
    expect(k.repo.audits.filter((a) => a.action === 'settings.seller.update')).toHaveLength(0);
  });
});

describe('SELLER_NOT_CONFIGURED gating on paid bookings', () => {
  const code = (err: unknown) => (err as { response?: { code?: string } }).response?.code;
  const rejectsWith = (p: Promise<unknown>, expected: string) =>
    expect(p).rejects.toSatisfy((e: unknown) => code(e) === expected);

  /** Dev-valid env (parsed, so booleans are booleans) flipped to prod: only the gates under test look at APP_ENV. */
  const prod = async (extra: Record<string, string> = {}) => {
    const { validateEnv } = await import('../../../config/env.js');
    return {
      ...validateEnv({ APP_ENV: 'dev', NODE_ENV: 'test', ...extra }),
      APP_ENV: 'prod',
    } as never;
  };

  /** A kit whose env says prod but which still uses the fake provider and the in-memory world. */
  async function prodKit(seller: false | typeof TEST_SELLER, extra: Record<string, string> = {}) {
    const k = createBookingsKit({ seller });
    const { BookingQuoteService } = await import('../booking-quote.service.js');
    return { k, quotes: new BookingQuoteService(k.repo, k.catalog, await prod(extra), k.clock) };
  }

  it('in prod, with config confirmed but no seller anywhere: 503 SELLER_NOT_CONFIGURED', async () => {
    const { k, quotes } = await prodKit(false);
    k.repo.confirmConfigs();
    await rejectsWith(quotes.assertConfigConfirmed(), 'SELLER_NOT_CONFIGURED');
  });

  it('a placeholder config is still CONFIG_PLACEHOLDER first; a confirmed config with a seller passes', async () => {
    const { k, quotes } = await prodKit(TEST_SELLER);
    await rejectsWith(quotes.assertConfigConfirmed(), 'CONFIG_PLACEHOLDER');
    k.repo.confirmConfigs();
    await expect(quotes.assertConfigConfirmed()).resolves.toBeUndefined();
  });

  it('the env fallback counts as a seller', async () => {
    const { k, quotes } = await prodKit(false, {
      SELLER_LEGAL_NAME: 'Env Seller',
      SELLER_GSTIN: '27ABCDE1234F1Z5',
      SELLER_ADDRESS: '2 Env Road',
      SELLER_STATE: 'Maharashtra',
    });
    k.repo.confirmConfigs();
    await expect(quotes.assertConfigConfirmed()).resolves.toBeUndefined();
  });

  it('BOOKING_PRICING_ALLOW_PLACEHOLDER=true is the escape hatch for both gates', async () => {
    const { quotes } = await prodKit(false, { BOOKING_PRICING_ALLOW_PLACEHOLDER: 'true' });
    await expect(quotes.assertConfigConfirmed()).resolves.toBeUndefined();
  });

  it('dev and staging never refuse', async () => {
    const k = createBookingsKit({ seller: false });
    k.repo.confirmConfigs();
    await expect(k.quotes.assertConfigConfirmed()).resolves.toBeUndefined();
  });

  it('end to end: creating a booking AND paying it are refused in prod while the seller is missing, and open once it is set', async () => {
    const base = createBookingsKit({ seller: false });
    const env = await prod();
    const { BookingQuoteService } = await import('../booking-quote.service.js');
    const { BookingsService } = await import('../bookings.service.js');
    const { PaymentsService } = await import('../payments/payments.service.js');
    const quotes = new BookingQuoteService(base.repo, base.catalog, env, base.clock);
    const bookings = new BookingsService(
      base.repo,
      quotes,
      base.slots,
      base.view,
      base.cancellation,
      base.identity.addresses,
      base.identity.familyMembers,
      base.crypto,
      base.clock,
    );
    base.repo.confirmConfigs();
    base.repo.seedPandit({ specializations: ['satyanarayan-katha'] });
    const u = base.user();
    const a = base.address(u.id);
    await rejectsWith(bookings.create(u, base.offlineBody(a.id), {}), 'SELLER_NOT_CONFIGURED');
    expect(base.repo.bookings.size).toBe(0);
    // A booking made while the gate was open, then the seller disappears: paying is refused too.
    base.repo.sellerRow = { ...TEST_SELLER, updatedBy: null, updatedAt: new Date() };
    const detail = await bookings.create(u, base.offlineBody(a.id), {});
    base.repo.sellerRow = null;
    const payments = new PaymentsService(
      base.repo,
      base.provider,
      quotes,
      base.transitions,
      base.slots,
      base.view,
      base.identity.users,
      base.crypto,
      base.clock,
    );
    await rejectsWith(payments.createOrder(u, detail.id), 'SELLER_NOT_CONFIGURED');
    base.repo.sellerRow = { ...TEST_SELLER, updatedBy: null, updatedAt: new Date() };
    await expect(payments.createOrder(u, detail.id)).resolves.toMatchObject({
      amountPaise: 100_000,
    });
  });
});
