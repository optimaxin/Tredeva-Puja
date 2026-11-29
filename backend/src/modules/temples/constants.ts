export const TEMPLES_DEFAULT_LIMIT = 20;
export const TEMPLES_MAX_LIMIT = 50;
export const MAX_DOCUMENT_BYTES = 5 * 1024 * 1024;
export const DOCUMENT_URL_TTL_SECONDS = 300;
export const DOCUMENT_UPLOAD_PATH = '/api/v1/admin/temples';
/** Private storage key prefix for trust documents (same private bucket as pandit KYC). */
export const documentKeyPrefix = (templeId: string): string => `temples/${templeId}/`;

/**
 * The onboarding steps (docs/PHASE7_CONTRACT.md, decision 5). A temple can be set `active` only when all are done.
 * `linked_account` is done when the Route linked account is `activated`.
 */
export const ONBOARDING_STEPS = [
  'registration_no',
  'trust_document',
  'bank_verified',
  'video_verified',
  'linked_account',
] as const;
export type OnboardingStep = (typeof ONBOARDING_STEPS)[number];

/** Razorpay `business_type` values a temple/trust can sensibly use (the full list is in Razorpay's Route integration guide). */
export const BUSINESS_TYPES = [
  'trust',
  'society',
  'ngo',
  'educational_institutes',
  'not_yet_registered',
  'public_limited',
  'private_limited',
  'partnership',
  'llp',
  'proprietorship',
  'individual',
] as const;
