/** Unambiguous characters only (no I, L, O, 0, 1): codes are read aloud and copied by hand. */
export const REFERENCE_CHARSET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export const REFERENCE_PREFIX = 'TP';
export const REFERENCE_RANDOM_LENGTH = 6;
export const REFERENCE_PATTERN = new RegExp(
  `^${REFERENCE_PREFIX}-[${REFERENCE_CHARSET}]{${REFERENCE_RANDOM_LENGTH}}$`,
);

/** 32 random bytes, base64url (43 chars). Only its sha256 is stored. */
export const ACCESS_TOKEN_BYTES = 32;
export const ACCESS_TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

export const TEMP_PASSWORD_LENGTH = 14;
export const MIN_TYPED_PASSWORD_LENGTH = 10;
export const MAX_PASSWORD_LENGTH = 64;

/** Drafts untouched for this long are purge candidates (the purge job is not built yet). */
export const DRAFT_TTL_DAYS = 14;

export const MAX_HIRING_DOCUMENTS_PER_MULTI_KIND = 5;
export const MAX_WEEKLY_WINDOWS = 21;

/** How far (km) a pandit who travels outside their city may say they will go. */
export const MIN_TRAVEL_RADIUS_KM = 1;
export const MAX_TRAVEL_RADIUS_KM = 3000;

/** Documents that must be accepted before an account can be created. */
export const REQUIRED_ACCEPTED_KINDS = ['photo', 'aadhaar', 'pan'] as const;

export const HIRING_DOCUMENT_URL_PATH = '/api/v1/hiring/applications/me/documents';
export const HIRING_TOKEN_HEADER = 'x-hiring-token';
