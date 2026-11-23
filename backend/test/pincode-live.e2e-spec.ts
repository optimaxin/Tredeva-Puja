import { validateEnv } from '../src/config/env.js';
import type { DbService } from '../src/db/db.module.js';
import { PincodeCache } from '../src/modules/geo/pincode-cache.js';
import { PincodeService } from '../src/modules/geo/pincode.service.js';

/**
 * Opt-in: runs only when AWS_LOCATION_API_KEY is set in the environment (for example
 * `node --env-file=.env`). Calls the REAL India Post public API and the REAL AWS Location
 * service (a few billable geocode calls). No database: the cache is skipped.
 */
const key = process.env.AWS_LOCATION_API_KEY;

describe.skipIf(!key)('PincodeService against the real India Post and AWS APIs', () => {
  const env = validateEnv({
    AWS_LOCATION_API_KEY: key,
    AWS_LOCATION_REGION: process.env.AWS_LOCATION_REGION,
  });
  const service = () => new PincodeService(env, new PincodeCache({ sql: null } as DbService));

  it('India Post: 411001 is Pune, Maharashtra, with Pune localities', async () => {
    const r = await service().lookup('411001');
    expect(r).toMatchObject({ pincode: '411001', state: 'Maharashtra', source: 'indiapost' });
    expect(r.district).toBe('Pune');
    expect(r.places.length).toBeGreaterThan(1);
    expect(r.places).toContain('Pune');
    expect([...r.places].sort((a, b) => a.toLowerCase().localeCompare(b.toLowerCase()))).toEqual(
      r.places,
    );
  }, 20_000);

  it('India Post: 110001 is Delhi', async () => {
    const r = await service().lookup('110001');
    expect(r).toMatchObject({ state: 'Delhi', source: 'indiapost' });
    expect(r.places.length).toBeGreaterThan(0);
  }, 20_000);

  it('India Post: an unassigned PIN is a clean 404 (no AWS fallback)', async () => {
    await expect(service().lookup('999999')).rejects.toMatchObject({ status: 404 });
  }, 20_000);

  it('AWS fallback: 411001 resolves to Maharashtra when India Post is unreachable', async () => {
    const realFetch = globalThis.fetch;
    vi.stubGlobal('fetch', (input: string | URL | Request, init?: RequestInit) =>
      (input instanceof Request ? input.url : String(input)).includes('postalpincode.in')
        ? Promise.reject(new TypeError('blocked for test'))
        : realFetch(input, init),
    );
    try {
      const r = await service().lookup('411001');
      expect(r).toMatchObject({ pincode: '411001', state: 'Maharashtra', source: 'aws' });
      expect(r.places).toContain('Pune');
    } finally {
      vi.unstubAllGlobals();
    }
  }, 20_000);
});
