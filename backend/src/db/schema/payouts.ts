import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  check,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import {
  BATCH_STATUSES,
  DEDUCTION_REASONS,
  DEDUCTION_REF_TYPES,
  DEDUCTION_STATUSES,
  EARNING_KINDS,
  EARNING_STATUSES,
  PAYOUT_PROVIDERS,
  PAYOUT_STATUSES,
  type BatchStatus,
  type DeductionStatus,
  type EarningKind,
  type EarningStatus,
  type PayoutConfigData,
  type PayoutProviderName,
  type PayoutStatus,
} from '../../modules/payouts/constants.js';
import { bookings } from './bookings.js';
import { panditBankAccounts, panditProfiles } from './pandits.js';
import { users } from './users.js';

/** Phase 9b. The SQL in 0022_payouts.sql mirrors this file (checks, indexes, the ledger triggers live only in SQL). */
const inList = (values: readonly string[]) => sql.raw(values.map((v) => `'${v}'`).join(', '));

export const payoutConfig = pgTable(
  'payout_config',
  {
    version: integer('version').primaryKey().generatedByDefaultAsIdentity(),
    isActive: boolean('is_active').notNull().default(false),
    isPlaceholder: boolean('is_placeholder').notNull().default(true),
    data: jsonb('data').$type<PayoutConfigData>().notNull(),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    note: text('note'),
  },
  (t) => [
    uniqueIndex('payout_config_one_active_key')
      .on(t.isActive)
      .where(sql`${t.isActive}`),
    check('payout_config_data_check', sql`jsonb_typeof(${t.data}) = 'object'`),
  ],
);

export const payoutBatches = pgTable(
  'payout_batches',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    batchKey: text('batch_key').notNull(),
    status: text('status').$type<BatchStatus>().notNull().default('draft'),
    payoutCount: integer('payout_count').notNull().default(0),
    totalNetPaise: bigint('total_net_paise', { mode: 'number' }).notNull().default(0),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    approvedBy: uuid('approved_by').references(() => users.id, { onDelete: 'set null' }),
    approvedAt: timestamp('approved_at', { withTimezone: true }),
    cancelledAt: timestamp('cancelled_at', { withTimezone: true }),
    cancelReason: text('cancel_reason'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('payout_batches_key').on(t.batchKey),
    index('payout_batches_status_idx').on(t.status, t.createdAt),
    check('payout_batches_status_check', sql`${t.status} in (${inList(BATCH_STATUSES)})`),
    check('payout_batches_totals_check', sql`${t.payoutCount} >= 0 and ${t.totalNetPaise} >= 0`),
  ],
);

export const payouts = pgTable(
  'payouts',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    batchId: uuid('batch_id')
      .notNull()
      .references(() => payoutBatches.id, { onDelete: 'restrict' }),
    panditId: uuid('pandit_id')
      .notNull()
      .references(() => panditProfiles.id, { onDelete: 'restrict' }),
    bankAccountId: uuid('bank_account_id').references(() => panditBankAccounts.id, {
      onDelete: 'set null',
    }),
    grossPaise: bigint('gross_paise', { mode: 'number' }).notNull(),
    deductedPaise: bigint('deducted_paise', { mode: 'number' }).notNull().default(0),
    netPaise: bigint('net_paise', { mode: 'number' }).notNull(),
    status: text('status').$type<PayoutStatus>().notNull().default('scheduled'),
    provider: text('provider').$type<PayoutProviderName>().notNull().default('none'),
    providerPayoutId: text('provider_payout_id'),
    utr: text('utr'),
    failureReason: text('failure_reason'),
    keySeq: integer('key_seq').notNull().default(0),
    sendTries: integer('send_tries').notNull().default(0),
    ledgered: boolean('ledgered').notNull().default(false),
    sentAt: timestamp('sent_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('payouts_batch_pandit_key').on(t.batchId, t.panditId),
    uniqueIndex('payouts_provider_payout_key')
      .on(t.providerPayoutId)
      .where(sql`${t.providerPayoutId} is not null`),
    index('payouts_pandit_idx').on(t.panditId, t.createdAt),
    index('payouts_status_idx').on(t.status, t.updatedAt),
    check('payouts_status_check', sql`${t.status} in (${inList(PAYOUT_STATUSES)})`),
    check('payouts_provider_check', sql`${t.provider} in (${inList(PAYOUT_PROVIDERS)})`),
    check(
      'payouts_amounts_check',
      sql`${t.grossPaise} > 0 and ${t.deductedPaise} >= 0 and ${t.netPaise} >= 0 and ${t.grossPaise} = ${t.deductedPaise} + ${t.netPaise}`,
    ),
  ],
);

