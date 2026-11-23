import { sql } from 'drizzle-orm';
import {
  check,
  date,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { HIRING_STATUSES, type HiringStatus } from './hiring-enums.js';
import {
  DOCUMENT_KINDS,
  DOCUMENT_REVIEWS,
  GENDERS,
  INTERVIEW_OUTCOMES,
  type DocumentKind,
  type DocumentReview,
  type Gender,
  type InterviewOutcome,
} from './pandit-enums.js';
import { geographyPoint } from './geography.js';
import type { EducationEntryRow } from './pandits.js';
import { users } from './users.js';

const inList = (values: readonly string[]) => sql.raw(values.map((v) => `'${v}'`).join(', '));

export interface WeeklyWindowJson {
  weekday: number;
  start: string;
  end: string;
}

/**
 * A public pandit hiring application (a lead with no user until the account is created).
 * access_token_hash = sha256 of the applicant's random token. phone/email/pan use the SAME AAD labels
 * as users/pandit_profiles so the envelopes are copied verbatim on conversion.
 */
export const hiringApplications = pgTable(
  'hiring_applications',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    referenceCode: text('reference_code').notNull(),
    accessTokenHash: text('access_token_hash').notNull(),
    status: text('status').$type<HiringStatus>().notNull().default('draft'),
    fullName: text('full_name'),
    phoneEnc: text('phone_enc'),
    phoneHash: text('phone_hash'),
    emailEnc: text('email_enc'),
    emailHash: text('email_hash'),
    city: text('city'),
    state: text('state'),
    dateOfBirth: date('date_of_birth'),
    gender: text('gender').$type<Gender>(),
    bio: text('bio'),
    education: jsonb('education').$type<EducationEntryRow[]>().notNull().default([]),
    experienceYears: integer('experience_years'),
    specializations: text('specializations').array().notNull().default([]),
    languages: text('languages').array().notNull().default([]),
    serviceLocation: geographyPoint('service_location'),
    serviceRadiusKm: integer('service_radius_km'),
    serviceAddressText: text('service_address_text'),
    weeklyAvailability: jsonb('weekly_availability')
      .$type<WeeklyWindowJson[]>()
      .notNull()
      .default([]),
    panEnc: text('pan_enc'),
    panHash: text('pan_hash'),
    panLast4: text('pan_last4'),
    aadhaarHash: text('aadhaar_hash'),
    consentAcceptedAt: timestamp('consent_accepted_at', { withTimezone: true }),
    consentIp: text('consent_ip'),
    reviewNote: text('review_note'),
    submittedAt: timestamp('submitted_at', { withTimezone: true }),
    userId: uuid('user_id').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('hiring_applications_reference_code_key').on(t.referenceCode),
    uniqueIndex('hiring_applications_access_token_hash_key').on(t.accessTokenHash),
    uniqueIndex('hiring_applications_user_id_key')
      .on(t.userId)
      .where(sql`${t.userId} is not null`),
    uniqueIndex('hiring_applications_aadhaar_hash_key')
      .on(t.aadhaarHash)
      .where(sql`${t.aadhaarHash} is not null and ${t.status} not in ('draft', 'rejected')`),
    uniqueIndex('hiring_applications_pan_hash_key')
      .on(t.panHash)
      .where(sql`${t.panHash} is not null and ${t.status} not in ('draft', 'rejected')`),
    index('hiring_applications_status_idx').on(t.status, t.submittedAt, t.id),
    index('hiring_applications_created_at_id_idx').on(t.createdAt.desc(), t.id.desc()),
    index('hiring_applications_draft_idx')
      .on(t.updatedAt)
      .where(sql`${t.status} = 'draft'`),
    index('hiring_applications_service_location_gist_idx').using('gist', t.serviceLocation),
    check('hiring_applications_status_check', sql`${t.status} in (${inList(HIRING_STATUSES)})`),
    check(
      'hiring_applications_gender_check',
      sql`${t.gender} is null or ${t.gender} in (${inList(GENDERS)})`,
    ),
    check(
      'hiring_applications_experience_check',
      sql`${t.experienceYears} is null or ${t.experienceYears} between 0 and 80`,
    ),
    check(
      'hiring_applications_radius_check',
      sql`${t.serviceRadiusKm} is null or ${t.serviceRadiusKm} between 1 and 100`,
    ),
    check(
      'hiring_applications_service_area_check',
      sql`(${t.serviceLocation} is null) = (${t.serviceRadiusKm} is null)`,
    ),
    check('hiring_applications_education_check', sql`jsonb_typeof(${t.education}) = 'array'`),
    check('hiring_applications_weekly_check', sql`jsonb_typeof(${t.weeklyAvailability}) = 'array'`),
    check(
      'hiring_applications_user_check',
      sql`(${t.status} = 'account_created') = (${t.userId} is not null)`,
    ),
  ],
);

