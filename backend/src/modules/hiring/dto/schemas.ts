import { z } from 'zod';
import { INDIA_STATES } from '../../../common/geo/india-states.js';
import { HIRING_STATUSES } from '../../../db/schema/hiring-enums.js';
import { DOCUMENT_KINDS, DOCUMENT_REVIEWS, GENDERS } from '../../../db/schema/pandit-enums.js';
import { LANGUAGES, MAX_SPECIALIZATIONS, SPECIALIZATIONS } from '../../pandits/constants.js';
import {
  applicationFields,
  documentSummarySchema,
  iso,
  nonEmpty,
  uniqueStrings,
  weeklyWindowsSchema,
} from '../../pandits/dto/schemas.js';
import { ADMIN_TRANSITION_ACTIONS } from '../hiring-state-machine.js';
import { MAX_PASSWORD_LENGTH, MIN_TYPED_PASSWORD_LENGTH } from '../constants.js';

export { idParamSchema, documentKindParamSchema } from '../../pandits/dto/schemas.js';

// ----------------------------------------------------------------- public

export const createDraftSchema = z.strictObject({
  turnstileToken: z.string().max(2048).optional(),
  /** Honeypot: real people never see this field, bots fill it. Must be empty. */
  website: z.string().max(200).optional(),
});
export type CreateDraftInput = z.output<typeof createDraftSchema>;

/**
 * An Indian mobile (10 digits starting 6-9, optional +91 / 0 prefix) or any E.164 number.
 * Always normalised to E.164.
 */
export const phoneInput = z
  .string()
  .trim()
  .transform((v) => v.replace(/[\s-]/g, ''))
  .pipe(
    z
      .string()
      .regex(/^(?:\+91|91|0)?[6-9]\d{9}$|^\+[1-9]\d{7,14}$/, 'must be a valid phone number'),
  )
  .transform((v) => {
    const indian = /^(?:\+91|91|0)?([6-9]\d{9})$/.exec(v);
    return indian ? `+91${indian[1]}` : v;
  });

const hiringFields = {
  fullName: applicationFields.fullName,
  phone: phoneInput,
  email: z.string().trim().toLowerCase().pipe(z.email().max(254)).nullable(),
  city: nonEmpty(80),
  state: z.enum(INDIA_STATES),
  dateOfBirth: applicationFields.dateOfBirth,
  gender: z.enum(GENDERS),
  bio: applicationFields.bio,
  education: applicationFields.education,
  experienceYears: applicationFields.experienceYears,
  specializations: uniqueStrings(z.enum(SPECIALIZATIONS), MAX_SPECIALIZATIONS),
  languages: applicationFields.languages,
  serviceLocation: applicationFields.serviceLocation,
  serviceRadiusKm: applicationFields.serviceRadiusKm,
  serviceAddressText: applicationFields.serviceAddressText,
  weeklyAvailability: weeklyWindowsSchema,
  panNumber: applicationFields.panNumber,
  aadhaarNumber: applicationFields.aadhaarNumber,
  /** The DPDP consent: only `true` is accepted (and stored with a timestamp and the IP). */
  consent: z.literal(true),
};

export const patchHiringSchema = z
  .strictObject(hiringFields)
  .partial()
  .refine((v) => Object.keys(v).length > 0, { message: 'At least one field is required' })
  .refine(
    (v) =>
      (v.serviceLocation === undefined) === (v.serviceRadiusKm === undefined) &&
      (v.serviceLocation === null) === (v.serviceRadiusKm === null),
    {
      message: 'serviceLocation and serviceRadiusKm must be provided together',
      path: ['serviceLocation'],
    },
  );
export type PatchHiringInput = z.output<typeof patchHiringSchema>;

export { replaceDocumentQuerySchema } from '../../pandits/dto/schemas.js';

export const statusQuerySchema = z.object({
  reference: z.string().trim().min(1).max(20),
  token: z.string().trim().min(1).max(100).optional(),
});
export type StatusQuery = z.output<typeof statusQuerySchema>;

// ------------------------------------------------------------------- admin

export const listHiringQuerySchema = z.object({
  status: z.enum(HIRING_STATUSES).optional(),
  q: z.string().trim().min(1).max(100).optional(),
  cursor: z.string().max(1024).optional(),
  limit: z.string().max(10).optional(),
});
export type ListHiringQuery = z.output<typeof listHiringQuerySchema>;

export const hiringTransitionSchema = z
  .strictObject({
    action: z.enum(ADMIN_TRANSITION_ACTIONS),
    note: z.string().trim().min(1).max(1000).optional(),
    scheduledAt: z.iso.datetime().optional(),
    meetUrl: z
      .url()
      .max(500)
      .refine((u) => u.startsWith('https://'), 'must be an https URL')
      .optional(),
  })
  .refine((v) => v.action !== 'schedule_interview' || (v.scheduledAt && v.meetUrl), {
    message: 'scheduledAt and meetUrl are required to schedule an interview',
    path: ['scheduledAt'],
  });
export type HiringTransitionBody = z.output<typeof hiringTransitionSchema>;

/** A typed temporary password needs length plus a letter and a digit (it is still temporary). */
export const temporaryPasswordSchema = z
  .string()
  .min(MIN_TYPED_PASSWORD_LENGTH)
  .max(MAX_PASSWORD_LENGTH)
  .refine((v) => /[A-Za-z]/.test(v) && /\d/.test(v), 'must contain a letter and a digit')
  .refine((v) => v === v.trim(), 'must not start or end with a space');

