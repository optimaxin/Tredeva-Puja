import { randomUUID } from 'node:crypto';
import {
  bookingsListQuerySchema,
  chadawaExportQuerySchema,
  chadawaListQuerySchema,
  createRequestSchema,
  createSlotSchema,
  overviewQuerySchema,
  parseRequestPayload,
  patchOfferingSchema,
  patchSlotSchema,
  rangeQuerySchema,
  slotsQuerySchema,
  timeseriesQuerySchema,
} from './schemas.js';

const bytes = (v: unknown) => Buffer.byteLength(JSON.stringify(v), 'utf8');

describe('request payloads', () => {
  it('the largest legal payload of every kind stays under the 32 KB database cap (Devanagari is 3 bytes a character)', () => {
    const hi = 'अ'.repeat(5000);
    const profile = parseRequestPayload('profile_change', {
      description: 'a'.repeat(5000),
      descriptionHi: hi,
      images: Array.from({ length: 8 }, (_, i) => `https://img.example/${'x'.repeat(470)}${i}.jpg`),
    });
    expect(profile.ok).toBe(true);
    expect(bytes(profile.ok && profile.payload)).toBeLessThan(32_768);
    const offering = parseRequestPayload('offering_create', {
      slug: 'a'.repeat(80),
      name: 'अ'.repeat(200),
      nameHi: 'अ'.repeat(200),
      description: 'अ'.repeat(2000),
      descriptionHi: 'अ'.repeat(2000),
      amountPaise: 100,
    });
    expect(offering.ok).toBe(true);
    expect(bytes(offering.ok && offering.payload)).toBeLessThan(32_768);
    const puja = parseRequestPayload('puja_create', {
      pujaTypeId: randomUUID(),
      pricePaise: 5_000,
      viewingModes: ['live', 'in_person', 'recording'],
      capacity: 100_000,
      description: 'अ'.repeat(2000),
      descriptionHi: 'अ'.repeat(2000),
    });
    expect(puja.ok).toBe(true);
    expect(bytes(puja.ok && puja.payload)).toBeLessThan(32_768);
    // one character more than the maxima is refused before it can reach the database
    expect(parseRequestPayload('profile_change', { description: 'a'.repeat(5001) }).ok).toBe(false);
  });

  it('normalises: trimmed text, an empty string becomes null, defaults applied, and re-parsing the output is stable', () => {
    const r = parseRequestPayload('profile_change', {
      description: '  Old temple  ',
      descriptionHi: '',
    });
    expect(r).toEqual({ ok: true, payload: { description: 'Old temple', descriptionHi: null } });
    if (!r.ok) throw new Error('unreachable');
    expect(parseRequestPayload('profile_change', r.payload)).toEqual(r);
    const puja = parseRequestPayload('puja_create', {
      pujaTypeId: randomUUID(),
      pricePaise: 5_000,
      viewingModes: ['live'],
      capacity: 5,
    });
    expect(puja.ok && puja.payload['isActive']).toBe(true);
    if (!puja.ok) throw new Error('unreachable');
    expect(parseRequestPayload('puja_create', puja.payload)).toEqual(puja);
  });

  it('slot_cancel takes an empty object only; offering amounts follow the admin model (fixed OR custom range)', () => {
    expect(parseRequestPayload('slot_cancel', {}).ok).toBe(true);
    expect(parseRequestPayload('slot_cancel', { reason: 'x' }).ok).toBe(false);
    expect(parseRequestPayload('offering_change_amount', { amountPaise: 50_100 }).ok).toBe(true);
    expect(
      parseRequestPayload('offering_change_amount', {
        amountPaise: null,
        minPaise: 100,
        maxPaise: 200,
      }).ok,
    ).toBe(true);
    expect(
      parseRequestPayload('offering_change_amount', {
        amountPaise: null,
        minPaise: 300,
        maxPaise: 200,
      }).ok,
    ).toBe(false);
    expect(parseRequestPayload('offering_change_amount', { minPaise: 100, maxPaise: 200 }).ok).toBe(
      false,
    );
    expect(parseRequestPayload('offering_change_amount', { amountPaise: 1.5 }).ok).toBe(false);
    expect(parseRequestPayload('offering_change_amount', { amountPaise: 2_000_000_000 }).ok).toBe(
      false,
    );
  });

  it('the temple can never smuggle in commission, bank or status fields', () => {
    for (const evil of [
      { description: 'x', commissionBps: 0 },
      { description: 'x', status: 'active' },
      { description: 'x', legalName: 'Mine' },
      { description: 'x', bankAccount: '123' },
    ]) {
      expect(parseRequestPayload('profile_change', evil).ok).toBe(false);
    }
    expect(
      createRequestSchema.safeParse({
        kind: 'profile_change',
        payload: {},
        reason: 'because',
        templeId: randomUUID(),
      }).success,
    ).toBe(false);
  });
});

