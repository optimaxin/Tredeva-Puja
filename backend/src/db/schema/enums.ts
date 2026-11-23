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

export const LOCALES = ['en', 'hi'] as const;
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
