import { placeholderPricingData, placeholderRefundPolicyData } from './testing/fixtures.js';
import { ADMIN_USER, META, createBookingsKit } from './testing/kit.js';

const code = (err: unknown) => (err as { response?: { code?: string } }).response?.code;
const rejectsWith = (p: Promise<unknown>, expected: string) =>
  expect(p).rejects.toSatisfy((e: unknown) => code(e) === expected);

describe('PricingAdminService', () => {
  describe('pricing config', () => {
    it('serves the active version with its placeholder flag', async () => {
      const k = createBookingsKit();
      const res = await k.pricing.getConfig();
      expect(res.active).toMatchObject({ version: 1, isActive: true, isPlaceholder: true });
      expect(res.active.data.gstBps).toBe(1800);
      expect(res.history).toHaveLength(1);
    });

    it('every save is a NEW version; it stays a placeholder unless the admin ticks "confirmed by business"', async () => {
      const k = createBookingsKit();
      const data = placeholderPricingData();
      data.tiers[1]!.premiumBps = 3000;
      const unconfirmed = await k.pricing.putConfig(
        ADMIN_USER,
        { data, confirmedByBusiness: false, note: 'draft numbers' },
        META,
      );
      expect(unconfirmed.active).toMatchObject({
        version: 2,
        isPlaceholder: true,
        note: 'draft numbers',
      });
      expect(unconfirmed.history.map((h) => [h.version, h.isActive])).toEqual([
        [2, true],
        [1, false],
      ]);
      const confirmed = await k.pricing.putConfig(
        ADMIN_USER,
        { data, confirmedByBusiness: true },
        META,
      );
      expect(confirmed.active).toMatchObject({ version: 3, isPlaceholder: false });
      // The old version is untouched: existing bookings keep the config that priced them.
      expect(k.repo.pricingVersions.find((v) => v.version === 1)?.data.tiers[1]?.premiumBps).toBe(
        2000,
      );
      expect(k.repo.pricingVersions.filter((v) => v.isActive)).toHaveLength(1);
    });

    it('a new version prices new quotes but never changes an existing booking', async () => {
      const k = createBookingsKit();
      const { u, a, detail } = await k.booked();
      const data = placeholderPricingData();
      data.tiers[1]!.premiumBps = 5000;
      await k.pricing.putConfig(ADMIN_USER, { data, confirmedByBusiness: true }, META);
      const fresh = await k.bookings.quote(u, k.offlineBody(a.id, { tier: 'senior' }));
      expect(fresh).toMatchObject({ totalPaise: 177_000, configVersion: 2 });
      expect((await k.bookings.get(u, detail.id)).quote).toMatchObject({
        totalPaise: 118_000,
        configVersion: 1,
      });
    });

    it('audits the change with before and after (redacted like every admin audit row)', async () => {
      const k = createBookingsKit();
      await k.pricing.putConfig(
        ADMIN_USER,
        { data: placeholderPricingData(), confirmedByBusiness: true },
        META,
      );
      expect(k.repo.audits.at(-1)).toMatchObject({
        action: 'pricing.config.update',
        targetType: 'pricing_config',
        targetId: '2',
        actorId: ADMIN_USER.id,
        requestId: 'req-1',
        before: { version: 1, isPlaceholder: true },
        after: { version: 2, isPlaceholder: false },
      });
    });

    it('does not activate a version when its audit row cannot be written', async () => {
      const k = createBookingsKit();
      k.repo.auditFault = new Error('audit down');
      await expect(
        k.pricing.putConfig(
          ADMIN_USER,
          { data: placeholderPricingData(), confirmedByBusiness: true },
          META,
        ),
      ).rejects.toThrow('audit down');
      expect(k.repo.pricingVersions).toHaveLength(1);
      expect((await k.pricing.getConfig()).active.version).toBe(1);
    });
  });

  describe('refund policy', () => {
    it('saves a new version and drives refund previews', async () => {
      const k = createBookingsKit();
      const policy = placeholderRefundPolicyData();
      policy.beforeAssignmentBps = 9000;
      const res = await k.pricing.putRefundPolicy(
        ADMIN_USER,
        { data: policy, confirmedByBusiness: true },
        META,
      );
      expect(res.active).toMatchObject({ version: 2, isPlaceholder: false });
      expect(k.repo.audits.at(-1)).toMatchObject({ action: 'pricing.refund_policy.update' });
      const { u, detail } = await k.booked();
      await k.pay(u, detail.id);
      expect((await k.bookings.cancelPreview(u, detail.id)).refundPreview).toMatchObject({
        percentBps: 9000,
        amountPaise: 106_200,
        policyVersion: 2,
      });
    });

    it('a policy edit never changes the refund already computed for a cancellation', async () => {
      const k = createBookingsKit();
      const { u, detail } = await k.booked();
      await k.pay(u, detail.id);
      const cancelled = await k.bookings.cancel(u, detail.id, { reason: 'x' }, {});
      await k.pricing.putRefundPolicy(
        ADMIN_USER,
        {
          data: { ...placeholderRefundPolicyData(), beforeAssignmentBps: 5000 },
          confirmedByBusiness: true,
        },
        META,
      );
      // The refund row stores the decision and its policy version: the later 50 % policy changes nothing.
      const [refund] = await k.repo.listRefunds(detail.id);
      expect(refund).toMatchObject({
        amountPaise: 118_000,
        policySnapshot: { amountPaise: 118_000, policyVersion: 1, percentBps: 10_000 },
      });
      expect(cancelled.refundPreview.amountPaise).toBe(118_000);
    });
  });

  describe('city bands', () => {
    it('creates, lists, updates and deletes, auditing every write', async () => {
      const k = createBookingsKit();
      const created = await k.pricing.createCityBand(
        ADMIN_USER,
        { matchType: 'pincode_prefix', matchValue: '560', band: 'A', multiplierBps: 11_000 },
        META,
      );
      expect(created).toMatchObject({
        matchType: 'pincode_prefix',
        matchValue: '560',
        band: 'A',
        active: true,
      });
      expect((await k.pricing.listCityBands()).items).toHaveLength(2); // + the seeded default
      const updated = await k.pricing.updateCityBand(
        ADMIN_USER,
        created.id,
        { multiplierBps: 12_000 },
        META,
      );
      expect(updated.multiplierBps).toBe(12_000);
      await k.pricing.deleteCityBand(ADMIN_USER, created.id, META);
      expect((await k.pricing.listCityBands()).items).toHaveLength(1);
      expect(k.repo.audits.map((a) => a.action)).toEqual([
        'pricing.city_band.create',
        'pricing.city_band.update',
        'pricing.city_band.delete',
      ]);
    });

    it('prices the band into new quotes; city matches are case-insensitive', async () => {
      const k = createBookingsKit();
      const u = k.user();
      const a = k.address(u.id);
      await k.pricing.createCityBand(
        ADMIN_USER,
        { matchType: 'city', matchValue: ' BENGALURU ', band: 'A', multiplierBps: 12_500 },
        META,
      );
      const q = await k.bookings.quote(u, k.offlineBody(a.id));
      expect(q.totalPaise).toBe(147_500);
      expect(q.flags).toEqual([]);
    });

    it('rejects duplicates, answers 404s', async () => {
      const k = createBookingsKit();
      const band = {
        matchType: 'city',
        matchValue: 'Pune',
        band: 'B',
        multiplierBps: 10_500,
      } as const;
      await k.pricing.createCityBand(ADMIN_USER, band, META);
      await rejectsWith(
        k.pricing.createCityBand(ADMIN_USER, { ...band, matchValue: ' pune' }, META),
        'CITY_BAND_EXISTS',
      );
      await rejectsWith(
        k.pricing.createCityBand(
          ADMIN_USER,
          { matchType: 'default', matchValue: '*', band: 'C', multiplierBps: 10_000 },
          META,
        ),
        'CITY_BAND_EXISTS',
      );
      const nope = '00000000-0000-4000-8000-00000000dead';
      await rejectsWith(
        k.pricing.updateCityBand(ADMIN_USER, nope, { active: false }, META),
        'CITY_BAND_NOT_FOUND',
      );
      await rejectsWith(k.pricing.deleteCityBand(ADMIN_USER, nope, META), 'CITY_BAND_NOT_FOUND');
    });
  });

  describe('festival surges', () => {
    const surge = {
      name: 'Diwali',
      startsOn: '2026-12-03',
      endsOn: '2026-12-04',
      multiplierBps: 12_000,
      pujaTypeId: null,
      categoryId: null,
    };

    it('creates, updates, deletes and audits with the title (names are redacted in audit rows)', async () => {
      const k = createBookingsKit();
      const created = await k.pricing.createSurge(ADMIN_USER, surge, META);
      expect(created).toMatchObject({ name: 'Diwali', active: true });
      const updated = await k.pricing.updateSurge(
        ADMIN_USER,
        created.id,
        { multiplierBps: 13_000 },
        META,
      );
      expect(updated.multiplierBps).toBe(13_000);
      expect(k.repo.audits.at(-1)).toMatchObject({
        action: 'pricing.festival_surge.update',
        before: { title: 'Diwali', multiplierBps: 12_000 },
        after: { title: 'Diwali', multiplierBps: 13_000 },
      });
      await k.pricing.deleteSurge(ADMIN_USER, created.id, META);
      expect((await k.pricing.listSurges()).items).toEqual([]);
    });

    it('feeds the pricing engine and can be switched off', async () => {
      const k = createBookingsKit();
      const u = k.user();
      const a = k.address(u.id);
      const created = await k.pricing.createSurge(ADMIN_USER, surge, META);
      expect((await k.bookings.quote(u, k.offlineBody(a.id) as never)).totalPaise).toBe(141_600);
      await k.pricing.updateSurge(ADMIN_USER, created.id, { active: false }, META);
      expect((await k.bookings.quote(u, k.offlineBody(a.id) as never)).totalPaise).toBe(118_000);
    });

    it('validates edits that make the window inconsistent and answers 404s', async () => {
      const k = createBookingsKit();
      const created = await k.pricing.createSurge(ADMIN_USER, surge, META);
      await rejectsWith(
        k.pricing.updateSurge(ADMIN_USER, created.id, { endsOn: '2026-12-01' }, META),
        'VALIDATION_ERROR',
      );
      await rejectsWith(
        k.pricing.updateSurge(
          ADMIN_USER,
          created.id,
          {
            pujaTypeId: '11111111-1111-4111-8111-111111111111',
            categoryId: '22222222-2222-4222-8222-222222222222',
          },
          META,
        ),
        'VALIDATION_ERROR',
      );
      const nope = '00000000-0000-4000-8000-00000000dead';
      await rejectsWith(
        k.pricing.updateSurge(ADMIN_USER, nope, { active: false }, META),
        'FESTIVAL_SURGE_NOT_FOUND',
      );
      await rejectsWith(k.pricing.deleteSurge(ADMIN_USER, nope, META), 'FESTIVAL_SURGE_NOT_FOUND');
    });
  });
});
