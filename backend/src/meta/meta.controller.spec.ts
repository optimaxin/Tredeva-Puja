import { describe, expect, it } from 'vitest';
import type { Env } from '../config/env.schema.js';
import { validateEnv } from '../config/env.js';
import { MetaController } from './meta.controller.js';

const env = (extra: Record<string, string> = {}): Env =>
  validateEnv({ NODE_ENV: 'test', APP_ENV: 'dev', ...extra });

describe('GET /meta app version policy', () => {
  it('has no gate by default', () => {
    expect(new MetaController(env()).getMeta().apps).toEqual({
      android: { minVersion: null, storeUrl: null },
      ios: { minVersion: null, storeUrl: null },
    });
  });

  it('serves the configured minimum per platform', () => {
    const apps = new MetaController(
      env({
        MIN_APP_VERSION_ANDROID: '1.2.0',
        APP_STORE_URL_ANDROID: 'https://play.google.com/store/apps/details?id=x',
        MIN_APP_VERSION_IOS: '1.3.1',
      }),
    ).getMeta().apps;
    expect(apps.android).toEqual({
      minVersion: '1.2.0',
      storeUrl: 'https://play.google.com/store/apps/details?id=x',
    });
    expect(apps.ios).toEqual({ minVersion: '1.3.1', storeUrl: null });
  });

  it('rejects a malformed version at boot', () => {
    expect(() => env({ MIN_APP_VERSION_IOS: 'latest' })).toThrow();
  });
});
