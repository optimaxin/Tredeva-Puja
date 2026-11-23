/**
 * Fixed lists used until the Phase 4 catalog exists (Phase 4 migrates specializations to
 * `puja_types` ids). Mirrored by frontend/src/lib/pandit-constants.ts: keep both in sync.
 */
export const SPECIALIZATIONS = [
  'satyanarayan-katha',
  'griha-pravesh',
  'vastu-shanti',
  'navagraha-shanti',
  'rudrabhishek',
  'maha-mrityunjaya-jaap',
  'ganesh-puja',
  'lakshmi-puja',
  'durga-puja',
  'hanuman-puja',
  'kaal-sarp-dosh',
  'mangal-dosh',
  'pitru-paksha-shraddh',
  'vivah',
  'namkaran',
  'mundan',
  'upanayan',
  'bhoomi-pujan',
  'vahan-puja',
  'office-shop-puja',
  'sundarkand-path',
  'ramayan-path',
  'bhagwat-katha',
  'havan',
  'akhand-jaap',
] as const;
export type Specialization = (typeof SPECIALIZATIONS)[number];

/** ISO 639-1 codes (Sanskrit included: it is a working language for rituals). */
export const LANGUAGES = [
  'hi',
  'en',
  'sa',
  'mr',
  'gu',
  'bn',
  'ta',
  'te',
  'kn',
  'ml',
  'pa',
  'or',
  'as',
  'ne',
] as const;
export type LanguageCode = (typeof LANGUAGES)[number];

export const MAX_EDUCATION_ENTRIES = 10;
export const MAX_SPECIALIZATIONS = 30;
export const MAX_LANGUAGES = 10;

export const MAX_DOCUMENT_BYTES = 5 * 1024 * 1024;
export const DOCUMENT_URL_TTL_SECONDS = 300;

export const MAX_QUIZ_ATTEMPTS = 10;
export const MAX_WEEKLY_WINDOWS_PER_DAY = 3;
export const MAX_BLOCKED_DATES = 120;
export const MIN_PANDIT_AGE = 18;
export const MAX_PANDIT_AGE = 90;
