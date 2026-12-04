import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  index,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { LOCALES, ROLES, type Locale, type Role } from './enums.js';

/** Keyed by the Firebase uid. email/phone are AES-256-GCM envelopes; *_hash are HMAC blind indexes. */
export const users = pgTable(
  'users',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    firebaseUid: text('firebase_uid').notNull(),
    displayName: text('display_name'),
    emailEnc: text('email_enc'),
    emailHash: text('email_hash'),
    phoneEnc: text('phone_enc'),
    phoneHash: text('phone_hash'),
    photoUrl: text('photo_url'),
    /** Set once by the API from an OTP-backed Firebase phone claim; never cleared or edited. */
    phoneVerifiedAt: timestamp('phone_verified_at', { withTimezone: true }),
    /** True after an admin issued a temporary password; cleared by POST /me/password-changed. */
    mustChangePassword: boolean('must_change_password').notNull().default(false),
    /** Firebase tokensValidAfterTime when the temporary password was issued (null = unknown). */
    passwordBaselineAt: timestamp('password_baseline_at', { withTimezone: true }),
    locale: text('locale').$type<Locale>().notNull().default('en'),
    /** Set when the account was anonymised (DELETE /me). The row stays: other tables reference it. */
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('users_firebase_uid_key').on(t.firebaseUid),
    index('users_email_hash_idx').on(t.emailHash),
    index('users_phone_hash_idx').on(t.phoneHash),
    index('users_created_at_id_idx').on(t.createdAt.desc(), t.id.desc()),
    check(
      'users_locale_check',
      sql`${t.locale} in (${sql.raw(LOCALES.map((l) => `'${l}'`).join(', '))})`,
    ),
  ],
);

export const userRoles = pgTable(
  'user_roles',
  {
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    role: text('role').$type<Role>().notNull(),
    grantedBy: uuid('granted_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.role], name: 'user_roles_pkey' }),
    index('user_roles_role_idx').on(t.role),
    check(
      'user_roles_role_check',
      sql`${t.role} in (${sql.raw(ROLES.map((r) => `'${r}'`).join(', '))})`,
    ),
  ],
);

export type UserRow = typeof users.$inferSelect;
