import { sql } from 'drizzle-orm';
import { check, index, pgTable, primaryKey, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { PERMISSIONS, type Permission } from './permissions.js';
import { users } from './users.js';

/**
 * Feature permissions granted to a staff member. Only counts while the user also holds the `staff`
 * role; admin / super_admin hold every permission implicitly and never need rows here.
 */
export const staffPermissions = pgTable(
  'staff_permissions',
  {
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    permission: text('permission').$type<Permission>().notNull(),
    grantedBy: uuid('granted_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.permission], name: 'staff_permissions_pkey' }),
    index('staff_permissions_permission_idx').on(t.permission),
    check(
      'staff_permissions_permission_check',
      sql`${t.permission} in (${sql.raw(PERMISSIONS.map((p) => `'${p}'`).join(', '))})`,
    ),
  ],
);

export type StaffPermissionRow = typeof staffPermissions.$inferSelect;
