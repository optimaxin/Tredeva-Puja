import { randomUUID } from 'node:crypto';
import { drizzle } from 'drizzle-orm/postgres-js';
import postgres, { type Sql } from 'postgres';
import type { DbService } from '../../src/db/db.module.js';
import * as schema from '../../src/db/schema/index.js';

/**
 * Phase 9 LIVE-DATABASE helpers (opt-in: P9_LIVE_DATABASE_URL). These specs write REAL rows into the dev Supabase project's
 * `public` schema, every one tagged with the `p9-live-` prefix (names, notes, firebase uids, slugs). They never update or
 * delete a row they did not create. Append-only tables (ledger, loyalty, stock movements, bookings/audit) keep their rows.
 * NEVER point this at production.
 */
export const P9_URL = process.env.P9_LIVE_DATABASE_URL;
export const PFX = 'p9-live-';
export const tag = () => randomUUID().replaceAll('-', '').slice(0, 8);

export function connect(): { sql: Sql; dbService: DbService } {
  const sql = postgres(P9_URL as string, {
    max: 6,
    prepare: false,
    ssl: 'require',
    onnotice: () => undefined,
  });
  const db = drizzle(sql, { schema });
  return { sql, dbService: { client: db, sql, db } as unknown as DbService };
}

export interface Fx {
  sql: Sql;
}

export async function mkUser(sql: Sql, label: string): Promise<string> {
  const [r] = await sql<{ id: string }[]>`
    insert into users (firebase_uid, display_name)
    values (${`${PFX}${label}-${tag()}`}, ${`${PFX}${label}`})
    returning id`;
  return (r as { id: string }).id;
}

export async function mkRole(sql: Sql, userId: string, role: string): Promise<void> {
  await sql`insert into user_roles (user_id, role) values (${userId}, ${role}) on conflict do nothing`;
}

export async function mkPandit(
  sql: Sql,
  userId: string,
  status = 'approved',
): Promise<string> {
  const [r] = await sql<{ id: string }[]>`
    insert into pandit_profiles (user_id, status) values (${userId}, ${status}) returning id`;
  return (r as { id: string }).id;
}

let pujaId: string | null = null;
/** One shared throwaway puja type (draft, p9-live- slug). */
export async function mkPuja(sql: Sql): Promise<string> {
  if (pujaId) return pujaId;
  const slug = `${PFX}puja-${tag()}`;
  const [r] = await sql<{ id: string }[]>`
    insert into puja_types (slug, name_en, name_hi) values (${slug}, ${`${PFX}puja`}, ${`${PFX}puja`})
    returning id`;
  pujaId = (r as { id: string }).id;
  return pujaId;
}

const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const bookingCode = (): string => {
  let s = 'TP-';
  for (let i = 0; i < 6; i++) s += CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)];
  return s;
};

/** An online booking in any status (direct insert: the repo specs need a completed booking without the whole flow). */
export async function mkBooking(
  sql: Sql,
  o: {
    customerId: string;
    panditId?: string | null;
    status?: string;
    taxablePaise?: number;
    completedAt?: Date | null;
    scheduledFor?: Date;
  },
): Promise<{ id: string; code: string }> {
  const puja = await mkPuja(sql);
  const status = o.status ?? 'completed';
  const taxable = o.taxablePaise ?? 100_000;
  const quote = {
    flags: [],
    lines: [],
    gstBps: 1800,
    currency: 'INR',
    gstPaise: Math.round(taxable * 0.18),
    totalPaise: taxable + Math.round(taxable * 0.18),
    taxablePaise: taxable,
    configVersion: 1,
  };
  const code = bookingCode();
  const completedAt = o.completedAt === undefined ? (status === 'completed' ? new Date() : null) : o.completedAt;
  const [r] = await sql<{ id: string }[]>`
    insert into bookings (code, customer_id, puja_type_id, mode, status, scheduled_for, duration_minutes, quote,
      total_paise, config_version, pandit_id, completed_at, notes, created_at)
    values (${code}, ${o.customerId}, ${puja}, 'online', ${status},
      ${(o.scheduledFor ?? new Date(Date.now() - 86_400_000)).toISOString()}::timestamptz, 60, ${JSON.stringify(quote)}::jsonb,
      ${quote.totalPaise}, 1, ${o.panditId ?? null}, ${completedAt ? completedAt.toISOString() : null}::timestamptz, ${`${PFX}booking`},
      ${(o.scheduledFor ?? new Date(Date.now() - 86_400_000)).toISOString()}::timestamptz)
    returning id`;
  return { id: (r as { id: string }).id, code };
}

export const audit = (action: string) => (before: unknown, after: unknown) => ({
  action,
  targetType: 'p9-live',
  targetId: 'x',
  requestId: `${PFX}req`,
  ip: '203.0.113.9',
  before,
  after,
});
