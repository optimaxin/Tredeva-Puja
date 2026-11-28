import { AwsRoutesEtaProvider, HaversineEtaProvider, parseRoutes } from './eta.js';
import { haversineM } from './geo-math.js';

const A = { lat: 12.9716, lng: 77.5946 };
const B = { lat: 12.9916, lng: 77.5946 };

describe('haversine', () => {
  it('is ~2.2 km for 0.02 degrees of latitude', () => {
    expect(haversineM(A, B)).toBeGreaterThan(2200);
    expect(haversineM(A, B)).toBeLessThan(2250);
    expect(haversineM(A, A)).toBe(0);
  });
});

describe('HaversineEtaProvider', () => {
  it('is distance x 1.35 / 22 km/h with a one minute floor', async () => {
    const p = new HaversineEtaProvider();
    expect(await p.estimate(A, B)).toEqual({ etaMinutes: 8, distanceKm: 3, source: 'haversine' });
    expect((await p.estimate(A, A)).etaMinutes).toBe(1);
  });
});

describe('AwsRoutesEtaProvider', () => {
  const ok = (body: unknown) => (() => Promise.resolve(new Response(JSON.stringify(body), { status: 200 }))) as typeof fetch;

  it('reads the route summary (metres, seconds)', async () => {
    const p = new AwsRoutesEtaProvider('k', 'ap-south-1', ok({ Routes: [{ Summary: { Distance: 3200, Duration: 540 } }] }));
    expect(await p.estimate(A, B)).toEqual({ etaMinutes: 9, distanceKm: 3.2, source: 'routes' });
  });

  it('sums the legs when there is no route summary', () => {
    const body = { Routes: [{ Legs: [{ VehicleLegDetails: { Summary: { Overview: { Distance: 1000, Duration: 120 } } } }, { VehicleLegDetails: { Summary: { Overview: { Distance: 500, Duration: 60 } } } }] }] };
    expect(parseRoutes(body)).toEqual({ meters: 1500, seconds: 180 });
  });

  it('sends the key as a query parameter, origin / destination as [lng, lat], and never the coordinates elsewhere', async () => {
    const seen: { url: string; body: string }[] = [];
    const fetcher = ((url: string, init: { body: string }) => {
      seen.push({ url, body: init.body });
      return Promise.resolve(new Response(JSON.stringify({ Routes: [{ Summary: { Distance: 1, Duration: 60 } }] })));
    }) as unknown as typeof fetch;
    await new AwsRoutesEtaProvider('secret', 'ap-south-1', fetcher).estimate(A, B);
    expect(seen[0]!.url).toBe('https://routes.geo.ap-south-1.amazonaws.com/v2/routes?key=secret');
    expect(JSON.parse(seen[0]!.body)).toMatchObject({ Origin: [A.lng, A.lat], Destination: [B.lng, B.lat], TravelMode: 'Car' });
  });

  it.each([
    ['an HTTP error', (() => Promise.resolve(new Response('no', { status: 500 })))],
    ['a network error', (() => Promise.reject(new Error('down')))],
    ['an unusable body', ok({ Routes: [] })],
    ['non JSON', (() => Promise.resolve(new Response('<html>')))],
  ])('throws on %s (the caller falls back to haversine)', async (_n, fetcher) => {
    await expect(new AwsRoutesEtaProvider('k', 'ap-south-1', fetcher).estimate(A, B)).rejects.toThrow();
  });
});
