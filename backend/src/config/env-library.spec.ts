import { validateEnv, EnvValidationError } from './env.js';

const R2 = { R2_ACCOUNT_ID: 'a'.repeat(32), R2_ACCESS_KEY_ID: 'k', R2_SECRET_ACCESS_KEY: 's' };
const FULL = {
  ...R2,
  LIBRARY_BUCKET: 'tredeva-library',
  LIBRARY_CDN_BASE_URL: 'https://cdn.example.com/',
  LIBRARY_SIGNING_SECRET: 's'.repeat(32),
};

describe('library env (slice 8b)', () => {
  it('is entirely optional: nothing set is valid and the defaults apply', () => {
    const env = validateEnv({});
    expect(env.LIBRARY_BUCKET).toBeUndefined();
    expect(env.LIBRARY_PLAYBACK_TTL_SECONDS).toBe(14_400);
    expect(env.LIBRARY_MAX_SOURCE_MB).toBe(4096);
  });

  it('treats an empty string (Render sync:false left blank) as unset', () => {
    const env = validateEnv({
      LIBRARY_BUCKET: '',
      LIBRARY_PLAYBACK_TTL_SECONDS: '',
      LIBRARY_MAX_SOURCE_MB: ' ',
    });
    expect(env.LIBRARY_PLAYBACK_TTL_SECONDS).toBe(14_400);
    expect(env.LIBRARY_MAX_SOURCE_MB).toBe(4096);
  });

  it('accepts a complete configuration', () => {
    const env = validateEnv({
      ...FULL,
      LIBRARY_PLAYBACK_TTL_SECONDS: '600',
      LIBRARY_MAX_SOURCE_MB: '100',
    });
    expect(env).toMatchObject({ LIBRARY_PLAYBACK_TTL_SECONDS: 600, LIBRARY_MAX_SOURCE_MB: 100 });
  });

  it.each(['LIBRARY_BUCKET', 'LIBRARY_CDN_BASE_URL', 'LIBRARY_SIGNING_SECRET'])(
    'once any library variable is set the others (and R2) are required: only %s',
    (only) => {
      const partial = { [only]: (FULL as Record<string, string>)[only] };
      expect(() => validateEnv(partial)).toThrow(EnvValidationError);
      try {
        validateEnv(partial);
      } catch (err) {
        const msg = (err as Error).message;
        for (const k of [
          'LIBRARY_BUCKET',
          'LIBRARY_CDN_BASE_URL',
          'LIBRARY_SIGNING_SECRET',
          'R2_ACCOUNT_ID',
        ]) {
          if (k !== only) expect(msg).toContain(k);
        }
      }
    },
  );

  it('requires the R2 credentials with the library', () => {
    const noAccount: Record<string, string> = { ...FULL };
    delete noAccount.R2_ACCOUNT_ID;
    expect(() => validateEnv(noAccount)).toThrow(/R2_ACCOUNT_ID/);
  });

  it('refuses a short signing secret, a bad bucket, a non-http CDN URL and out-of-range numbers', () => {
    expect(() => validateEnv({ ...FULL, LIBRARY_SIGNING_SECRET: 'short' })).toThrow(/at least 32/);
    expect(() => validateEnv({ ...FULL, LIBRARY_BUCKET: 'Bad_Bucket' })).toThrow(/bucket name/);
    expect(() => validateEnv({ ...FULL, LIBRARY_CDN_BASE_URL: 'ftp://x' })).toThrow(/library CDN/);
    expect(() => validateEnv({ ...FULL, LIBRARY_PLAYBACK_TTL_SECONDS: '10' })).toThrow();
    expect(() => validateEnv({ ...FULL, LIBRARY_MAX_SOURCE_MB: '9999' })).toThrow();
  });
});
