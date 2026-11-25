#!/usr/bin/env node
/**
 * Seeds the Phase 4 catalog: categories, deities and the top 20 puja types (docs/PHASE4_CONTRACT.md, decision 2).
 *
 *   npm run db:seed:catalog              insert what is missing (by slug), change nothing that exists
 *   npm run db:seed:catalog -- --dry-run print what would be inserted, write nothing
 *
 * Every puja is inserted as a DRAFT with NO price: names, aliases and short descriptions are starting copy
 * for the business team to review. An admin sets the prices, adjusts the text and publishes. Idempotent:
 * existing rows (matched by slug) are never touched, so admin edits survive a re-run, and a puja that an admin
 * deleted modes or aliases from does not get them back. Needs migration 0009 applied.
 *
 * The Hindi (Devanagari) text is first-draft copy and NEEDS REVIEW by a Hindi speaker before publishing.
 *
 * Reads DATABASE_URL from the environment or backend/.env (direct :5432 connection, like db:apply). Never
 * prints the connection string.
 */
import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import postgres from 'postgres';
import { CATEGORIES, DEITIES, PUJAS } from './catalog-seed-data.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const envFile = resolve(here, '../.env');
if (existsSync(envFile)) process.loadEnvFile(envFile);
const dryRun = process.argv.includes('--dry-run');

// ----------------------------------------------------------------------------------------------- run
if (dryRun) {
  console.log(
    `[dry run] ${CATEGORIES.length} categories, ${DEITIES.length} deities, ${PUJAS.length} pujas (draft, no prices)`,
  );
  for (const p of PUJAS)
    console.log(`  ${p[0].padEnd(24)} ${p[3]} / ${p[4]}  [${p[7].length} aliases]`);
  process.exit(0);
}

const url = process.env.DATABASE_URL;
if (!url) {
  console.error('DATABASE_URL is not set (env or backend/.env).');
  process.exit(1);
}
if (/:6543\//.test(url)) {
  console.error('Refusing to seed through the :6543 transaction pooler. Use the direct :5432 URL.');
  process.exit(1);
}

const sql = postgres(url, { ssl: 'require', max: 1, onnotice: () => undefined, prepare: false });
try {
  const [{ ok }] = await sql`select to_regclass('public.puja_types') is not null as ok`;
  if (!ok)
    throw new Error(
      'Table puja_types not found: apply migration 0009_catalog.sql first (npm run db:apply).',
    );

  const counts = { categories: 0, deities: 0, pujas: 0, modes: 0, aliases: 0 };
  await sql.begin(async (tx) => {
    const categoryIds = new Map();
    for (const [i, [slug, nameEn, nameHi]] of CATEGORIES.entries()) {
      const inserted = await tx`
        insert into puja_categories (slug, name_en, name_hi, position)
        values (${slug}, ${nameEn}, ${nameHi}, ${i})
        on conflict (slug) do nothing returning id`;
      counts.categories += inserted.length;
      const [row] = await tx`select id from puja_categories where slug = ${slug}`;
      categoryIds.set(slug, row.id);
    }
    const deityIds = new Map();
    for (const [i, [slug, nameEn, nameHi]] of DEITIES.entries()) {
      const inserted = await tx`
        insert into deities (slug, name_en, name_hi, position)
        values (${slug}, ${nameEn}, ${nameHi}, ${i})
        on conflict (slug) do nothing returning id`;
      counts.deities += inserted.length;
      const [row] = await tx`select id from deities where slug = ${slug}`;
      deityIds.set(slug, row.id);
    }
    for (const [
      i,
      [slug, cat, deity, nameEn, nameHi, shortEn, shortHi, aliases, modes],
    ] of PUJAS.entries()) {
      const inserted = await tx`
        insert into puja_types (slug, status, category_id, deity_id, name_en, name_hi,
                                short_description_en, short_description_hi, position)
        values (${slug}, 'draft', ${categoryIds.get(cat)}, ${deity ? deityIds.get(deity) : null},
                ${nameEn}, ${nameHi}, ${shortEn}, ${shortHi}, ${i + 1})
        on conflict (slug) do nothing returning id`;
      if (inserted.length === 0) continue; // exists already: leave it (and its modes/aliases) alone
      counts.pujas += 1;
      const id = inserted[0].id;
      for (const [mode, minutes] of Object.entries(modes)) {
        await tx`insert into puja_type_modes (puja_type_id, mode, duration_minutes) values (${id}, ${mode}, ${minutes})`;
        counts.modes += 1;
      }
      for (const alias of aliases) {
        const a = await tx`
          insert into puja_type_aliases (puja_type_id, alias) values (${id}, ${alias.normalize('NFC')})
          on conflict (puja_type_id, alias_norm) do nothing returning id`;
        counts.aliases += a.length;
      }
    }
  });
  console.log(
    `Inserted ${counts.categories} categories, ${counts.deities} deities, ${counts.pujas} pujas ` +
      `(${counts.modes} modes, ${counts.aliases} aliases). Existing rows were left untouched.`,
  );
  console.log(
    'All pujas are DRAFTS without prices: set prices and publish them in the admin panel.',
  );
} catch (err) {
  console.error(
    'Seed failed:',
    String(err?.message ?? err).replace(/postgres(ql)?:\/\/\S+/g, '<url>'),
  );
  process.exitCode = 1;
} finally {
  await sql.end({ timeout: 5 });
}
