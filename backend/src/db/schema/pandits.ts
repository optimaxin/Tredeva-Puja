import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  date,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  smallint,
  text,
  time,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import {
  BANK_STATUSES,
  DOCUMENT_KINDS,
  DOCUMENT_REVIEWS,
  GENDERS,
  INTERVIEW_OUTCOMES,
  PANDIT_STATUSES,
  POLICY_KINDS,
  type BankStatus,
  type DocumentKind,
  type DocumentReview,
  type Gender,
  type InterviewOutcome,
  type PanditStatus,
  type PolicyKind,
} from './pandit-enums.js';
import { geographyPoint } from './geography.js';
import { users } from './users.js';

const inList = (values: readonly string[]) => sql.raw(values.map((v) => `'${v}'`).join(', '));

export interface EducationEntryRow {
  degree: string;
  institution: string;
  year: number;
}

/** pan_enc is an AES-GCM envelope; pan_hash a blind index; aadhaar_hash = sha256(pepper + number). */
export const panditProfiles = pgTable(
  'pandit_profiles',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    status: text('status').$type<PanditStatus>().notNull().default('pending'),
    fullName: text('full_name'),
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
    /** Travel preferences copied from the hiring application (addendum 3). */
    travelOutsideCity: boolean('travel_outside_city'),
    travelOutsideIndia: boolean('travel_outside_india'),
    travelRadiusKm: integer('travel_radius_km'),
    panEnc: text('pan_enc'),
    panHash: text('pan_hash'),
    panLast4: text('pan_last4'),
    aadhaarHash: text('aadhaar_hash'),
    isOnline: boolean('is_online').notNull().default(false),
    reviewNote: text('review_note'),
    submittedAt: timestamp('submitted_at', { withTimezone: true }),
    approvedAt: timestamp('approved_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('pandit_profiles_user_id_key').on(t.userId),
    uniqueIndex('pandit_profiles_aadhaar_hash_key')
      .on(t.aadhaarHash)
      .where(sql`${t.aadhaarHash} is not null`),
    uniqueIndex('pandit_profiles_pan_hash_key')
      .on(t.panHash)
      .where(sql`${t.panHash} is not null`),
    index('pandit_profiles_status_idx').on(t.status, t.submittedAt, t.id),
    index('pandit_profiles_created_at_id_idx').on(t.createdAt.desc(), t.id.desc()),
    index('pandit_profiles_service_location_gist_idx').using('gist', t.serviceLocation),
    index('pandit_profiles_specializations_gin_idx').using('gin', t.specializations),
    index('pandit_profiles_languages_gin_idx').using('gin', t.languages),
    check('pandit_profiles_status_check', sql`${t.status} in (${inList(PANDIT_STATUSES)})`),
    check(
      'pandit_profiles_gender_check',
      sql`${t.gender} is null or ${t.gender} in (${inList(GENDERS)})`,
    ),
    check(
      'pandit_profiles_experience_check',
      sql`${t.experienceYears} is null or ${t.experienceYears} between 0 and 80`,
    ),
    check(
      'pandit_profiles_radius_check',
      sql`${t.serviceRadiusKm} is null or ${t.serviceRadiusKm} between 1 and 100`,
    ),
    check(
      'pandit_profiles_service_area_check',
      sql`(${t.serviceLocation} is null) = (${t.serviceRadiusKm} is null)`,
    ),
    check(
      'pandit_profiles_travel_radius_check',
      sql`${t.travelRadiusKm} is null or ${t.travelRadiusKm} between 1 and 3000`,
    ),
    check(
      'pandit_profiles_travel_consistency_check',
      sql`${t.travelRadiusKm} is null or ${t.travelOutsideCity} is true`,
    ),
    check('pandit_profiles_online_check', sql`not ${t.isOnline} or ${t.status} = 'approved'`),
    check('pandit_profiles_education_check', sql`jsonb_typeof(${t.education}) = 'array'`),
  ],
);

export const panditStatusEvents = pgTable(
  'pandit_status_events',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    panditId: uuid('pandit_id')
      .notNull()
      .references(() => panditProfiles.id, { onDelete: 'cascade' }),
    fromStatus: text('from_status').$type<PanditStatus>(),
    toStatus: text('to_status').$type<PanditStatus>().notNull(),
    action: text('action').notNull(),
    note: text('note'),
    actorUserId: uuid('actor_user_id').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('pandit_status_events_pandit_idx').on(t.panditId, t.createdAt.desc(), t.id.desc())],
);

