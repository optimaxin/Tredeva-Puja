import { randomUUID } from 'node:crypto';
import type { Sql } from 'postgres';
import { DrizzlePayoutsRepository } from '../src/modules/payouts/drizzle/drizzle-payouts.repository.js';
import { P9_URL, PFX, connect, mkBooking, mkPandit, mkUser, tag } from './support/p9-live.js';

/** Opt-in (P9_LIVE_DATABASE_URL): the REAL Drizzle payouts repository + migration 0022 triggers on the live dev DB. */
describe.skipIf(!P9_URL)('payouts repository (live Postgres)', { timeout: 180_000 }, () => {
  let sql: Sql;
  let repo: DrizzlePayoutsRepository;
  let customer: string;
  let panditId: string;
  let bankId: string;
  const audit = { requestId: `${PFX}req`, ip: '203.0.113.9' };
  const actor = { id: '' };

  beforeAll(async () => {
    const c = connect();
    sql = c.sql;
    repo = new DrizzlePayoutsRepository(c.dbService);
    customer = await mkUser(sql, 'po-customer');
    actor.id = await mkUser(sql, 'po-admin');
    const pu = await mkUser(sql, 'po-pandit');
    panditId = await mkPandit(sql, pu);
    const [b] = await sql<{ id: string }[]>`
      insert into pandit_bank_accounts (pandit_id, account_holder, account_number_enc, account_last4, ifsc, bank_name, status)
      values (${panditId}, ${`${PFX}holder`}, ${`${PFX}not-a-real-envelope`}, '0001', 'HDFC0000001', ${`${PFX}bank`}, 'verified')
      returning id`;
    bankId = (b as { id: string }).id;
  });
  afterAll(async () => {
    await sql.end({ timeout: 5 });
  });

  const groupBalanced = async (refType: string, refId: string) => {
    const rows = await sql<{ entry_group: string; d: string; c: string }[]>`
      select entry_group, sum(debit_paise)::text d, sum(credit_paise)::text c
      from ledger_entries where entry_group in (select entry_group from ledger_entries where ref_type = ${refType} and ref_id = ${refId})
      group by entry_group`;
    expect(rows.length).toBeGreaterThan(0);
    for (const r of rows) expect(r.d).toBe(r.c);
  };

  it('earning create (75% placeholder snapshot), idempotent, non-completed refused, hold release writes a balanced group', async () => {
    const bk = await mkBooking(sql, { customerId: customer, panditId, taxablePaise: 100_000 });
    const r1 = await repo.createEarningForBooking(bk.id);
    expect(r1.created).toBe(true);
    const e = r1.earning!;
    expect(e).toMatchObject({ status: 'held', amountPaise: 75_000, shareBps: 7500, taxablePaise: 100_000, kind: 'earning' });
    expect(e.payableAt.getTime() - Date.now()).toBeGreaterThan(47 * 3_600_000);
    expect((await repo.createEarningForBooking(bk.id)).created).toBe(false);
    const notDone = await mkBooking(sql, { customerId: customer, panditId, status: 'cancelled', completedAt: null });
    expect((await repo.createEarningForBooking(notDone.id)).created).toBe(false);

    const jobs = await sql`select topic, dedupe_key from outbox where dedupe_key like ${'%' + e.id + '%'}`;
    expect(jobs.length).toBeGreaterThan(0);

    expect((await repo.releaseDue(new Date(), { earningId: e.id })).released).toHaveLength(0); // still held
    await sql`update pandit_earnings set payable_at = now() - interval '1 hour' where id = ${e.id}`;
    const rel = await Promise.all([
      repo.releaseDue(new Date(), { earningId: e.id }),
      repo.releaseDue(new Date(), { earningId: e.id }),
    ]);
    expect(rel.reduce((n, r) => n + r.released.length, 0)).toBe(1);
    await groupBalanced('earning', e.id);
    const [row] = await sql<{ status: string }[]>`select status from pandit_earnings where id = ${e.id}`;
    expect(row!.status).toBe('payable');
    const t = await repo.earningTotals(panditId);
    expect(t.pendingPaise).toBeGreaterThanOrEqual(75_000);
  });

  it('draft batch nets deductions oldest-first, cancel reverses, approve + provider state settles and ledger balances', async () => {
    const bk = await mkBooking(sql, { customerId: customer, panditId, taxablePaise: 80_000 });
    const e = (await repo.createEarningForBooking(bk.id)).earning!;
    await sql`update pandit_earnings set payable_at = now() - interval '1 hour' where id = ${e.id}`;
    await repo.releaseDue(new Date(), { earningId: e.id });

    const d = await repo.createDeduction({
      panditId, amountPaise: 20_000, reason: 'adjustment', refType: 'admin', refId: `${PFX}${tag()}`,
    });
    expect(d.applied).toBe(true);
    const dup = await repo.createDeduction({
      panditId, amountPaise: 20_000, reason: 'adjustment', refType: 'admin', refId: d.deduction.refId,
    });
    expect(dup.applied).toBe(false);
    expect(dup.deduction.id).toBe(d.deduction.id);

    const draft = await repo.createDraftBatch({ batchKey: `${PFX}${tag()}`, createdBy: actor.id, minPayoutPaise: 10_000 });
    expect(draft.created).toBe(true);
    const mine = draft.batch!.payouts.find((p) => p.panditId === panditId)!;
    expect(mine).toBeTruthy();
    expect(mine.grossPaise).toBe(mine.deductedPaise + mine.netPaise);
    expect(mine.deductedPaise).toBe(20_000);
    expect(mine.bankAccountId).toBe(bankId);
    const [applied] = await sql<{ n: number }[]>`select count(*)::int n from payout_deduction_applications where payout_id = ${mine.id}`;
    expect(applied!.n).toBe(1);

    // same batchKey is idempotent
    const again = await repo.createDraftBatch({ batchKey: draft.batch!.batchKey, createdBy: actor.id, minPayoutPaise: 10_000 });
    expect(again.created).toBe(false);

    // cancel -> earnings payable again, applications gone, deduction still open
    const cancelled = await repo.cancelBatch(draft.batch!.id, actor.id, `${PFX}cancel`, audit);
    expect(cancelled.result).toBe('cancelled');
    const [er] = await sql<{ status: string }[]>`select status from pandit_earnings where id = ${e.id}`;
    expect(er!.status).toBe('payable');
    const [ap2] = await sql<{ n: number }[]>`select count(*)::int n from payout_deduction_applications where payout_id = ${mine.id}`;
    expect(ap2!.n).toBe(0);
    expect((await repo.approveBatch(draft.batch!.id, actor.id, audit)).result).toBe('not_draft');

    const draft2 = await repo.createDraftBatch({ batchKey: `${PFX}${tag()}`, createdBy: actor.id, minPayoutPaise: 10_000 });
    const batchId = draft2.batch!.id;
    const p2 = draft2.batch!.payouts.find((p) => p.panditId === panditId)!;
    // nothing sendable before approval
    expect((await repo.claimForSend(p2.id)).claimed).toBeNull();
    const approved = await Promise.all([
      repo.approveBatch(batchId, actor.id, audit),
      repo.approveBatch(batchId, actor.id, audit),
    ]);
    expect(approved.map((a) => a.result).sort()).toEqual(['approved', 'not_draft']);
    const sendRows = await sql`select 1 from outbox where topic = 'payout.send' and payload::text like ${'%' + p2.id + '%'}`;
    expect(sendRows.length).toBeGreaterThan(0);

    const claim = await repo.claimForSend(p2.id);
    expect(claim.claimed).toMatchObject({ bank: { ifsc: 'HDFC0000001' } });
    expect(claim.claimed!.idempotencyKey).toContain(p2.id);
    const fake = {
      providerPayoutId: `${PFX}pout-${tag()}`, reference: p2.id, provider: 'fake' as const, failureReason: null,
    };
    const q = await repo.applyProviderState({ ...fake, status: 'queued', utr: null });
    expect(q.payout!.status).toBe('queued');
    const proc = await repo.applyProviderState({ ...fake, status: 'processed', utr: `P9LIVE${tag()}` });
    expect(proc.changed).toBe(true);
    expect(proc.payout!.status).toBe('processed');
    // a late 'processing' never moves it backwards; processed is idempotent
    expect((await repo.applyProviderState({ ...fake, status: 'processing', utr: null })).changed).toBe(false);
    expect((await repo.applyProviderState({ ...fake, status: 'processed', utr: null })).changed).toBe(false);
    const [paid] = await sql<{ status: string }[]>`select status from pandit_earnings where id = ${e.id}`;
    expect(paid!.status).toBe('paid');
    const [ded] = await sql<{ status: string; recovered_paise: string }[]>`select status, recovered_paise from payout_deductions where id = ${d.deduction.id}`;
    expect(ded).toMatchObject({ status: 'recovered', recovered_paise: '20000' });
    await groupBalanced('payout', p2.id);
    const totals = await repo.earningTotals(panditId);
    expect(totals.paidPaise).toBeGreaterThanOrEqual(60_000);
    const bal = await repo.ledgerBalances();
    for (const b of bal) expect(Number(b.debitPaise)).toBeGreaterThanOrEqual(0);
    const batch = await repo.getBatch(batchId);
    expect(batch!.status).toBe('completed');
  });

  it('ledger triggers: an unbalanced group is rejected at COMMIT; update/delete are blocked', async () => {
    const g = randomUUID();
    const acct = `${PFX}acct`;
    await expect(
      sql.begin(async (tx) => {
        await tx`insert into ledger_entries (entry_group, account, debit_paise, credit_paise, ref_type, ref_id)
          values (${g}, ${acct}, 100, 0, 'p9-live', ${g}), (${g}, ${acct}, 0, 60, 'p9-live', ${g})`;
      }),
    ).rejects.toMatchObject({ code: '23514' });
    const [none] = await sql<{ n: number }[]>`select count(*)::int n from ledger_entries where entry_group = ${g}`;
    expect(none!.n).toBe(0);

    const g2 = randomUUID();
    await sql.begin(async (tx) => {
      await tx`insert into ledger_entries (entry_group, account, debit_paise, credit_paise, ref_type, ref_id)
        values (${g2}, ${acct}, 100, 0, 'p9-live', ${g2}), (${g2}, ${acct}, 0, 100, 'p9-live', ${g2})`;
    });
    await expect(sql`update ledger_entries set debit_paise = 1 where entry_group = ${g2}`).rejects.toMatchObject({ code: '55000' });
    await expect(sql`delete from ledger_entries where entry_group = ${g2}`).rejects.toMatchObject({ code: '55000' });
    // one-sided line violates the side check
    await expect(
      sql`insert into ledger_entries (entry_group, account, debit_paise, credit_paise, ref_type, ref_id) values (${randomUUID()}, ${acct}, 5, 5, 'p9-live', 'x')`,
    ).rejects.toThrow();
  });

  it('listings with cursors work', async () => {
    const e = await repo.listEarnings({ panditId, page: { fetchLimit: 2 } });
    expect(e.length).toBeGreaterThan(0);
    const l = await repo.listLedger({ account: `pandit_payable:${panditId}`, page: { fetchLimit: 5 } });
    expect(l.length).toBeGreaterThan(0);
    expect((await repo.listDeductions({ panditId, page: { fetchLimit: 5 } })).length).toBeGreaterThan(0);
  });
});