export const hiringDocuments = pgTable(
  'hiring_documents',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    applicationId: uuid('application_id')
      .notNull()
      .references(() => hiringApplications.id, { onDelete: 'cascade' }),
    kind: text('kind').$type<DocumentKind>().notNull(),
    storagePath: text('storage_path').notNull(),
    mimeType: text('mime_type').notNull(),
    sizeBytes: integer('size_bytes').notNull(),
    review: text('review').$type<DocumentReview>().notNull().default('uploaded'),
    reviewNote: text('review_note'),
    reviewedBy: uuid('reviewed_by').references(() => users.id, { onDelete: 'set null' }),
    reviewedAt: timestamp('reviewed_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('hiring_documents_storage_path_key').on(t.storagePath),
    index('hiring_documents_application_idx').on(t.applicationId, t.createdAt),
    uniqueIndex('hiring_documents_single_kind_key')
      .on(t.applicationId, t.kind)
      .where(sql`${t.kind} in ('photo', 'aadhaar', 'pan')`),
    check('hiring_documents_kind_check', sql`${t.kind} in (${inList(DOCUMENT_KINDS)})`),
    check('hiring_documents_review_check', sql`${t.review} in (${inList(DOCUMENT_REVIEWS)})`),
    check(
      'hiring_documents_mime_check',
      sql`${t.mimeType} in ('image/jpeg', 'image/png', 'image/webp', 'application/pdf')`,
    ),
    check('hiring_documents_size_check', sql`${t.sizeBytes} between 1 and 5242880`),
  ],
);

export const hiringStatusEvents = pgTable(
  'hiring_status_events',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    applicationId: uuid('application_id')
      .notNull()
      .references(() => hiringApplications.id, { onDelete: 'cascade' }),
    fromStatus: text('from_status').$type<HiringStatus>(),
    toStatus: text('to_status').$type<HiringStatus>().notNull(),
    action: text('action').notNull(),
    note: text('note'),
    actorUserId: uuid('actor_user_id').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('hiring_status_events_application_idx').on(
      t.applicationId,
      t.createdAt.desc(),
      t.id.desc(),
    ),
  ],
);

export const hiringInterviews = pgTable(
  'hiring_interviews',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    applicationId: uuid('application_id')
      .notNull()
      .references(() => hiringApplications.id, { onDelete: 'cascade' }),
    scheduledAt: timestamp('scheduled_at', { withTimezone: true }).notNull(),
    meetUrl: text('meet_url').notNull(),
    outcome: text('outcome').$type<InterviewOutcome>().notNull().default('scheduled'),
    note: text('note'),
    scheduledBy: uuid('scheduled_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('hiring_interviews_application_idx').on(t.applicationId, t.scheduledAt.desc()),
    uniqueIndex('hiring_interviews_one_open_key')
      .on(t.applicationId)
      .where(sql`${t.outcome} = 'scheduled'`),
    check('hiring_interviews_outcome_check', sql`${t.outcome} in (${inList(INTERVIEW_OUTCOMES)})`),
    check('hiring_interviews_meet_url_check', sql`${t.meetUrl} ~ '^https://'`),
  ],
);

export type HiringApplicationRow = typeof hiringApplications.$inferSelect;
