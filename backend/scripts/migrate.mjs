#!/usr/bin/env node
/**
 * Minimal SQL migration runner for infra/supabase/migrations/*.sql.
 *
 *   npm run db:apply                       apply every migration not yet recorded, in filename order
 *   npm run db:apply -- --status           show applied / pending, change nothing
 *   npm run db:apply -- --baseline 0000_extensions,0001_identity
 *                                          record migrations as applied WITHOUT running them
 *                                          (for a database that was set up by hand)
 *
 * Reads DATABASE_URL from the environment or backend/.env. Use the DIRECT connection (port 5432),
 * not the :6543 transaction pooler. Each migration runs in one transaction together with its
 * bookkeeping row, so a failure leaves nothing half-applied. Never prints the connection string.
 */
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import postgres from 'postgres';

const here = dirname(fileURLToPath(import.meta.url));
const envFile = resolve(here, '../.env');
if (existsSync(envFile)) process.loadEnvFile(envFile);

const dir = resolve(here, '../../infra/supabase/migrations');
const args = process.argv.slice(2);
const flag = (name) => args.includes(name);
const flagValue = (name) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};

const url = process.env.DATABASE_URL;
if (!url) {
  console.error('DATABASE_URL is not set (env or backend/.env).');
  process.exit(1);
}
if (/:6543\//.test(url)) {
  console.error('Refusing to migrate through the :6543 transaction pooler. Use the direct :5432 URL.');
  process.exit(1);
}

const files = readdirSync(dir)
  .filter((f) => /^\d{4}_.+\.sql$/.test(f))
  .sort();
const sha = (text) => createHash('sha256').update(text).digest('hex');

const sql = postgres(url, { ssl: 'require', max: 1, onnotice: () => undefined, prepare: false });
try {
  await sql.unsafe(`
    create table if not exists public.schema_migrations (
      name        text primary key,
      checksum    text not null,
      baselined   boolean not null default false,
      applied_at  timestamptz not null default now()
    );
    alter table public.schema_migrations enable row level security;
  `);
  const applied = new Map(
    (await sql`select name, checksum from public.schema_migrations`).map((r) => [r.name, r.checksum]),
  );

  if (flag('--status')) {
    for (const f of files) {
      const name = f.replace(/\.sql$/, '');
      const state = applied.has(name)
        ? applied.get(name) === sha(readFileSync(resolve(dir, f), 'utf8'))
          ? 'applied'
          : 'applied (file changed since)'
        : 'PENDING';
      console.log(`${name.padEnd(48)} ${state}`);
    }
  } else if (flagValue('--baseline')) {
    for (const name of flagValue('--baseline').split(',').map((s) => s.trim()).filter(Boolean)) {
      const file = `${name}.sql`;
      if (!files.includes(file)) throw new Error(`No such migration file: ${file}`);
      if (applied.has(name)) {
        console.log(`${name}: already recorded`);
        continue;
      }
      await sql`insert into public.schema_migrations (name, checksum, baselined)
                values (${name}, ${sha(readFileSync(resolve(dir, file), 'utf8'))}, true)`;
      console.log(`${name}: baselined (recorded, not executed)`);
    }
  } else {
    let ran = 0;
    for (const f of files) {
      const name = f.replace(/\.sql$/, '');
      if (applied.has(name)) continue;
      const text = readFileSync(resolve(dir, f), 'utf8');
      await sql.begin(async (tx) => {
        await tx.unsafe(text);
        await tx.unsafe('reset search_path');
        await tx`insert into public.schema_migrations (name, checksum) values (${name}, ${sha(text)})`;
      });
      console.log(`${name}: applied`);
      ran += 1;
    }
    if (ran === 0) console.log('Nothing to apply; database is up to date.');
  }
} catch (err) {
  console.error('Migration failed:', String(err?.message ?? err).replace(/postgres(ql)?:\/\/\S+/g, '<url>'));
  process.exitCode = 1;
} finally {
  await sql.end({ timeout: 5 });
}
