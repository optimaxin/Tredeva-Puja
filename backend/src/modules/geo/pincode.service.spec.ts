import { HttpException, Logger } from '@nestjs/common';
import type { Mock } from 'vitest';
import { validateEnv } from '../../config/env.js';
import type { DbService } from '../../db/db.module.js';
import { PincodeCache } from './pincode-cache.js';
import { PincodeService } from './pincode.service.js';

const KEY = 'v1.public.test-key-do-not-leak';
const PIN = '411001';

const office = (name: string, over: Record<string, unknown> = {}) => ({
  Name: name,
  District: 'Pune',
  State: 'Maharashtra',
  Circle: 'Maharashtra',
  Block: 'Pune City',
  ...over,
});
const indiaPostOk = (offices: unknown[]) =>
  new Response(JSON.stringify([{ Status: 'Success', PostOffice: offices }]), { status: 200 });
const indiaPostUnknown = () =>
  new Response(
    JSON.stringify([{ Message: 'No records found', Status: 'Error', PostOffice: null }]),
    { status: 200 },
  );
const awsOk = (addresses: unknown[]) =>
  new Response(JSON.stringify({ ResultItems: addresses.map((Address) => ({ Address })) }), {
    status: 200,
  });

interface Row {
  state: string | null;
  district: string | null;
  places: unknown;
  source: string;
  fetched_at: Date;
}

/** A tagged-template stand-in for postgres.js that understands the two statements the cache runs. */
function fakeSql(opts: { failRead?: boolean; failWrite?: boolean } = {}) {
  const rows = new Map<string, Row>();
  const statements: string[] = [];
  const fn = ((strings: TemplateStringsArray, ...values: unknown[]) => {
    const text = strings.join('?');
    statements.push(text);
    if (/^\s*select/i.test(text)) {
      if (opts.failRead) return Promise.reject(new Error('read boom'));
      const row = rows.get(values[0] as string);
      return Promise.resolve(row ? [row] : []);
    }
    if (opts.failWrite) return Promise.reject(new Error('write boom'));
    const [pin, state, district, places, source] = values as [
      string,
      string | null,
      string | null,
      unknown,
      string,
    ];
    rows.set(pin, { state, district, places, source, fetched_at: new Date() });
    return Promise.resolve([]);
  }) as unknown as { json: (v: unknown) => unknown };
  fn.json = (v) => v;
  return { sql: fn, rows, statements };
}

let fetchMock: Mock<(...args: unknown[]) => Promise<Response>>;
const urls = () => fetchMock.mock.calls.map((c) => String(c[0]));

function build(
  opts: { key?: string | null; sql?: ReturnType<typeof fakeSql> | null } = {},
): PincodeService {
  const key = opts.key === undefined ? KEY : opts.key;
  const env = validateEnv(key ? { AWS_LOCATION_API_KEY: key } : {});
  const db = { sql: opts.sql === undefined ? null : opts.sql?.sql } as unknown as DbService;
  return new PincodeService(env, new PincodeCache(db));
}

