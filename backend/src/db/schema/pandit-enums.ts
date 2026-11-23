/** Phase 3 domain constants. The SQL check constraints in 0005_pandits.sql mirror these lists. */
export const PANDIT_STATUSES = [
  'pending',
  'documents_submitted',
  'interview_scheduled',
  'trial_puja',
  'approved',
  'rejected',
  'suspended',
  'deactivated',
] as const;
export type PanditStatus = (typeof PANDIT_STATUSES)[number];

export const DOCUMENT_KINDS = [
  'photo',
  'aadhaar',
  'pan',
  'education',
  'experience',
  'other',
] as const;
export type DocumentKind = (typeof DOCUMENT_KINDS)[number];
/** Kinds with exactly one current document each. */
export const SINGLE_DOCUMENT_KINDS = [
  'photo',
  'aadhaar',
  'pan',
] as const satisfies readonly DocumentKind[];
export const MAX_DOCUMENTS_PER_MULTI_KIND = 5;

export const DOCUMENT_REVIEWS = ['uploaded', 'accepted', 'rejected'] as const;
export type DocumentReview = (typeof DOCUMENT_REVIEWS)[number];

export const BANK_STATUSES = ['unverified', 'verified', 'failed'] as const;
export type BankStatus = (typeof BANK_STATUSES)[number];

export const GENDERS = ['male', 'female', 'other'] as const;
export type Gender = (typeof GENDERS)[number];

export const INTERVIEW_OUTCOMES = ['scheduled', 'passed', 'failed', 'no_show'] as const;
export type InterviewOutcome = (typeof INTERVIEW_OUTCOMES)[number];

export const POLICY_KINDS = ['pandit_agreement', 'code_of_conduct', 'privacy'] as const;
export type PolicyKind = (typeof POLICY_KINDS)[number];
