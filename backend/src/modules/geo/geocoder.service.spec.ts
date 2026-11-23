import { HttpException } from '@nestjs/common';
import { validateEnv } from '../../config/env.js';
import { geocodeRequestSchema } from './dto/schemas.js';
import { GeocoderService, precisionOf } from './geocoder.service.js';

const KEY = 'v1.public.test-key-do-not-leak';
const input = geocodeRequestSchema.parse({
  line1: '12 MG Road',
  city: 'Pune',
  state: 'Maharashtra',
  pincode: '411001',
});

const item = (over: Record<string, unknown> = {}) => ({
  Title: '18 Mahatma Gandhi Road, Camp, Pune 411001, India',
  PlaceType: 'PointAddress',
  Position: [73.87907, 18.5171],
  MatchScores: { Overall: 0.99 },
  ...over,
});
const ok = (items: unknown[]) =>
  Promise.resolve(new Response(JSON.stringify({ ResultItems: items }), { status: 200 }));

let fetchMock: ReturnType<typeof vi.fn>;
const service = (env: Record<string, string> = { AWS_LOCATION_API_KEY: KEY }) =>
  new GeocoderService(validateEnv(env));

beforeEach(() => {
  fetchMock = vi.fn();
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

describe('precisionOf', () => {
  it.each([
    ['PointAddress', 'address'],
    ['InterpolatedAddress', 'address'],
    ['Street', 'street'],
    ['Intersection', 'street'],
    ['PostalCode', 'area'],
    ['Locality', 'area'],
    [undefined, 'area'],
  ])('%s -> %s', (type, expected) => {
    expect(precisionOf(type)).toBe(expected);
  });
});

describe('GeocoderService', () => {
  it('returns the top match with precision and rounds to 6 decimals', async () => {
    fetchMock.mockReturnValueOnce(ok([item()]));
    const result = await service().geocode(input);
    expect(result).toMatchObject({
      found: true,
      latitude: 18.5171,
      longitude: 73.87907,
      precision: 'address',
      approximate: false,
      confidence: 0.99,
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('sends the address, India filter and IntendedUse=Storage, with the key only in the URL', async () => {
    fetchMock.mockReturnValueOnce(ok([item()]));
    await service({ AWS_LOCATION_API_KEY: KEY, AWS_LOCATION_REGION: 'ap-south-1' }).geocode(input);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toContain('https://places.geo.ap-south-1.amazonaws.com/v2/geocode?key=');
    const body = JSON.parse(init.body as string) as Record<string, unknown>;
    expect(body).toMatchObject({
      QueryText: '12 MG Road, Pune, Maharashtra, 411001',
      MaxResults: 1,
      Filter: { IncludeCountries: ['IND'] },
      IntendedUse: 'Storage',
    });
    expect(init.body as string).not.toContain(KEY);
  });

  it('falls back to the PIN code area when the full address scores too low, flagged approximate', async () => {
    fetchMock
      .mockReturnValueOnce(ok([item({ MatchScores: { Overall: 0.3 } })]))
      .mockReturnValueOnce(ok([item({ PlaceType: 'PostalCode', Position: [73.88648, 18.52048] })]));
    const result = await service().geocode(input);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const second = JSON.parse((fetchMock.mock.calls[1] as [string, RequestInit])[1].body as string);
    expect(second.QueryText).toBe('411001, Pune, Maharashtra');
    expect(result).toMatchObject({
      found: true,
      precision: 'area',
      approximate: true,
      latitude: 18.52048,
    });
  });

  it('falls back when the full address returns nothing, and reports not found if the area fails too', async () => {
    fetchMock.mockReturnValueOnce(ok([])).mockReturnValueOnce(ok([]));
    const result = await service().geocode(input);
    expect(result).toMatchObject({ found: false, latitude: null, longitude: null });
  });

  it('flags a street-level or low-confidence match as approximate', async () => {
    fetchMock.mockReturnValueOnce(
      ok([item({ PlaceType: 'Street', MatchScores: { Overall: 0.6 } })]),
    );
    expect(await service().geocode(input)).toMatchObject({
      precision: 'street',
      approximate: true,
    });
  });

  it('flags a result in a different PIN code as approximate', async () => {
    fetchMock.mockReturnValueOnce(ok([item({ Title: 'Somewhere, Pune 411004, India' })]));
    expect(await service().geocode(input)).toMatchObject({ found: true, approximate: true });
  });

  it('ignores a match outside India', async () => {
    fetchMock
      .mockReturnValueOnce(ok([item({ Position: [-0.1276, 51.5072] })]))
      .mockReturnValueOnce(ok([item({ Position: [-0.1276, 51.5072] })]));
    expect((await service().geocode(input)).found).toBe(false);
  });

  it('caches by normalised query, so a repeat costs no second AWS call', async () => {
    fetchMock.mockReturnValue(ok([item()]));
    const s = service();
    await s.geocode(input);
    await s.geocode({ ...input, line1: '12 MG ROAD' });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('answers 503 GEOCODING_NOT_CONFIGURED without a key and never calls AWS', async () => {
    await expect(service({}).geocode(input)).rejects.toMatchObject({
      status: 503,
      response: { code: 'GEOCODING_NOT_CONFIGURED' },
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each([403, 429, 500, 503])(
    'answers 502 GEOCODING_UNAVAILABLE when AWS returns %i',
    async (status) => {
      fetchMock.mockReturnValueOnce(Promise.resolve(new Response('{}', { status })));
      await expect(service().geocode(input)).rejects.toMatchObject({
        status: 502,
        response: { code: 'GEOCODING_UNAVAILABLE' },
      });
    },
  );

  it('answers 502 on a network error or timeout, and the error never contains the key', async () => {
    fetchMock.mockRejectedValueOnce(new DOMException('timed out', 'TimeoutError'));
    const err = await service()
      .geocode(input)
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(HttpException);
    expect(JSON.stringify((err as HttpException).getResponse())).not.toContain(KEY);
    expect((err as HttpException).getStatus()).toBe(502);
  });

  it('treats an AWS 400 (unusable query) as not found, not as an outage', async () => {
    fetchMock.mockReturnValue(Promise.resolve(new Response('{}', { status: 400 })));
    expect((await service().geocode(input)).found).toBe(false);
  });
});

describe('geocodeRequestSchema', () => {
  it('rejects a bad PIN code and unknown keys, and nulls blank optionals', () => {
    expect(geocodeRequestSchema.safeParse({ ...input, pincode: '012345' }).success).toBe(false);
    expect(geocodeRequestSchema.safeParse({ ...input, extra: 1 }).success).toBe(false);
    expect(geocodeRequestSchema.parse({ ...input, line2: '  ', landmark: null })).toMatchObject({
      line2: null,
      landmark: null,
    });
  });
});
