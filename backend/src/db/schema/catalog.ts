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
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';

export const PUJA_STATUSES = ['draft', 'published', 'archived'] as const;
export type PujaStatus = (typeof PUJA_STATUSES)[number];

export const PUJA_MODES = ['offline', 'online'] as const;
export type PujaMode = (typeof PUJA_MODES)[number];

export interface PujaFaqRow {
  qEn: string;
  qHi: string;
  aEn: string;
  aHi: string;
}

const inList = (values: readonly string[]) => sql.raw(values.map((v) => `'${v}'`).join(', '));
const SLUG_RE = '^[a-z0-9]+(-[a-z0-9]+)*$';

/** Mirrors 0009_catalog.sql. `search_tsv` (generated) is only used by raw SQL in the search query. */
export const pujaCategories = pgTable(
  'puja_categories',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    slug: text('slug').notNull(),
    nameEn: text('name_en').notNull(),
    nameHi: text('name_hi').notNull(),
    descriptionEn: text('description_en'),
    descriptionHi: text('description_hi'),
    imageKey: text('image_key'),
    position: integer('position').notNull().default(0),
    active: boolean('active').notNull().default(true),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique('puja_categories_slug_key').on(t.slug),
    check('puja_categories_slug_check', sql`${t.slug} ~ ${SLUG_RE}`),
  ],
);

export const deities = pgTable(
  'deities',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    slug: text('slug').notNull(),
    nameEn: text('name_en').notNull(),
    nameHi: text('name_hi').notNull(),
    descriptionEn: text('description_en'),
    descriptionHi: text('description_hi'),
    imageKey: text('image_key'),
    position: integer('position').notNull().default(0),
    active: boolean('active').notNull().default(true),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique('deities_slug_key').on(t.slug),
    check('deities_slug_check', sql`${t.slug} ~ ${SLUG_RE}`),
  ],
);

export const pujaTypes = pgTable(
  'puja_types',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    slug: text('slug').notNull(),
    status: text('status').$type<PujaStatus>().notNull().default('draft'),
    categoryId: uuid('category_id').references(() => pujaCategories.id, { onDelete: 'restrict' }),
    deityId: uuid('deity_id').references(() => deities.id, { onDelete: 'restrict' }),
    nameEn: text('name_en').notNull(),
    nameHi: text('name_hi').notNull(),
    shortDescriptionEn: text('short_description_en'),
    shortDescriptionHi: text('short_description_hi'),
    descriptionEn: text('description_en'),
    descriptionHi: text('description_hi'),
    benefitsEn: jsonb('benefits_en').$type<string[]>().notNull().default([]),
    benefitsHi: jsonb('benefits_hi').$type<string[]>().notNull().default([]),
    faqs: jsonb('faqs').$type<PujaFaqRow[]>().notNull().default([]),
    imageKey: text('image_key'),
    samagriKitId: uuid('samagri_kit_id'),
    attributes: jsonb('attributes').$type<Record<string, unknown>>().notNull().default({}),
    position: integer('position').notNull().default(0),
    publishedAt: timestamp('published_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique('puja_types_slug_key').on(t.slug),
    check('puja_types_slug_check', sql`${t.slug} ~ ${SLUG_RE}`),
    check('puja_types_status_check', sql`${t.status} in (${inList(PUJA_STATUSES)})`),
    index('puja_types_status_category_idx').on(t.status, t.categoryId),
    index('puja_types_status_deity_idx').on(t.status, t.deityId),
  ],
);

export const pujaTypeModes = pgTable(
  'puja_type_modes',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    pujaTypeId: uuid('puja_type_id')
      .notNull()
      .references(() => pujaTypes.id, { onDelete: 'cascade' }),
    mode: text('mode').$type<PujaMode>().notNull(),
    durationMinutes: integer('duration_minutes').notNull(),
    basePricePaise: integer('base_price_paise'),
  },
  (t) => [
    check('puja_type_modes_mode_check', sql`${t.mode} in (${inList(PUJA_MODES)})`),
    check('puja_type_modes_duration_check', sql`${t.durationMinutes} between 15 and 1440`),
    check(
      'puja_type_modes_price_check',
      sql`${t.basePricePaise} is null or ${t.basePricePaise} >= 0`,
    ),
    unique('puja_type_modes_unique').on(t.pujaTypeId, t.mode),
  ],
);

/** alias_norm / alias_compact are filled by a trigger; never write them. */
export const pujaTypeAliases = pgTable(
  'puja_type_aliases',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    pujaTypeId: uuid('puja_type_id')
      .notNull()
      .references(() => pujaTypes.id, { onDelete: 'cascade' }),
    alias: text('alias').notNull(),
    aliasNorm: text('alias_norm').notNull().default(''),
    aliasCompact: text('alias_compact').notNull().default(''),
  },
  (t) => [
    unique('puja_type_aliases_unique').on(t.pujaTypeId, t.aliasNorm),
    index('puja_type_aliases_puja_idx').on(t.pujaTypeId),
  ],
);

export const pujaTypeSlugHistory = pgTable(
  'puja_type_slug_history',
  {
    slug: text('slug').primaryKey(),
    pujaTypeId: uuid('puja_type_id')
      .notNull()
      .references(() => pujaTypes.id, { onDelete: 'cascade' }),
    retiredAt: timestamp('retired_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('puja_type_slug_history_puja_idx').on(t.pujaTypeId)],
);

export const festivals = pgTable(
  'festivals',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    slug: text('slug').notNull(),
    nameEn: text('name_en').notNull(),
    nameHi: text('name_hi').notNull(),
    descriptionEn: text('description_en'),
    descriptionHi: text('description_hi'),
    startsOn: date('starts_on').notNull(),
    endsOn: date('ends_on').notNull(),
    imageKey: text('image_key'),
    published: boolean('published').notNull().default(false),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique('festivals_slug_key').on(t.slug),
    check('festivals_slug_check', sql`${t.slug} ~ ${SLUG_RE}`),
    check('festivals_dates_check', sql`${t.endsOn} >= ${t.startsOn}`),
    index('festivals_published_starts_idx').on(t.published, t.startsOn),
  ],
);

export const festivalPujas = pgTable(
  'festival_pujas',
  {
    festivalId: uuid('festival_id')
      .notNull()
      .references(() => festivals.id, { onDelete: 'cascade' }),
    pujaTypeId: uuid('puja_type_id')
      .notNull()
      .references(() => pujaTypes.id, { onDelete: 'cascade' }),
    position: integer('position').notNull().default(0),
  },
  (t) => [
    primaryKey({ columns: [t.festivalId, t.pujaTypeId], name: 'festival_pujas_pkey' }),
    index('festival_pujas_puja_idx').on(t.pujaTypeId),
  ],
);
