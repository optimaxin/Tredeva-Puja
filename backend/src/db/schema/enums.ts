/** Shared domain constants. The SQL check constraints in 0001_identity.sql mirror these lists. */
export const ROLES = [
  'customer',
  'pandit',
  'admin',
  'super_admin',
  'temple_admin',
  'staff',
] as const;
export type Role = (typeof ROLES)[number];

/** en/hi are complete; te/ta/bn/mr/gu (Phase 12c) are stored so a user can pick them, copy falls back to English. */
export const LOCALES = ['en', 'hi', 'te', 'ta', 'bn', 'mr', 'gu'] as const;
export type Locale = (typeof LOCALES)[number];

export const FAMILY_RELATIONS = [
  'self',
  'spouse',
  'father',
  'mother',
  'son',
  'daughter',
  'brother',
  'sister',
  'grandparent',
  'other',
] as const;
export type FamilyRelation = (typeof FAMILY_RELATIONS)[number];
