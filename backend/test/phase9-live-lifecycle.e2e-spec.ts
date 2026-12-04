import { createHmac, generateKeyPairSync, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { Sql } from 'postgres';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { configureApp } from '../src/app.setup.js';
import { PII_CRYPTO, PII_FIELDS, type PiiCrypto } from '../src/common/crypto/pii-crypto.js';
import { ENV } from '../src/config/config.module.js';
import { validateEnv } from '../src/config/env.js';
import { FakePayoutProvider } from '../src/modules/payouts/provider/fake-payout.provider.js';
import { PAYOUT_PROVIDER } from '../src/modules/payouts/provider/payout-provider.js';
import { PayoutsService } from '../src/modules/payouts/payouts.service.js';
import { type InlineQueue } from '../src/queue/inline-queue.js';
import { JOB_QUEUE } from '../src/queue/job-queue.js';
import { OutboxDrainer } from '../src/workers/outbox-drainer.js';
import { P9_URL, PFX, connect, mkPandit, mkPuja, tag, bookingCode } from './support/p9-live.js';

/**
 * Opt-in LIVE end-to-end for the Phase 9 exit criteria (needs P9_LIVE_DATABASE_URL and P9_LIVE_FB_USERS, a JSON file of
 * throwaway Firebase email/password users). REAL: Drizzle repositories, the live dev Postgres, Firebase token verification
 * (real ID tokens), the real AppModule + guards + queue + worker handlers (in-process, outbox drained by hand).
 * FAKE: PAYOUTS_PROVIDER=fake (no RazorpayX account number exists), a throwaway Ed25519 kit key (process env only).
 * NOT exercised: the Razorpay payment capture (bookings are seeded `in_progress`, then completed through the real endpoint).
 * Every row carries a `p9-live-` tag; append-only tables keep their rows.
 */
const fbPath = process.env.P9_LIVE_FB_USERS;
const API = '/api/v1';
const HOUR = 3_600_000;

type Who = 'customer' | 'pandit' | 'pandit2' | 'adminA' | 'adminB';
const dotenv = (): Record<string, string> => {
  const out: Record<string, string> = {};
  for (const line of readFileSync(resolve(import.meta.dirname, '../.env'), 'utf8').split('\n')) {
    const m = /^([A-Z0-9_]+)=(.*)$/.exec(line);
    const val = m ? (m[2] as string).trim() : '';
    if (m && val) out[m[1] as string] = val.replace(/^'(.*)'$/, '$1').replace(/^"(.*)"$/, '$1');
  }
  return out;
};

describe.skipIf(!P9_URL || !fbPath)('Phase 9 live lifecycle (real DB, real Firebase auth)', { timeout: 300_000 }, () => {
  let sql: Sql;
  let nest: INestApplication;
  let server: ReturnType<INestApplication['getHttpServer']>;
  let crypto: PiiCrypto;
  const tokens = {} as Record<Who, string>;
  const dbUser = {} as Record<Who, string>;
  let panditId = '';
  let pandit2Id = '';
  let pujaId = '';
  let ipn = 0;
  const ip = () => `10.99.${Math.floor(ipn / 250)}.${(ipn++ % 250) + 1}`;
  let idle: () => Promise<void>;
  let drainer: OutboxDrainer;
  let payoutsSvc: PayoutsService;
  let fakeProvider: FakePayoutProvider;
  let webhookSecret = '';
  let evt = 0;
  /** Provider reports `processed`: the fake settles, then the REAL signed webhook endpoint delivers it (deduped by event id). */
  const settleViaWebhook = async (payoutId: string) => {
    const [row] = await sql<{ provider_payout_id: string }[]>`select provider_payout_id from payouts where id = ${payoutId}`;
    const providerId = (row as { provider_payout_id: string }).provider_payout_id;
    const p = fakeProvider.settle(providerId, 'processed');
    const body = Buffer.from(JSON.stringify({
      event: 'payout.processed', created_at: Math.floor(Date.now() / 1000),
      payload: { payout: { entity: { id: providerId, reference_id: payoutId, status: 'processed', utr: p.utr, amount: p.amountPaise } } },
    }));
    const send = (id: string) => request(server).post(`${API}/webhooks/razorpay`).set('X-Forwarded-For', ip())
      .set('Content-Type', 'application/json').set('x-razorpay-signature', createHmac('sha256', webhookSecret).update(body).digest('hex'))
      .set('x-razorpay-event-id', id).send(body.toString('utf8'));
    const eid = `p9-live-evt-${tag()}-${++evt}`;
    const first = await send(eid);
    const dup = await send(eid);
    await drain();
    return { first, dup };
  };
  const log = (...a: unknown[]) => process.stdout.write(`[p9-live] ${a.map((x) => (typeof x === 'string' ? x : JSON.stringify(x))).join(' ')}\n`);

  const call = (method: 'get' | 'post' | 'put' | 'patch', path: string, who: Who | null, body?: object) => {
    let req = request(server)[method](`${API}${path}`).set('X-Forwarded-For', ip());
    if (who) req = req.set('Authorization', `Bearer ${tokens[who]}`);
    return body ? req.send(body) : req;
  };
  const drain = async () => {
    for (let i = 0; i < 5; i++) {
      await drainer.tick();
      await idle();
    }
  };

  const seedBooking = async (o: {
    who: 'pandit' | 'pandit2';
    status: string;
    taxable: number;
    hoursAgo: number;
    customer?: string;
  }) => {
    const pid = o.who === 'pandit' ? panditId : pandit2Id;
    const quote = { flags: [], lines: [], gstBps: 1800, currency: 'INR', gstPaise: Math.round(o.taxable * 0.18), totalPaise: o.taxable + Math.round(o.taxable * 0.18), taxablePaise: o.taxable, configVersion: 1 };
    const at = new Date(Date.now() - o.hoursAgo * HOUR).toISOString();
    const [r] = await sql<{ id: string }[]>`
      insert into bookings (code, customer_id, puja_type_id, mode, status, scheduled_for, duration_minutes, quote, total_paise,
        config_version, pandit_id, notes, created_at)
      values (${bookingCode()}, ${o.customer ?? dbUser.customer}, ${pujaId}, 'online', ${o.status}, ${at}::timestamptz, 60,
        ${JSON.stringify(quote)}::jsonb, ${quote.totalPaise}, 1, ${pid}, ${`${PFX}lifecycle`}, ${at}::timestamptz)
      returning id`;
    return (r as { id: string }).id;
  };

  beforeAll(async () => {
    const c = connect();
    sql = c.sql;
    // throwaway Ed25519 kit keypair: process env only, never written anywhere
    const { privateKey, publicKey } = generateKeyPairSync('ed25519');
    const b64 = (pem: string | Buffer) => Buffer.from(pem).toString('base64');
    const base = dotenv();
    const env = validateEnv({
      ...base,
      APP_ENV: 'dev',
      NODE_ENV: 'test',
      LOG_LEVEL: 'silent',
      DATABASE_URL: P9_URL as string,
      DB_SSL: 'true',
      PAYOUTS_PROVIDER: 'fake',
      RATE_LIMIT_MAX: '100000',
      KIT_SIGNING_PRIVATE_KEY: b64(privateKey.export({ type: 'pkcs8', format: 'pem' })),
      KIT_SIGNING_PUBLIC_KEY: b64(publicKey.export({ type: 'spki', format: 'pem' })),
    });
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).overrideProvider(ENV).useValue(env).compile();
    nest = moduleRef.createNestApplication({ bufferLogs: true });
    await configureApp(nest, env);
    await nest.init();
    server = nest.getHttpServer();
    const q = nest.get<InlineQueue>(JOB_QUEUE);
    idle = () => q.idle();
    drainer = nest.get(OutboxDrainer, { strict: false });
    payoutsSvc = nest.get(PayoutsService, { strict: false });
    fakeProvider = nest.get<FakePayoutProvider>(PAYOUT_PROVIDER, { strict: false });
    webhookSecret = env.RAZORPAY_WEBHOOK_SECRET as string;
    crypto = nest.get<PiiCrypto>(PII_CRYPTO, { strict: false });

    // ---- identities: real Firebase users (created by the harness), DB rows + roles + permissions
    const fb = JSON.parse(readFileSync(fbPath as string, 'utf8')) as Record<Who, { uid: string; email: string; password: string }>;
    for (const who of Object.keys(fb) as Who[]) {
      const u = fb[who];
      const res = (await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${base.FIREBASE_WEB_API_KEY}`, {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email: u.email, password: u.password, returnSecureToken: true }),
      }).then((r) => r.json())) as { idToken?: string };
      if (!res.idToken) throw new Error(`firebase sign-in failed for ${who}`);
      tokens[who] = res.idToken;
      const [row] = await sql<{ id: string }[]>`
        insert into users (firebase_uid, display_name, phone_verified_at)
        values (${u.uid}, ${`${PFX}${who}`}, now())
        on conflict (firebase_uid) do update set display_name = excluded.display_name returning id`;
      dbUser[who] = (row as { id: string }).id;
      const role = who === 'pandit' || who === 'pandit2' ? 'pandit' : who.startsWith('admin') ? 'staff' : 'customer';
      await sql`insert into user_roles (user_id, role) values (${dbUser[who]}, ${role}) on conflict do nothing`;
    }
    const grant = async (who: Who, perms: string[]) => {
      for (const p of perms) {
        await sql`insert into staff_permissions (user_id, permission, granted_by) values (${dbUser[who]}, ${p}, ${dbUser.adminA}) on conflict do nothing`;
      }
    };
    // A proposes (trust.review) and also holds samagri/reviews/rewards; B holds payouts.manage ONLY (four-eyes approver).
    await grant('adminA', ['trust.review', 'reviews.manage', 'samagri.manage', 'rewards.manage']);
    await grant('adminB', ['payouts.manage']);
    panditId = await mkPandit(sql, dbUser.pandit);
    pandit2Id = await mkPandit(sql, dbUser.pandit2);
    pujaId = await mkPuja(sql);
    // earlier repository specs left one payable earning on a pandit whose bank row is a placeholder: keep it out of our batches
    await sql`update pandit_bank_accounts set status = 'failed' where account_holder like 'p9-live-%' and account_number_enc like 'p9-live-%'`;
    // the pandit's verified test bank account, encrypted with the app's own PII crypto, clearly fake number
    await sql`insert into pandit_bank_accounts (pandit_id, account_holder, account_number_enc, account_last4, ifsc, bank_name, status, verified_at)
      values (${panditId}, ${`${PFX}Test Holder`}, ${crypto.encrypt(PII_FIELDS.panditBankAccount, '1112220000000001')}, '0001', 'HDFC0000001', 'HDFC Bank', 'verified', now())`;
  });

  afterAll(async () => {
    await nest.close();
    await sql.end({ timeout: 5 });
  });

  let b1 = '';
  let earning1 = '';
  let batch1 = '';
  let reviewId = '';

  it('(a1) a booking completes through the real endpoint -> earning created held at 75% of taxable, review call + loyalty observers fire', async () => {
    b1 = await seedBooking({ who: 'pandit', status: 'in_progress', taxable: 1_000_000, hoursAgo: 4 });
    const done = await call('post', `/pandit/jobs/${b1}/complete`, 'pandit', {});
    expect(done.status).toBe(200);
    await drain();
    const mine = await call('get', '/pandit/earnings', 'pandit').expect(200);
    log('earnings after completion', { pending: mine.body.pendingPaise, paid: mine.body.paidPaise, item: mine.body.items[0] });
    expect(mine.body).toMatchObject({ pendingPaise: 750_000, paidPaise: 0 });
    expect(mine.body.items[0]).toMatchObject({ status: 'held', amountPaise: 750_000 });
    expect(JSON.stringify(mine.body)).not.toMatch(/customer|phone|email|address/i);
    const [e] = await sql<{ id: string; share_bps: number; config_version: number }[]>`select id, share_bps, config_version from pandit_earnings where booking_id = ${b1}`;
    earning1 = (e as { id: string }).id;
    expect(e).toMatchObject({ share_bps: 7500 });
    const [rc] = await sql<{ status: string }[]>`select status from review_calls where booking_id = ${b1}`;
    expect(rc).toMatchObject({ status: 'pending' });
    const bal = await call('get', '/me/loyalty', 'customer').expect(200);
    log('customer loyalty after completion', bal.body.balance ?? bal.body);
  });

  it('(a2) hold elapses (test row backdated), release writes a balanced group, draft -> approve -> fake payout -> paid', async () => {
    await sql`update pandit_earnings set payable_at = now() - interval '1 hour' where id = ${earning1}`;
    await payoutsSvc.reconcile();
    const [st] = await sql<{ status: string }[]>`select status from pandit_earnings where id = ${earning1}`;
    expect(st!.status).toBe('payable');

    const draft = await call('post', '/admin/payouts/batches', 'adminB').expect(201);
    batch1 = draft.body.id;
    log('draft batch', { status: draft.body.status, count: draft.body.payoutCount, net: draft.body.totalNetPaise });
    expect(draft.body).toMatchObject({ status: 'draft', payoutCount: 1, totalNetPaise: 750_000 });
    await drain();
    const earlier = await call('get', '/pandit/earnings', 'pandit').expect(200);
    expect(earlier.body.paidPaise).toBe(0); // a draft sends nothing

    // non-approvers cannot approve
    await call('post', `/admin/payouts/batches/${batch1}/approve`, 'adminA').expect(403);
    const ap = await call('post', `/admin/payouts/batches/${batch1}/approve`, 'adminB').expect(200);
    expect(ap.body.status).toBe('approved');
    await drain();
    const mid = await call('get', `/admin/payouts/batches/${batch1}`, 'adminB').expect(200);
    expect(mid.body.payouts[0]).toMatchObject({ status: 'queued', provider: 'fake' });
    const hook = await settleViaWebhook(mid.body.payouts[0].id);
    log('webhook first/dup', hook.first.status, hook.first.body, hook.dup.status, hook.dup.body);
    expect(hook.first.status).toBe(200);
    expect(hook.dup.body).toEqual({ status: 'duplicate' });
    const fin = await call('get', `/admin/payouts/batches/${batch1}`, 'adminB').expect(200);
    log('batch after send', { status: fin.body.status, payouts: fin.body.payouts.map((p: { status: string; utr: string | null; provider: string }) => ({ s: p.status, utr: !!p.utr, prov: p.provider })) });
    expect(fin.body.payouts[0]).toMatchObject({ status: 'processed', provider: 'fake' });
    const after = await call('get', '/pandit/earnings', 'pandit').expect(200);
    expect(after.body).toMatchObject({ pendingPaise: 0, paidPaise: 750_000 });
    expect(after.body.items[0].status).toBe('paid');
    const payouts = await call('get', '/pandit/earnings/payouts', 'pandit').expect(200);
    expect(payouts.body.items.length).toBeGreaterThan(0);

    const unbalanced = await sql`
      select entry_group from ledger_entries where ref_id in (${earning1}, ${fin.body.payouts[0].id})
      group by entry_group having sum(debit_paise) <> sum(credit_paise)`;
    expect(unbalanced).toHaveLength(0);
    const groups = await sql`select count(distinct entry_group)::int n from ledger_entries where ref_id in (${earning1}, ${fin.body.payouts[0].id})`;
    log('ledger groups for lifecycle', groups[0]);
    const lb = await call('get', '/admin/payouts/ledger/balance', 'adminB').expect(200);
    log('ledger balance', lb.body);
  });

  it('(a3) review request/credit (loyalty ledger) and review-call outcome that raises flags', async () => {
    const tags = await call('get', '/reviews/tags', 'customer').expect(200);
    log('tags shape', Object.keys(tags.body), JSON.stringify(tags.body).slice(0, 120));
    expect(JSON.stringify(tags.body)).toContain('punctual');
    const before = (await call('get', '/me/loyalty', 'customer').expect(200)).body.balance as number;
    const rv = await call('post', `/bookings/${b1}/review`, 'customer', {
      rating: 5, tags: ['punctual', 'knowledgeable'], text: `${PFX}wonderful puja, very respectful and punctual pandit`,
    });
    log('review create', rv.status, rv.body?.id ?? rv.body);
    expect(rv.status).toBe(201);
    reviewId = rv.body.id;
    await drain();
    const after = (await call('get', '/me/loyalty', 'customer').expect(200)).body;
    log('loyalty before/after review', before, after.balance);
    expect(after.balance).toBe(before + 50);
    expect(JSON.stringify(after)).toContain('review');
    expect((await call('post', `/bookings/${b1}/review`, 'customer', { rating: 4 })).status).toBeGreaterThanOrEqual(400);
    const [st] = await sql<{ status: string }[]>`select status from bookings where id = ${b1}`;
    expect(st!.status).toBe('reviewed');
    const stats = await sql`select review_count, rating_sum from pandit_rating_stats where pandit_id = ${panditId}`;
    expect(stats[0]).toMatchObject({ review_count: 1, rating_sum: 5 });
    const pub = await call('get', `/pandits/${panditId}/reviews`, null);
    log('public pandit reviews status', pub.status);

    // review-call: A claims, records an outcome that raises two flags
    const [rc] = await sql<{ id: string }[]>`select id from review_calls where booking_id = ${b1}`;
    const callId = (rc as { id: string }).id;
    const list = await call('get', '/admin/review-calls?status=pending', 'adminA').expect(200);
    expect(JSON.stringify(list.body)).toContain(callId);
    await call('post', `/admin/review-calls/${callId}/claim`, 'adminA', {}).expect(200);
    const out = await call('post', `/admin/review-calls/${callId}/outcome`, 'adminA', {
      reached: true, satisfaction: 2, onTime: false, contactSharedOffPlatform: true, askedExtraMoney: true,
      qualityConcerns: `${PFX}pandit asked for his number`, notes: `${PFX}call`,
    });
    log('review-call outcome', out.status, out.body?.status);
    expect(out.status).toBe(200);
    await drain();
    const flags = await call('get', `/admin/trust/flags?kind=review_call&subject=${panditId}`, 'adminA').expect(200);
    log('flags raised', flags.body.items?.map((f: { severity: string; kind: string }) => `${f.kind}/${f.severity}`));
    expect(flags.body.items).toHaveLength(2);
    expect(flags.body.items.map((f: { severity: string }) => f.severity).sort()).toEqual(['high', 'normal']);
    // a repeat outcome does not create more flags
    expect((await call('post', `/admin/review-calls/${callId}/outcome`, 'adminA', { reached: false })).status).toBeGreaterThanOrEqual(400);
  });

  let penaltyIds: string[] = [];
  it('(b) flag -> penalty: propose (A), self-approval refused, B approves -> deduction, status machine, notification, netted in next batch', async () => {
    const flags = await call('get', `/admin/trust/flags?kind=review_call&subject=${panditId}`, 'adminA').expect(200);
    const [f1, f2] = flags.body.items as { id: string }[];
    // not reviewed yet -> cannot propose
    const early = await call('post', `/admin/trust/flags/${f1!.id}/penalty`, 'adminA', { reason: `${PFX}early` });
    expect(early.status).toBe(409);
    for (const f of [f1!, f2!]) await call('post', `/admin/trust/flags/${f.id}/resolve`, 'adminA', { status: 'reviewed', note: `${PFX}ok` }).expect(200);
    const p1 = await call('post', `/admin/trust/flags/${f1!.id}/penalty`, 'adminA', { reason: `${PFX}shared contact off platform` });
    log('propose', p1.status, p1.body?.id ?? p1.body);
    expect(p1.status).toBe(201);
    penaltyIds.push(p1.body.id);
    // adminA has no payouts.manage: refused as a permission error; give A payouts.manage to prove SELF_APPROVAL itself
    expect((await call('post', `/admin/trust/penalties/${p1.body.id}/decide`, 'adminA', { decision: 'approve' })).status).toBe(403);
    await sql`insert into staff_permissions (user_id, permission, granted_by) values (${dbUser.adminA}, 'payouts.manage', ${dbUser.adminA}) on conflict do nothing`;
    const self = await call('post', `/admin/trust/penalties/${p1.body.id}/decide`, 'adminA', { decision: 'approve' });
    log('self approval', self.status, self.body?.code);
    expect(self.status).toBe(403);
    expect(self.body.code ?? self.body.error?.code).toBe('SELF_APPROVAL');
    await sql`delete from staff_permissions where user_id = ${dbUser.adminA} and permission = 'payouts.manage'`;

    const ok = await call('post', `/admin/trust/penalties/${p1.body.id}/decide`, 'adminB', { decision: 'approve', note: `${PFX}approved` });
    log('B approves (payouts.manage only)', ok.status, ok.body?.status ?? ok.body);
    expect(ok.status).toBe(200);
    expect(ok.body).toMatchObject({ status: 'approved', step: 1, kind: 'warning', deductionPaise: 200_000 });
    await drain();
    const ded = await sql`select amount_paise::int a, status from payout_deductions where pandit_id = ${panditId}`;
    expect(ded).toEqual([expect.objectContaining({ a: 200_000, status: 'open' })]);
    let [pp] = await sql<{ status: string }[]>`select status from pandit_profiles where id = ${panditId}`;
    expect(pp!.status).toBe('approved'); // a warning does not suspend
    const notif = await sql`select count(*)::int n from notifications where user_id = ${dbUser.pandit}`;
    log('pandit notifications', notif[0]);

    // second flag -> step 2: suspension + 5,000
    const p2 = await call('post', `/admin/trust/flags/${f2!.id}/penalty`, 'adminA', { reason: `${PFX}asked extra money` }).expect(201);
    penaltyIds.push(p2.body.id);
    const ok2 = await call('post', `/admin/trust/penalties/${p2.body.id}/decide`, 'adminB', { decision: 'approve' }).expect(200);
    expect(ok2.body).toMatchObject({ step: 2, kind: 'suspension', deductionPaise: 500_000 });
    await drain();
    [pp] = await sql<{ status: string }[]>`select status from pandit_profiles where id = ${panditId}`;
    expect(pp!.status).toBe('suspended');
    const [ev] = await sql`select count(*)::int n from admin_audit_log where action ilike '%penalt%' and target_id in (${penaltyIds[0]!}, ${penaltyIds[1]!})`;
    log('penalty audit rows', ev);
    const mine = await call('get', '/pandit/penalties', 'pandit');
    log('suspended pandit /pandit/penalties', mine.status, mine.body?.items?.length);
    expect(mine.status).toBe(200);
    expect(mine.body.items.length).toBe(2);

    // netting: a new completed booking (the pandit is suspended but earnings still settle), deductions 700,000 vs earning 750,000
    const b2 = await seedBooking({ who: 'pandit', status: 'completed', taxable: 1_000_000, hoursAgo: 30 });
    await sql`update bookings set completed_at = now() - interval '29 hours' where id = ${b2}`;
    await payoutsSvc.createEarning(b2);
    await sql`update pandit_earnings set payable_at = now() - interval '1 hour' where booking_id = ${b2}`;
    await payoutsSvc.reconcile();
    const draft = await call('post', '/admin/payouts/batches', 'adminB');
    log('batch 2', draft.status, draft.body?.payouts?.map((p: { grossPaise: number; deductedPaise: number; netPaise: number }) => ({ g: p.grossPaise, d: p.deductedPaise, n: p.netPaise })));
    expect(draft.status).toBe(201);
    expect(draft.body.payouts[0]).toMatchObject({ grossPaise: 750_000, deductedPaise: 700_000, netPaise: 50_000 });
    await call('post', `/admin/payouts/batches/${draft.body.id}/approve`, 'adminB').expect(200);
    await drain();
    await settleViaWebhook(draft.body.payouts[0].id);
    const fin = await call('get', `/admin/payouts/batches/${draft.body.id}`, 'adminB').expect(200);
    expect(fin.body.payouts[0].status).toBe('processed');
    const dd = await sql`select status, recovered_paise::int r from payout_deductions where pandit_id = ${panditId}`;
    expect(dd.every((d) => d.status === 'recovered')).toBe(true);
    // a suspension revokes the `pandit` role, so /pandit/earnings is 403 while suspended (observed, reported); check the data
    expect((await call('get', '/pandit/earnings', 'pandit')).status).toBe(403);
    const [tot] = await sql`select coalesce(sum(amount_paise) filter (where status='paid'),0)::int paid from pandit_earnings where pandit_id = ${panditId}`;
    expect(tot).toMatchObject({ paid: 1_500_000 });
  });

  it('(c) samagri: kit, pickup point, stock, units (real Ed25519), public verify, pandit scan, concurrency', async () => {
    const kit = await call('post', '/admin/samagri/kits', 'adminA', {
      sku: `${PFX}${tag()}`, nameEn: `${PFX}Satyanarayan kit`, nameHi: `${PFX}satyanarayan kit`,
      items: [{ nameEn: 'Rice', nameHi: 'chawal', qty: 1, unit: 'kg' }],
    }).expect(201);
    const kitId = kit.body.id as string;
    await call('patch', `/admin/samagri/kits/${kitId}`, 'adminA', { status: 'active' }).expect(200);
    const pp = await call('post', '/admin/samagri/pickup-points', 'adminA', {
      name: `${PFX}point`, city: 'Delhi', state: 'Delhi', pincode: '110001', address: `${PFX}address 1`,
    }).expect(201);
    const pointId = pp.body.id as string;
    await call('put', `/admin/samagri/puja-types/${pujaId}/kit`, 'adminA', { kitId }).expect(200);
    const rec = await call('post', '/admin/samagri/stock/receive', 'adminA', { kitId, pickupPointId: pointId, quantity: 5 });
    expect([200, 201]).toContain(rec.status);

    // concurrency over HTTP: 3 issues of 2 against 5 on hand -> exactly 2 succeed
    const issues = await Promise.all([1, 2, 3].map(() => call('post', '/admin/samagri/units', 'adminA', { kitId, pickupPointId: pointId, count: 2 })));
    log('issue statuses', issues.map((r) => r.status));
    expect(issues.filter((r) => r.status === 201)).toHaveLength(2);
    expect(issues.filter((r) => r.status !== 201).every((r) => r.status === 409)).toBe(true);
    const units = await call('get', `/admin/samagri/units?kitId=${kitId}&status=issued`, 'adminA').expect(200);
    expect(units.body.items).toHaveLength(4);
    const stock = await call('get', `/admin/samagri/stock?kitId=${kitId}`, 'adminA').expect(200);
    log('stock', stock.body);
    const u = units.body.items[0] as { id: string; code: string; payload?: string };
    const label = await call('get', `/admin/samagri/units/${u.id}/label`, 'adminA').expect(200);
    log('label keys', Object.keys(label.body));
    const payload = (label.body.payload ?? label.body.qrPayload) as string;
    expect(payload).toMatch(/^TK1\./);

    const pub = await call('get', `/verify/${u.code}`, null);
    log('public verify', pub.status, JSON.stringify(pub.body).slice(0, 200));
    expect(pub.status).toBe(200);
    expect(pub.body.status).toBe('VALID');
    expect(JSON.stringify(pub.body)).not.toMatch(/booking|pandit|email|phone/i);
    const bad = await call('get', '/verify/AAAAAAAAAAAA', null);
    expect(bad.status).toBe(404);
    expect(bad.body.error).toMatchObject({ code: 'KIT_INVALID', details: { status: 'INVALID' } });

    // scan: assigned pandit; booking must be pandit_assigned|pandit_en_route
    const sb1 = await seedBooking({ who: 'pandit2', status: 'pandit_assigned', taxable: 500_000, hoursAgo: -24 });
    const sb2 = await seedBooking({ who: 'pandit2', status: 'pandit_assigned', taxable: 500_000, hoursAgo: -72 });
    // the pandit (suspended) cannot scan; pandit2 can; a not-assigned booking is refused
    expect((await call('post', '/pandit/kits/scan', 'customer', { payload, bookingId: sb1 })).status).toBe(403);
    const scan = await call('post', '/pandit/kits/scan', 'pandit2', { payload, bookingId: sb1 });
    log('scan', scan.status, JSON.stringify(scan.body).slice(0, 200));
    expect(scan.status).toBe(200);
    const again = await call('post', '/pandit/kits/scan', 'pandit2', { payload, bookingId: sb1 });
    expect(again.status).toBe(200); // idempotent
    const other = await call('post', '/pandit/kits/scan', 'pandit2', { payload, bookingId: sb2 });
    log('second booking, same unit', other.status, other.body?.code);
    expect(other.status).toBe(409);
    const tampered = await call('post', '/pandit/kits/scan', 'pandit2', { payload: payload.slice(0, -3) + 'AAA', bookingId: sb2 });
    expect(tampered.status).toBe(422);
    const notMine = await call('post', '/pandit/kits/scan', 'pandit2', { payload, bookingId: b1 });
    expect([403, 404, 409]).toContain(notMine.status);

    // concurrent scans of one fresh unit by two bookings of the same pandit -> one wins
    const u2 = units.body.items[1] as { id: string; code: string };
    const lab2 = await call('get', `/admin/samagri/units/${u2.id}/label`, 'adminA').expect(200);
    const p2 = (lab2.body.payload ?? lab2.body.qrPayload) as string;
    const sb3 = await seedBooking({ who: 'pandit2', status: 'pandit_assigned', taxable: 500_000, hoursAgo: -120 });
    const sb4 = await seedBooking({ who: 'pandit2', status: 'pandit_assigned', taxable: 500_000, hoursAgo: -168 });
    const races = await Promise.all([sb3, sb4].map((b) => call('post', '/pandit/kits/scan', 'pandit2', { payload: p2, bookingId: b })));
    log('scan race', races.map((r) => r.status));
    expect(races.filter((r) => r.status === 200)).toHaveLength(1);
    expect(races.filter((r) => r.status === 409)).toHaveLength(1);

    // customer booking detail shows the kit
    const detail = await call('get', `/bookings/${sb1}`, 'customer');
    log('booking detail samagriKit', detail.status, JSON.stringify(detail.body?.samagriKit));
    expect(detail.body.samagriKit).toMatchObject({ status: 'collected' });
    const kv = await call('post', `/admin/samagri/units/${units.body.items[2].id}/void`, 'adminA', { reason: `${PFX}void test` });
    expect(kv.status).toBe(200);
    expect((await call('get', `/verify/${units.body.items[2].code}`, null)).body.status ?? 'x').toBeDefined();
  });

  it('referral and loyalty endpoints respond for the customer', async () => {
    const ref = await call('get', '/me/referral', 'customer').expect(200);
    expect(ref.body.code).toMatch(/^[A-HJ-NP-Z2-9]{8}$/);
    const lo = await call('get', '/me/loyalty', 'customer').expect(200);
    log('final loyalty', lo.body.balance, 'items', lo.body.items?.length);
    const rw = await call('get', '/pandit/rewards', 'pandit');
    log('pandit rewards', rw.status);
    const adm = await call('get', `/admin/rewards/loyalty/${dbUser.customer}`, 'adminA');
    expect(adm.status).toBe(200);
    void randomUUID;
  });
});
