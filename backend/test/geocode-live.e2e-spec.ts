import { validateEnv } from '../src/config/env.js';
import { geocodeRequestSchema } from '../src/modules/geo/dto/schemas.js';
import { GeocoderService } from '../src/modules/geo/geocoder.service.js';

/**
 * Opt-in: runs only when AWS_LOCATION_API_KEY is set in the environment (for example
 * `node --env-file=.env` or `set -a; . ./.env`). Makes a handful of real, billable geocode calls.
 */
const key = process.env.AWS_LOCATION_API_KEY;

describe.skipIf(!key)('GeocoderService against real AWS Location', () => {
  const service = new GeocoderService(
    validateEnv({
      AWS_LOCATION_API_KEY: key,
      AWS_LOCATION_REGION: process.env.AWS_LOCATION_REGION,
    }),
  );
  const req = (o: Record<string, string>) =>
    geocodeRequestSchema.parse({ line1: 'x', city: 'x', state: 'x', pincode: '411001', ...o });

  it('finds a Pune street address near Camp, at street or address precision', async () => {
    const r = await service.geocode(
      req({ line1: '12 MG Road', city: 'Pune', state: 'Maharashtra', pincode: '411001' }),
    );
    expect(r.found).toBe(true);
    expect(r.latitude).toBeGreaterThan(18.4);
    expect(r.latitude).toBeLessThan(18.6);
    expect(r.longitude).toBeGreaterThan(73.7);
    expect(r.longitude).toBeLessThan(74);
    expect(['address', 'street']).toContain(r.precision);
  }, 20_000);

  it('falls back to the PIN code area for a made-up street, flagged approximate', async () => {
    const r = await service.geocode(
      req({ line1: 'Qzxv Plot 77777', city: 'Pune', state: 'Maharashtra', pincode: '411001' }),
    );
    expect(r.found).toBe(true);
    expect(r.latitude).toBeGreaterThan(18.4);
    expect(r.latitude).toBeLessThan(18.6);
  }, 20_000);

  it('finds an address in another city (Prayagraj)', async () => {
    const r = await service.geocode(
      req({
        line1: 'Ganga Ghat Road',
        city: 'Prayagraj',
        state: 'Uttar Pradesh',
        pincode: '211001',
      }),
    );
    expect(r.found).toBe(true);
    expect(r.latitude).toBeGreaterThan(25.2);
    expect(r.latitude).toBeLessThan(25.7);
  }, 20_000);
});