export const createAccountSchema = z.strictObject({
  loginEmail: z.string().trim().toLowerCase().pipe(z.email().max(254)),
  temporaryPassword: temporaryPasswordSchema.optional(),
});
export type CreateAccountBody = z.output<typeof createAccountSchema>;

export const resetPasswordSchema = z.strictObject({
  temporaryPassword: temporaryPasswordSchema.optional(),
});
export type ResetPasswordBody = z.output<typeof resetPasswordSchema>;

export const reviewHiringDocumentSchema = z.strictObject({
  review: z.enum(['accepted', 'rejected']),
  note: z.string().trim().min(1).max(300).optional(),
});
export type ReviewHiringDocumentInput = z.output<typeof reviewHiringDocumentSchema>;

export const adminDocParamsSchema = z.object({ id: z.uuid(), docId: z.uuid() });

// --------------------------------------------------------------- responses

export const hiringApplicationSchema = z.object({
  id: z.uuid(),
  referenceCode: z.string(),
  status: z.enum(HIRING_STATUSES),
  fullName: z.string().nullable(),
  phone: z.string().nullable(),
  email: z.string().nullable(),
  city: z.string().nullable(),
  state: z.string().nullable(),
  dateOfBirth: z.string().nullable(),
  gender: z.enum(GENDERS).nullable(),
  bio: z.string().nullable(),
  education: z.array(z.object({ degree: z.string(), institution: z.string(), year: z.number() })),
  experienceYears: z.number().int().nullable(),
  specializations: z.array(z.string()),
  languages: z.array(z.enum(LANGUAGES)),
  serviceLocation: z.object({ latitude: z.number(), longitude: z.number() }).nullable(),
  serviceRadiusKm: z.number().int().nullable(),
  serviceAddressText: z.string().nullable(),
  weeklyAvailability: z.array(
    z.object({ weekday: z.number().int(), start: z.string(), end: z.string() }),
  ),
  panLast4: z.string().nullable(),
  aadhaarProvided: z.boolean(),
  consentAcceptedAt: iso.nullable(),
  documents: z.array(documentSummarySchema),
  reviewNote: z.string().nullable(),
  interview: z.object({ scheduledAt: iso, meetUrl: z.string() }).nullable(),
  checklist: z.object({ complete: z.boolean(), missing: z.array(z.string()) }),
  submittedAt: iso.nullable(),
  createdAt: iso,
});
export type HiringApplicationView = z.infer<typeof hiringApplicationSchema>;

export const draftCreatedSchema = z.object({
  id: z.uuid(),
  referenceCode: z.string(),
  accessToken: z.string(),
});

export const publicStatusSchema = z.object({
  status: z.enum(HIRING_STATUSES),
  reviewNote: z.string().nullable(),
  interview: z.object({ scheduledAt: iso, meetUrl: z.string() }).nullable(),
});

export const hiringEventSchema = z.object({
  id: z.uuid(),
  fromStatus: z.enum(HIRING_STATUSES).nullable(),
  toStatus: z.enum(HIRING_STATUSES),
  action: z.string(),
  note: z.string().nullable(),
  actorUserId: z.uuid().nullable(),
  createdAt: iso,
});

export const hiringInterviewSchema = z.object({
  id: z.uuid(),
  scheduledAt: iso,
  meetUrl: z.string(),
  outcome: z.enum(['scheduled', 'passed', 'failed', 'no_show']),
  note: z.string().nullable(),
  createdAt: iso,
});

export const adminHiringRowSchema = z.object({
  id: z.uuid(),
  referenceCode: z.string(),
  fullName: z.string().nullable(),
  status: z.enum(HIRING_STATUSES),
  city: z.string().nullable(),
  state: z.string().nullable(),
  specializations: z.array(z.string()),
  languages: z.array(z.string()),
  submittedAt: iso.nullable(),
  createdAt: iso,
  documentsAccepted: z.number().int(),
  documentsTotal: z.number().int(),
});
export type AdminHiringRow = z.infer<typeof adminHiringRowSchema>;

export const adminHiringPageSchema = z.object({
  items: z.array(adminHiringRowSchema),
  nextCursor: z.string().nullable(),
});

export const adminHiringDetailSchema = hiringApplicationSchema.extend({
  /** Masked: the full values are never returned to the admin UI. */
  phone: z.string().nullable(),
  email: z.string().nullable(),
  events: z.array(hiringEventSchema),
  interviews: z.array(hiringInterviewSchema),
  aadhaarDuplicate: z.boolean(),
  userId: z.uuid().nullable(),
  /** The applicant's real email, only for callers with hiring.accounts (prefills the login email). */
  loginEmailSuggestion: z.string().nullable(),
  /** What the admin may do next, derived from the state machine. */
  availableActions: z.array(z.string()),
});
export type AdminHiringDetail = z.infer<typeof adminHiringDetailSchema>;

export const hiringCountsSchema = z.object({
  counts: z.record(z.enum(HIRING_STATUSES), z.number().int()),
});

export const accountCreatedSchema = z.object({
  userId: z.uuid(),
  panditId: z.uuid(),
  loginEmail: z.string(),
  temporaryPassword: z.string(),
  loginUrl: z.string(),
});

export const passwordResetSchema = z.object({ temporaryPassword: z.string() });

export const documentUrlSchema = z.object({ url: z.string(), expiresAt: iso });

export const hiringDocumentSummarySchema = documentSummarySchema.extend({
  kind: z.enum(DOCUMENT_KINDS),
  review: z.enum(DOCUMENT_REVIEWS),
});