export const panditDocuments = pgTable(
  'pandit_documents',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    panditId: uuid('pandit_id')
      .notNull()
      .references(() => panditProfiles.id, { onDelete: 'cascade' }),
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
    uniqueIndex('pandit_documents_storage_path_key').on(t.storagePath),
    index('pandit_documents_pandit_idx').on(t.panditId, t.createdAt),
    uniqueIndex('pandit_documents_single_kind_key')
      .on(t.panditId, t.kind)
      .where(sql`${t.kind} in ('photo', 'aadhaar', 'pan')`),
    check('pandit_documents_kind_check', sql`${t.kind} in (${inList(DOCUMENT_KINDS)})`),
    check('pandit_documents_review_check', sql`${t.review} in (${inList(DOCUMENT_REVIEWS)})`),
    check(
      'pandit_documents_mime_check',
      sql`${t.mimeType} in ('image/jpeg', 'image/png', 'image/webp', 'application/pdf')`,
    ),
    check('pandit_documents_size_check', sql`${t.sizeBytes} between 1 and 5242880`),
  ],
);

export const panditBankAccounts = pgTable(
  'pandit_bank_accounts',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    panditId: uuid('pandit_id')
      .notNull()
      .references(() => panditProfiles.id, { onDelete: 'cascade' }),
    accountHolder: text('account_holder').notNull(),
    accountNumberEnc: text('account_number_enc').notNull(),
    accountLast4: text('account_last4').notNull(),
    ifsc: text('ifsc').notNull(),
    bankName: text('bank_name'),
    status: text('status').$type<BankStatus>().notNull().default('unverified'),
    statusNote: text('status_note'),
    verifiedBy: uuid('verified_by').references(() => users.id, { onDelete: 'set null' }),
    verifiedAt: timestamp('verified_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('pandit_bank_accounts_pandit_key').on(t.panditId),
    check('pandit_bank_status_check', sql`${t.status} in (${inList(BANK_STATUSES)})`),
    check('pandit_bank_ifsc_check', sql`${t.ifsc} ~ '^[A-Z]{4}0[A-Z0-9]{6}$'`),
  ],
);

export const panditInterviews = pgTable(
  'pandit_interviews',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    panditId: uuid('pandit_id')
      .notNull()
      .references(() => panditProfiles.id, { onDelete: 'cascade' }),
    scheduledAt: timestamp('scheduled_at', { withTimezone: true }).notNull(),
    meetUrl: text('meet_url').notNull(),
    outcome: text('outcome').$type<InterviewOutcome>().notNull().default('scheduled'),
    note: text('note'),
    scheduledBy: uuid('scheduled_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('pandit_interviews_pandit_idx').on(t.panditId, t.scheduledAt.desc()),
    uniqueIndex('pandit_interviews_one_open_key')
      .on(t.panditId)
      .where(sql`${t.outcome} = 'scheduled'`),
    check('pandit_interviews_outcome_check', sql`${t.outcome} in (${inList(INTERVIEW_OUTCOMES)})`),
    check('pandit_interviews_meet_url_check', sql`${t.meetUrl} ~ '^https://'`),
  ],
);

export const panditWeeklyAvailability = pgTable(
  'pandit_weekly_availability',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    panditId: uuid('pandit_id')
      .notNull()
      .references(() => panditProfiles.id, { onDelete: 'cascade' }),
    weekday: smallint('weekday').notNull(),
    startTime: time('start_time').notNull(),
    endTime: time('end_time').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('pandit_weekly_pandit_idx').on(t.panditId, t.weekday),
    unique('pandit_weekly_unique').on(t.panditId, t.weekday, t.startTime),
    check('pandit_weekly_weekday_check', sql`${t.weekday} between 0 and 6`),
    check('pandit_weekly_range_check', sql`${t.endTime} > ${t.startTime}`),
  ],
);

