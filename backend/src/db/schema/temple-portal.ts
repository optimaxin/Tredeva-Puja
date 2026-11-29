import { sql } from 'drizzle-orm';
import {
  check,
  index,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { temples } from './temples.js';
import { users } from './users.js';

/**
 * Temple portal (docs/TEMPLE_PORTAL_CONTRACT.md). 0019_temple_portal.sql mirrors it (checks, the partial unique index,
 * the immutability trigger and RLS live in the migration). The portal uses a ROLE (`temple_admin`) plus a MEMBERSHIP here;
 * `staff_permissions_permission_check` is not touched.
 */
export const PORTAL_ROLES = ['owner', 'manager', 'viewer'] as const;
export type PortalRole = (typeof PORTAL_ROLES)[number];
export const PORTAL_MEMBER_STATUSES = ['active', 'disabled'] as const;
export type PortalMemberStatus = (typeof PORTAL_MEMBER_STATUSES)[number];

export const REQUEST_KINDS = [
  'offering_create',
  'offering_change_amount',
  'puja_create',
  'puja_change_price',
  'slot_cancel',
  'profile_change',
] as const;
export type RequestKind = (typeof REQUEST_KINDS)[number];
export const REQUEST_TARGET_TYPES = ['offering', 'temple_puja', 'slot'] as const;
export type RequestTargetType = (typeof REQUEST_TARGET_TYPES)[number];
export const REQUEST_STATUSES = ['pending', 'approved', 'rejected', 'withdrawn'] as const;
export type RequestStatus = (typeof REQUEST_STATUSES)[number];

const inList = (values: readonly string[]) => sql.raw(values.map((v) => `'${v}'`).join(', '));

/** One row per temple user: a user belongs to exactly ONE temple (pk on `user_id`). */
export const templeUsers = pgTable(
  'temple_users',
  {
    userId: uuid('user_id')
      .primaryKey()
      .references(() => users.id, { onDelete: 'restrict' }),
    templeId: uuid('temple_id')
      .notNull()
      .references(() => temples.id, { onDelete: 'restrict' }),
    portalRole: text('portal_role').$type<PortalRole>().notNull(),
    status: text('status').$type<PortalMemberStatus>().notNull().default('active'),
    displayName: text('display_name').notNull(),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    disabledAt: timestamp('disabled_at', { withTimezone: true }),
    lastSeenAt: timestamp('last_seen_at', { withTimezone: true }),
  },
  (t) => [
    index('temple_users_temple_idx').on(t.templeId, t.status),
    check('temple_users_role_check', sql`${t.portalRole} in (${inList(PORTAL_ROLES)})`),
    check('temple_users_status_check', sql`${t.status} in (${inList(PORTAL_MEMBER_STATUSES)})`),
    check('temple_users_name_check', sql`length(btrim(${t.displayName})) between 1 and 120`),
    check(
      'temple_users_disabled_check',
      sql`(${t.status} = 'disabled') = (${t.disabledAt} is not null)`,
    ),
  ],
);
export type TempleUserRow = typeof templeUsers.$inferSelect;

/** A request a temple files for anything that touches money or the catalogue; an admin approves or rejects it. */
export const templeChangeRequests = pgTable(
  'temple_change_requests',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    templeId: uuid('temple_id')
      .notNull()
      .references(() => temples.id, { onDelete: 'restrict' }),
    requestedBy: uuid('requested_by')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    kind: text('kind').$type<RequestKind>().notNull(),
    targetType: text('target_type').$type<RequestTargetType>(),
    targetId: uuid('target_id'),
    payload: jsonb('payload').$type<Record<string, unknown>>().notNull(),
    reason: text('reason').notNull(),
    status: text('status').$type<RequestStatus>().notNull().default('pending'),
    decidedBy: uuid('decided_by').references(() => users.id, { onDelete: 'set null' }),
    decidedAt: timestamp('decided_at', { withTimezone: true }),
    decisionNote: text('decision_note'),
    appliedAt: timestamp('applied_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    // One pending request per (temple, kind, target); create-kinds have no target, so they collapse on the zero uuid.
    uniqueIndex('temple_change_requests_one_pending_key')
      .on(
        t.templeId,
        t.kind,
        sql`coalesce(${t.targetId}, '00000000-0000-0000-0000-000000000000'::uuid)`,
      )
      .where(sql`${t.status} = 'pending'`),
    index('temple_change_requests_inbox_idx').on(t.status, t.createdAt),
    index('temple_change_requests_temple_idx').on(t.templeId, t.createdAt.desc()),
    index('temple_change_requests_target_idx')
      .on(t.targetId)
      .where(sql`${t.status} = 'pending' and ${t.targetId} is not null`),
    check('temple_change_requests_kind_check', sql`${t.kind} in (${inList(REQUEST_KINDS)})`),
    check('temple_change_requests_status_check', sql`${t.status} in (${inList(REQUEST_STATUSES)})`),
  ],
);
export type TempleChangeRequestRow = typeof templeChangeRequests.$inferSelect;