describe('queries and bodies', () => {
  it('every query is strict: an unknown key (a temple id!) is rejected', () => {
    for (const [schema, input] of [
      [rangeQuerySchema, { templeId: randomUUID() }],
      [overviewQuerySchema, { temple: 'x' }],
      [timeseriesQuerySchema, { metric: 'puja_gross', templeId: randomUUID() }],
      [chadawaListQuerySchema, { templeId: randomUUID() }],
      [chadawaExportQuerySchema, { templeId: randomUUID() }],
      [bookingsListQuerySchema, { templeId: randomUUID() }],
      [slotsQuerySchema, { templeId: randomUUID() }],
    ] as const) {
      expect(schema.safeParse(input).success).toBe(false);
    }
  });

  it('dates must be real YYYY-MM-DD days; compare and bucket have strict values', () => {
    expect(rangeQuerySchema.safeParse({ from: '2026-12-01', to: '2026-12-31' }).success).toBe(true);
    for (const bad of ['2026-13-01', '2026-02-30', '01-12-2026', '2026-12-1', 'today']) {
      expect(rangeQuerySchema.safeParse({ from: bad }).success).toBe(false);
    }
    expect(overviewQuerySchema.parse({ compare: 'true' }).compare).toBe(true);
    expect(overviewQuerySchema.parse({}).compare).toBe(false);
    expect(overviewQuerySchema.safeParse({ compare: 'yes' }).success).toBe(false);
    expect(timeseriesQuerySchema.parse({ metric: 'chadawa_count' }).bucket).toBe('day');
    expect(
      timeseriesQuerySchema.safeParse({ metric: 'chadawa_count', bucket: 'year' }).success,
    ).toBe(false);
    expect(timeseriesQuerySchema.safeParse({ metric: 'festival_days' }).success).toBe(false);
  });

  it('lists: only paid / refunded offerings can be asked for, limit 1..50, search length capped', () => {
    expect(chadawaListQuerySchema.safeParse({ status: 'created' }).success).toBe(false);
    expect(chadawaListQuerySchema.safeParse({ status: 'failed' }).success).toBe(false);
    expect(chadawaListQuerySchema.parse({ status: 'refunded' }).limit).toBe(20);
    expect(chadawaListQuerySchema.safeParse({ limit: '0' }).success).toBe(false);
    expect(chadawaListQuerySchema.safeParse({ limit: '51' }).success).toBe(false);
    expect(chadawaListQuerySchema.parse({ limit: '50', q: '  asha ' }).q).toBe('asha');
    expect(chadawaListQuerySchema.safeParse({ q: 'x'.repeat(81) }).success).toBe(false);
    expect(bookingsListQuerySchema.safeParse({ status: 'held' }).success).toBe(true); // allowed filter; held rows simply never match
    expect(slotsQuerySchema.safeParse({ status: 'weird' }).success).toBe(false);
  });

  it('the offering patch has no amount; the slot patch cannot cancel; a slot is 24 h at most', () => {
    expect(patchOfferingSchema.safeParse({ amountPaise: 1 }).success).toBe(false);
    expect(patchOfferingSchema.safeParse({}).success).toBe(false);
    expect(patchOfferingSchema.parse({ descriptionHi: '' }).descriptionHi).toBeNull();
    expect(patchSlotSchema.safeParse({ status: 'cancelled' }).success).toBe(false);
    expect(patchSlotSchema.safeParse({ capacity: 0 }).success).toBe(false);
    expect(patchSlotSchema.parse({ recordingUrl: '  ' }).recordingUrl).toBeNull();
    const at = (iso: string) => ({ startsAt: iso, endsAt: iso });
    void at;
    const ok = createSlotSchema.safeParse({
      startsAt: '2026-12-10T05:00:00+05:30',
      endsAt: '2026-12-10T07:00:00+05:30',
      capacity: 10,
    });
    expect(ok.success).toBe(true);
    expect(
      createSlotSchema.safeParse({
        startsAt: '2026-12-10T05:00:00Z',
        endsAt: '2026-12-11T05:00:01Z',
        capacity: 10,
      }).success,
    ).toBe(false);
    expect(
      createSlotSchema.safeParse({
        startsAt: '2026-12-10T05:00:00Z',
        endsAt: '2026-12-10T04:00:00Z',
        capacity: 10,
      }).success,
    ).toBe(false);
    expect(
      createSlotSchema.safeParse({
        startsAt: '2026-12-10T05:00:00',
        endsAt: '2026-12-10T06:00:00',
        capacity: 10,
      }).success,
    ).toBe(false); // an offset is required
    expect(
      createSlotSchema.safeParse({
        startsAt: '2026-12-10T05:00:00Z',
        endsAt: '2026-12-10T06:00:00Z',
        capacity: 10,
        streamUrl: 'x',
      }).success,
    ).toBe(false);
  });
});
