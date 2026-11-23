/** Hiring domain constants. The SQL check constraints in 0007_hiring.sql mirror these lists. */
export const HIRING_STATUSES = [
  'draft',
  'submitted',
  'changes_requested',
  'interview_scheduled',
  'passed',
  'rejected',
  'account_created',
] as const;
export type HiringStatus = (typeof HIRING_STATUSES)[number];

/** Statuses in which the applicant may edit and upload. */
export const HIRING_EDITABLE_STATUSES = ['draft', 'changes_requested'] as const;

/** Statuses that hold an identity (PAN / Aadhaar hash) exclusively. */
export const HIRING_IDENTITY_HOLDING_STATUSES = [
  'submitted',
  'changes_requested',
  'interview_scheduled',
  'passed',
  'account_created',
] as const satisfies readonly HiringStatus[];
