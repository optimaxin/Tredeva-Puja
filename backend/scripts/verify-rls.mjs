#!/usr/bin/env node
/**
 * Verifies that the Supabase anon key cannot read anything (Phase 10, docs/EXECUTION_PLAN.md "RLS verified").
 *
 *   npm run security:rls                         DB mode (DATABASE_URL): read-only catalog queries
 *   SUPABASE_URL=... SUPABASE_ANON_KEY=... npm run security:rls
 *                                                also (or only, without DATABASE_URL) REST mode: GET every table with the anon key
 *
 * DB mode fails when a public-schema table has RLS disabled, or a policy that applies to anon/public, or when a public view
 * is readable by anon without security_invoker (views bypass the owner's RLS). It also warns on policies for `authenticated`
 * (this API uses the service role, so there should be none) and on anon table grants (harmless while RLS is on).
 * REST mode fails unless every table answers 401/403/404 or 200 with an empty array.
 * Only SELECTs and GETs are issued. Never prints a connection string or key. Exit code 1 on any failure.
 */
import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const envFile = resolve(here, '../.env');
if (existsSync(envFile)) process.loadEnvFile(envFile);

const failures = [];
const warnings = [];
const fail = (m) => failures.push(m);
let tables = [];

async function dbMode(url) {
  const { default: postgres } = await import('postgres');
  const sql = postgres(url, { max: 1, onnotice: () => {}, connection: { default_transaction_read_only: true } });
  try {
    tables = (
      await sql`select c.relname as name, c.relrowsecurity as rls, c.relforcerowsecurity as forced
                from pg_class c join pg_namespace n on n.oid = c.relnamespace
                where n.nspname = 'public' and c.relkind in ('r','p') order by 1`
    ).map((r) => r);
    for (const t of tables) if (!t.rls) fail(`table public.${t.name}: RLS is NOT enabled`);

    const policies = await sql`select tablename, policyname, roles, cmd from pg_policies where schemaname = 'public'`;
    for (const p of policies) {
      const roles = Array.isArray(p.roles) ? p.roles : String(p.roles).replace(/[{}]/g, '').split(',');
      if (roles.includes('public') || roles.includes('anon'))
        fail(`policy ${p.tablename}.${p.policyname} (${p.cmd}) applies to ${roles.join(',')}`);
      else if (roles.includes('authenticated'))
        warnings.push(`policy ${p.tablename}.${p.policyname} (${p.cmd}) applies to authenticated (unexpected: the API uses the service role)`);
    }

    const views = await sql`
      select c.relname as name, coalesce((select true from unnest(c.reloptions) o where o = 'security_invoker=true' or o = 'security_invoker=on'), false) as invoker,
             has_table_privilege('anon', c.oid, 'select') as anon_select
      from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public' and c.relkind in ('v','m')`;
    for (const v of views) if (v.anon_select && !v.invoker) fail(`view public.${v.name} is readable by anon and is not security_invoker`);

    const grants = await sql`
      select c.relname as name from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public' and c.relkind in ('r','p') and has_table_privilege('anon', c.oid, 'select')`;
    if (grants.length) warnings.push(`anon holds SELECT on ${grants.length}/${tables.length} tables (blocked by RLS; consider REVOKE)`);

    const fns = await sql`
      select p.proname as name, p.prorettype::regtype::text as ret
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public' and p.prosecdef and has_function_privilege('anon', p.oid, 'execute')`;
    for (const f of fns) {
      // Trigger / event-trigger functions cannot be called through PostgREST /rpc, so they are not an anon data path.
      if (f.ret === 'trigger' || f.ret === 'event_trigger')
        warnings.push(`SECURITY DEFINER ${f.ret} function public.${f.name}() is executable by anon (not callable via RPC; consider REVOKE EXECUTE)`);
      else fail(`SECURITY DEFINER function public.${f.name}() is executable by anon`);
    }

    console.log(`DB mode: ${tables.length} tables, ${policies.length} policies, ${views.length} views checked`);
  } finally {
    await sql.end({ timeout: 5 });
  }
}

async function restMode(base, key) {
  const root = base.replace(/\/$/, '') + '/rest/v1';
  const headers = { apikey: key, Authorization: `Bearer ${key}` };
  let names = tables.map((t) => t.name);
  if (names.length === 0) {
    const res = await fetch(`${root}/`, { headers });
    if (res.status === 401 || res.status === 403) {
      console.log('REST mode: the anon key cannot even read the schema (OpenAPI): good');
    } else if (res.ok) {
      const spec = await res.json();
      names = Object.keys(spec.paths ?? {}).filter((p) => p !== '/' && !p.startsWith('/rpc/')).map((p) => p.slice(1));
    }
  }
  let checked = 0;
  for (const name of names) {
    const res = await fetch(`${root}/${encodeURIComponent(name)}?select=*&limit=1`, { headers });
    checked++;
    if ([401, 403, 404].includes(res.status)) continue;
    if (res.status === 200) {
      const body = await res.json().catch(() => null);
      if (Array.isArray(body) && body.length === 0) continue;
      fail(`REST: anon read of ${name} returned data`);
    } else fail(`REST: anon read of ${name} gave unexpected status ${res.status}`);
  }
  console.log(`REST mode: ${checked} tables probed with the anon key`);
}

const dbUrl = process.env.DATABASE_URL;
const sbUrl = process.env.SUPABASE_URL;
const anon = process.env.SUPABASE_ANON_KEY;
if (!dbUrl && !(sbUrl && anon)) {
  console.error('Set DATABASE_URL (DB mode) and/or SUPABASE_URL + SUPABASE_ANON_KEY (REST mode).');
  process.exit(2);
}
try {
  if (dbUrl) await dbMode(dbUrl);
  if (sbUrl && anon) await restMode(sbUrl, anon);
} catch (err) {
  console.error(`RLS check could not run: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(2);
}
for (const w of warnings) console.warn(`WARN  ${w}`);
for (const f of failures) console.error(`FAIL  ${f}`);
console.log(failures.length ? `\nRLS check FAILED (${failures.length})` : '\nRLS check passed');
process.exit(failures.length ? 1 : 0);