export const panditBlockedDates = pgTable(
  'pandit_blocked_dates',
  {
    panditId: uuid('pandit_id')
      .notNull()
      .references(() => panditProfiles.id, { onDelete: 'cascade' }),
    blockedOn: date('blocked_on').notNull(),
    reason: text('reason'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.panditId, t.blockedOn], name: 'pandit_blocked_dates_pkey' })],
);

export interface QuizQuestionRow {
  id: string;
  text: { en: string; hi?: string };
  options: { en: string; hi?: string }[];
  correctIndex: number;
}

export const trainingModules = pgTable(
  'training_modules',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    slug: text('slug').notNull(),
    titleEn: text('title_en').notNull(),
    titleHi: text('title_hi'),
    descriptionEn: text('description_en'),
    descriptionHi: text('description_hi'),
    videoUrl: text('video_url').notNull(),
    required: boolean('required').notNull().default(true),
    position: integer('position').notNull().default(0),
    quiz: jsonb('quiz').$type<QuizQuestionRow[] | null>(),
    passPercent: integer('pass_percent').notNull().default(70),
    active: boolean('active').notNull().default(true),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('training_modules_slug_key').on(t.slug),
    index('training_modules_position_idx')
      .on(t.position)
      .where(sql`${t.active}`),
    check('training_modules_pass_check', sql`${t.passPercent} between 1 and 100`),
    check('training_modules_video_check', sql`${t.videoUrl} ~ '^https://'`),
    check(
      'training_modules_quiz_check',
      sql`${t.quiz} is null or jsonb_typeof(${t.quiz}) = 'array'`,
    ),
  ],
);

export const panditTrainingProgress = pgTable(
  'pandit_training_progress',
  {
    panditId: uuid('pandit_id')
      .notNull()
      .references(() => panditProfiles.id, { onDelete: 'cascade' }),
    moduleId: uuid('module_id')
      .notNull()
      .references(() => trainingModules.id, { onDelete: 'cascade' }),
    videoCompletedAt: timestamp('video_completed_at', { withTimezone: true }),
    attempts: integer('attempts').notNull().default(0),
    bestScorePercent: integer('best_score_percent'),
    passedAt: timestamp('passed_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.panditId, t.moduleId], name: 'pandit_training_progress_pkey' }),
    check('pandit_training_attempts_check', sql`${t.attempts} between 0 and 10`),
    check(
      'pandit_training_score_check',
      sql`${t.bestScorePercent} is null or ${t.bestScorePercent} between 0 and 100`,
    ),
  ],
);

export const policies = pgTable(
  'policies',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    kind: text('kind').$type<PolicyKind>().notNull(),
    version: integer('version').notNull(),
    titleEn: text('title_en').notNull(),
    titleHi: text('title_hi'),
    bodyEn: text('body_en').notNull(),
    bodyHi: text('body_hi'),
    required: boolean('required').notNull().default(true),
    effectiveAt: timestamp('effective_at', { withTimezone: true }).notNull().defaultNow(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('policies_kind_version_key').on(t.kind, t.version),
    check('policies_kind_check', sql`${t.kind} in (${inList(POLICY_KINDS)})`),
    check('policies_version_check', sql`${t.version} >= 1`),
  ],
);

export const panditPolicyAcks = pgTable(
  'pandit_policy_acks',
  {
    panditId: uuid('pandit_id')
      .notNull()
      .references(() => panditProfiles.id, { onDelete: 'cascade' }),
    policyId: uuid('policy_id')
      .notNull()
      .references(() => policies.id, { onDelete: 'restrict' }),
    ackedAt: timestamp('acked_at', { withTimezone: true }).notNull().defaultNow(),
    ipAddress: text('ip_address'),
    userAgent: text('user_agent'),
  },
  (t) => [primaryKey({ columns: [t.panditId, t.policyId], name: 'pandit_policy_acks_pkey' })],
);

export type PanditProfileRow = typeof panditProfiles.$inferSelect;
export type PanditDocumentRow = typeof panditDocuments.$inferSelect;
export type PanditBankAccountRow = typeof panditBankAccounts.$inferSelect;
export type PanditInterviewRow = typeof panditInterviews.$inferSelect;
export type PanditStatusEventRow = typeof panditStatusEvents.$inferSelect;
export type TrainingModuleRow = typeof trainingModules.$inferSelect;
export type PolicyRow = typeof policies.$inferSelect;