export const panditEarnings = pgTable(
  'pandit_earnings',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    panditId: uuid('pandit_id')
      .notNull()
      .references(() => panditProfiles.id, { onDelete: 'restrict' }),
    bookingId: uuid('booking_id').references(() => bookings.id, { onDelete: 'restrict' }),
    kind: text('kind').$type<EarningKind>().notNull().default('earning'),
    status: text('status').$type<EarningStatus>().notNull().default('held'),
    configVersion: integer('config_version').references(() => payoutConfig.version, {
      onDelete: 'restrict',
    }),
    taxablePaise: bigint('taxable_paise', { mode: 'number' }),
    shareBps: integer('share_bps'),
    amountPaise: bigint('amount_paise', { mode: 'number' }).notNull(),
    payableAt: timestamp('payable_at', { withTimezone: true }).notNull(),
    refType: text('ref_type'),
    refId: text('ref_id'),
    payoutId: uuid('payout_id').references(() => payouts.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('pandit_earnings_booking_key').on(t.bookingId),
    uniqueIndex('pandit_earnings_bonus_ref_key')
      .on(t.refType, t.refId)
      .where(sql`${t.kind} = 'bonus'`),
    index('pandit_earnings_pandit_idx').on(t.panditId, t.status, t.createdAt),
    index('pandit_earnings_due_idx')
      .on(t.payableAt)
      .where(sql`${t.status} = 'held'`),
    index('pandit_earnings_payout_idx')
      .on(t.payoutId)
      .where(sql`${t.payoutId} is not null`),
    check('pandit_earnings_kind_check', sql`${t.kind} in (${inList(EARNING_KINDS)})`),
    check('pandit_earnings_status_check', sql`${t.status} in (${inList(EARNING_STATUSES)})`),
    check('pandit_earnings_amount_check', sql`${t.amountPaise} >= 0`),
    check(
      'pandit_earnings_shape_check',
      sql`(${t.kind} = 'earning' and ${t.bookingId} is not null and ${t.configVersion} is not null and ${t.taxablePaise} is not null and ${t.shareBps} is not null)
        or (${t.kind} = 'bonus' and ${t.bookingId} is null and ${t.refType} is not null and ${t.refId} is not null)`,
    ),
  ],
);

export const payoutDeductions = pgTable(
  'payout_deductions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    panditId: uuid('pandit_id')
      .notNull()
      .references(() => panditProfiles.id, { onDelete: 'restrict' }),
    amountPaise: bigint('amount_paise', { mode: 'number' }).notNull(),
    recoveredPaise: bigint('recovered_paise', { mode: 'number' }).notNull().default(0),
    reason: text('reason').notNull(),
    refType: text('ref_type').notNull(),
    refId: text('ref_id').notNull(),
    status: text('status').$type<DeductionStatus>().notNull().default('open'),
    waivedBy: uuid('waived_by').references(() => users.id, { onDelete: 'set null' }),
    waiveReason: text('waive_reason'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('payout_deductions_ref_key').on(t.reason, t.refType, t.refId),
    index('payout_deductions_pandit_idx').on(t.panditId, t.status, t.createdAt),
    check('payout_deductions_reason_check', sql`${t.reason} in (${inList(DEDUCTION_REASONS)})`),
    check(
      'payout_deductions_ref_type_check',
      sql`${t.refType} in (${inList(DEDUCTION_REF_TYPES)})`,
    ),
    check('payout_deductions_status_check', sql`${t.status} in (${inList(DEDUCTION_STATUSES)})`),
    check(
      'payout_deductions_amounts_check',
      sql`${t.amountPaise} > 0 and ${t.recoveredPaise} >= 0 and ${t.recoveredPaise} <= ${t.amountPaise}`,
    ),
  ],
);

export const payoutDeductionApplications = pgTable(
  'payout_deduction_applications',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    deductionId: uuid('deduction_id')
      .notNull()
      .references(() => payoutDeductions.id, { onDelete: 'restrict' }),
    payoutId: uuid('payout_id')
      .notNull()
      .references(() => payouts.id, { onDelete: 'restrict' }),
    amountPaise: bigint('amount_paise', { mode: 'number' }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('payout_deduction_apps_key').on(t.deductionId, t.payoutId),
    index('payout_deduction_apps_payout_idx').on(t.payoutId),
    check('payout_deduction_apps_amount_check', sql`${t.amountPaise} > 0`),
  ],
);

export const ledgerEntries = pgTable(
  'ledger_entries',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedByDefaultAsIdentity(),
    entryGroup: uuid('entry_group').notNull(),
    account: text('account').notNull(),
    debitPaise: bigint('debit_paise', { mode: 'number' }).notNull().default(0),
    creditPaise: bigint('credit_paise', { mode: 'number' }).notNull().default(0),
    refType: text('ref_type').notNull(),
    refId: text('ref_id').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('ledger_entries_group_idx').on(t.entryGroup),
    index('ledger_entries_account_idx').on(t.account, t.id),
    index('ledger_entries_ref_idx').on(t.refType, t.refId),
    check(
      'ledger_entries_side_check',
      sql`(${t.debitPaise} > 0 and ${t.creditPaise} = 0) or (${t.creditPaise} > 0 and ${t.debitPaise} = 0)`,
    ),
  ],
);

export type PayoutConfigRow = typeof payoutConfig.$inferSelect;
export type PanditEarningRow = typeof panditEarnings.$inferSelect;
export type PayoutDeductionRow = typeof payoutDeductions.$inferSelect;
export type PayoutBatchRow = typeof payoutBatches.$inferSelect;
export type PayoutRow = typeof payouts.$inferSelect;
export type LedgerEntryRow = typeof ledgerEntries.$inferSelect;