const expectHttp = async (promise: Promise<unknown>, status: number, code: string) => {
  const error = await promise.then(
    () => null,
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(HttpException);
  expect((error as HttpException).getStatus()).toBe(status);
  expect((error as HttpException).getResponse()).toMatchObject({ code });
};

beforeEach(() => {
  fetchMock = vi.fn();
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('PincodeService: India Post', () => {
  it('builds state, district and sorted unique places (district appended when missing)', async () => {
    fetchMock.mockResolvedValueOnce(
      indiaPostOk([
        office('Shukrawar Peth'),
        office(' camp '),
        office('Dr.B.A. Chowk'),
        office('Camp'),
        office('C D A (O)'),
      ]),
    );
    const result = await build().lookup(PIN);
    expect(result).toEqual({
      pincode: PIN,
      state: 'Maharashtra',
      district: 'Pune',
      places: ['C D A (O)', 'camp', 'Dr.B.A. Chowk', 'Pune', 'Shukrawar Peth'],
      source: 'indiapost',
    });
    expect(urls()).toEqual([`https://api.postalpincode.in/pincode/${PIN}`]);
  });

  it('does not duplicate the district when a post office has the same name', async () => {
    fetchMock.mockResolvedValueOnce(indiaPostOk([office('Pune'), office('Camp')]));
    expect((await build().lookup(PIN)).places).toEqual(['Camp', 'Pune']);
  });

  it('canonicalises the state, falls back to Circle, and uses null when unknown', async () => {
    fetchMock
      .mockResolvedValueOnce(indiaPostOk([office('A', { State: 'Orissa' })]))
      .mockResolvedValueOnce(indiaPostOk([office('B', { State: null, Circle: 'Delhi' })]))
      .mockResolvedValueOnce(indiaPostOk([office('C', { State: 'Narnia', Circle: 'Narnia' })]));
    expect((await build().lookup('751001')).state).toBe('Odisha');
    expect((await build().lookup('110001')).state).toBe('Delhi');
    expect((await build().lookup('999991')).state).toBeNull();
  });

  it('unknown PIN: 404 PINCODE_NOT_FOUND and no AWS call, nothing cached', async () => {
    const db = fakeSql();
    fetchMock.mockResolvedValueOnce(indiaPostUnknown());
    await expectHttp(build({ sql: db }).lookup('999999'), 404, 'PINCODE_NOT_FOUND');
    expect(urls()).toHaveLength(1);
    expect(urls()[0]).toContain('postalpincode.in');
    expect(db.rows.size).toBe(0);
  });

  it('Success with an empty PostOffice list is also an unknown PIN', async () => {
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify([{ Status: 'Success', PostOffice: [] }]), { status: 200 }),
    );
    await expectHttp(build().lookup(PIN), 404, 'PINCODE_NOT_FOUND');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('sends a 5 s abort signal', async () => {
    fetchMock.mockResolvedValueOnce(indiaPostOk([office('Camp')]));
    await build().lookup(PIN);
    expect((fetchMock.mock.calls[0]?.[1] as RequestInit).signal).toBeInstanceOf(AbortSignal);
  });
});

describe('PincodeService: AWS fallback', () => {
  const awsAddress = (over: Record<string, unknown> = {}) => ({
    PostalCode: PIN,
    Locality: 'Pune',
    Region: { Code: 'MH', Name: 'Maharashtra' },
    SubRegion: { Name: 'Pune' },
    ...over,
  });

  it.each([
    ['network error', () => Promise.reject(new TypeError('fetch failed'))],
    ['timeout', () => Promise.reject(new DOMException('timed out', 'TimeoutError'))],
    ['HTTP 500', () => Promise.resolve(new Response('nope', { status: 500 }))],
    ['HTTP 429', () => Promise.resolve(new Response('slow down', { status: 429 }))],
    ['malformed JSON', () => Promise.resolve(new Response('<html>', { status: 200 }))],
    ['unexpected shape', () => Promise.resolve(new Response('{"a":1}', { status: 200 }))],
    [
      'unexpected status',
      () =>
        Promise.resolve(new Response('[{"Status":"Weird","PostOffice":null}]', { status: 200 })),
    ],
  ])('falls back to AWS when India Post fails (%s)', async (_label, fail) => {
    fetchMock
      .mockImplementationOnce(fail)
      .mockResolvedValueOnce(
        awsOk([
          awsAddress({ District: 'Camp' }),
          awsAddress({ Locality: 'Pune', SubDistrict: 'Haveli' }),
          awsAddress({ PostalCode: '411002', Locality: 'Other' }),
        ]),
      );
    const result = await build().lookup(PIN);
    expect(result).toEqual({
      pincode: PIN,
      state: 'Maharashtra',
      district: 'Pune',
      places: ['Camp', 'Haveli', 'Pune'],
      source: 'aws',
    });
    const [url, init] = fetchMock.mock.calls[1] as [string, RequestInit];
    expect(url).toMatch(/^https:\/\/places\.geo\.[a-z0-9-]+\.amazonaws\.com\/v2\/geocode\?key=/);
    expect(JSON.parse(init.body as string)).toEqual({
      QueryText: PIN,
      MaxResults: 5,
      Filter: { IncludeCountries: ['IND'] },
      Language: 'en',
      IntendedUse: 'Storage',
    });
  });

  it('uses SubRegion for the district and falls back to Address.District', async () => {
    fetchMock
      .mockRejectedValueOnce(new Error('x'))
      .mockResolvedValueOnce(
        awsOk([
          awsAddress({ PostalCode: '400001', District: 'Fort', SubRegion: { Name: 'Mumbai' } }),
        ]),
      )
      .mockRejectedValueOnce(new Error('x'))
      .mockResolvedValueOnce(
        awsOk([awsAddress({ PostalCode: '400002', District: 'Fort', SubRegion: undefined })]),
      );
    expect((await build().lookup('400001')).district).toBe('Mumbai');
    expect((await build().lookup('400002')).district).toBe('Fort');
  });

  it('only accepts results whose PostalCode equals the PIN: otherwise 404', async () => {
    fetchMock
      .mockRejectedValueOnce(new Error('x'))
      .mockResolvedValueOnce(awsOk([awsAddress({ PostalCode: '411002' })]));
    await expectHttp(build().lookup(PIN), 404, 'PINCODE_NOT_FOUND');
  });

  it('AWS with no results (or 400): 404', async () => {
    fetchMock
      .mockRejectedValueOnce(new Error('x'))
      .mockResolvedValueOnce(awsOk([]))
      .mockRejectedValueOnce(new Error('x'))
      .mockResolvedValueOnce(new Response('{}', { status: 400 }));
    await expectHttp(build().lookup(PIN), 404, 'PINCODE_NOT_FOUND');
    await expectHttp(build().lookup('411002'), 404, 'PINCODE_NOT_FOUND');
  });

  it('both failing: 502 PINCODE_LOOKUP_UNAVAILABLE', async () => {
    fetchMock
      .mockRejectedValueOnce(new Error('x'))
      .mockResolvedValueOnce(new Response('oops', { status: 503 }));
    await expectHttp(build().lookup(PIN), 502, 'PINCODE_LOOKUP_UNAVAILABLE');
  });

  it('AWS network failure after India Post failure: 502', async () => {
    fetchMock.mockRejectedValueOnce(new Error('x')).mockRejectedValueOnce(new Error('y'));
    await expectHttp(build().lookup(PIN), 502, 'PINCODE_LOOKUP_UNAVAILABLE');
  });

  it('India Post failing with no AWS key: 502 and no AWS call', async () => {
    fetchMock.mockRejectedValueOnce(new Error('x'));
    await expectHttp(build({ key: null }).lookup(PIN), 502, 'PINCODE_LOOKUP_UNAVAILABLE');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('never returns or logs the key, URL or PIN, even on failures', async () => {
    const logged: string[] = [];
    for (const level of ['log', 'warn', 'error', 'debug', 'verbose'] as const) {
      vi.spyOn(Logger.prototype, level).mockImplementation((...args: unknown[]) => {
        logged.push(args.map(String).join(' '));
      });
    }
    fetchMock
      .mockRejectedValueOnce(new Error(`connect failed https://x/?key=${KEY}`))
      .mockRejectedValueOnce(new Error(`connect failed https://x/?key=${KEY}`));
    const service = build({ sql: fakeSql({ failRead: true, failWrite: true }) });
    await service.lookup(PIN).catch(() => undefined);
    fetchMock.mockRejectedValueOnce(new Error('x')).mockResolvedValueOnce(awsOk([awsAddress()]));
    const ok = await build({ sql: fakeSql({ failWrite: true }) }).lookup(PIN);

    expect(JSON.stringify(ok)).not.toContain(KEY);
    expect(logged.length).toBeGreaterThan(0);
    for (const line of logged) {
      expect(line).not.toContain(KEY);
      expect(line).not.toContain(PIN);
      expect(line).not.toMatch(/https?:/);
    }
  });
});

describe('PincodeService: caching', () => {
  it('writes a successful India Post answer to the database cache', async () => {
    const db = fakeSql();
    fetchMock.mockResolvedValueOnce(indiaPostOk([office('Camp')]));
    await build({ sql: db }).lookup(PIN);
    expect(db.rows.get(PIN)).toMatchObject({
      state: 'Maharashtra',
      district: 'Pune',
      places: ['Camp', 'Pune'],
      source: 'indiapost',
    });
  });

  it('serves a fresh database entry with source "cache" and no network', async () => {
    const db = fakeSql();
    db.rows.set(PIN, {
      state: 'Maharashtra',
      district: 'Pune',
      places: ['Camp', 'Pune'],
      source: 'indiapost',
      fetched_at: new Date(Date.now() - 89 * 24 * 3600 * 1000),
    });
    const result = await build({ sql: db }).lookup(PIN);
    expect(result).toEqual({
      pincode: PIN,
      state: 'Maharashtra',
      district: 'Pune',
      places: ['Camp', 'Pune'],
      source: 'cache',
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('refetches and overwrites an entry older than 90 days', async () => {
    const db = fakeSql();
    db.rows.set(PIN, {
      state: 'Maharashtra',
      district: 'Old',
      places: ['Old'],
      source: 'aws',
      fetched_at: new Date(Date.now() - 91 * 24 * 3600 * 1000),
    });
    fetchMock.mockResolvedValueOnce(indiaPostOk([office('Camp')]));
    const result = await build({ sql: db }).lookup(PIN);
    expect(result).toMatchObject({ source: 'indiapost', district: 'Pune' });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(db.rows.get(PIN)).toMatchObject({ district: 'Pune', source: 'indiapost' });
  });

  it('a cache write failure is ignored', async () => {
    fetchMock.mockResolvedValueOnce(indiaPostOk([office('Camp')]));
    const result = await build({ sql: fakeSql({ failWrite: true }) }).lookup(PIN);
    expect(result.source).toBe('indiapost');
  });

  it('a cache read failure is treated as a miss', async () => {
    fetchMock.mockResolvedValueOnce(indiaPostOk([office('Camp')]));
    const result = await build({ sql: fakeSql({ failRead: true }) }).lookup(PIN);
    expect(result.source).toBe('indiapost');
  });

  it('skips the cache silently without a database (sql null)', async () => {
    fetchMock.mockResolvedValueOnce(indiaPostOk([office('Camp')]));
    await expect(build({ sql: null }).lookup(PIN)).resolves.toMatchObject({ source: 'indiapost' });
  });

  it('ignores malformed cached rows and refetches', async () => {
    const db = fakeSql();
    db.rows.set(PIN, {
      state: 'Maharashtra',
      district: 'Pune',
      places: 'not-an-array',
      source: 'indiapost',
      fetched_at: new Date(),
    });
    fetchMock.mockResolvedValueOnce(indiaPostOk([office('Camp')]));
    expect((await build({ sql: db }).lookup(PIN)).source).toBe('indiapost');
  });

  it('keeps an in-memory copy: the second lookup needs neither network nor database', async () => {
    const db = fakeSql({ failRead: true });
    const service = build({ sql: db });
    fetchMock.mockResolvedValueOnce(indiaPostOk([office('Camp')]));
    await service.lookup(PIN);
    const reads = db.statements.length;
    const again = await service.lookup(PIN);
    expect(again.source).toBe('cache');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(db.statements.length).toBe(reads);
  });

  it('memory entries expire after 1 hour', async () => {
    vi.useFakeTimers();
    const service = build();
    fetchMock
      .mockResolvedValueOnce(indiaPostOk([office('Camp')]))
      .mockResolvedValueOnce(indiaPostOk([office('Camp')]));
    await service.lookup(PIN);
    vi.advanceTimersByTime(59 * 60 * 1000);
    expect((await service.lookup(PIN)).source).toBe('cache');
    vi.advanceTimersByTime(2 * 60 * 1000);
    expect((await service.lookup(PIN)).source).toBe('indiapost');
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('the memory cache holds at most 500 PINs, evicting the least recently used', async () => {
    const service = build();
    fetchMock.mockImplementation(() => Promise.resolve(indiaPostOk([office('Camp')])));
    const pin = (n: number) => String(100000 + n);
    for (let n = 0; n < 500; n++) await service.lookup(pin(n));
    await service.lookup(pin(0)); // touch the oldest: pin(1) is now the least recently used
    expect(fetchMock).toHaveBeenCalledTimes(500);
    await service.lookup(pin(500)); // evicts pin(1)
    expect(fetchMock).toHaveBeenCalledTimes(501);
    await service.lookup(pin(0));
    expect(fetchMock).toHaveBeenCalledTimes(501); // still cached
    await service.lookup(pin(1));
    expect(fetchMock).toHaveBeenCalledTimes(502); // evicted
  });
});
