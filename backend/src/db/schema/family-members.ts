import { sql } from 'drizzle-orm';
import { check, date, index, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { FAMILY_RELATIONS, type FamilyRelation } from './enums.js';
import { users } from './users.js';

export const familyMembers = pgTable(
  'family_members',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    relation: text('relation').$type<FamilyRelation>().notNull(),
    gotra: text('gotra'),
    dateOfBirth: date('date_of_birth', { mode: 'string' }),
    nakshatra: text('nakshatra'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('family_members_user_id_idx').on(t.userId, t.createdAt),
    check(
      'family_members_relation_check',
      sql`${t.relation} in (${sql.raw(FAMILY_RELATIONS.map((r) => `'${r}'`).join(', '))})`,
    ),
  ],
);

export type FamilyMemberRow = typeof familyMembers.$inferSelect;
