import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  index,
  integer,
  jsonb,
  pgTable,
  pgView,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { geographyPoint } from './geography.js';
import { users } from './users.js';

/**
 * Phase 7a domain constants. The SQL checks in 0014_temples.sql mirror these lists. (The `bookable_temples` view and
 * the staff permission check live only in the migration; `bookableTemples` below only describes the view to Drizzle.)
 */
export const TEMPLE_STATUSES = ['draft', 'onboarding', 'active', 'suspended'] as const;
export type TempleStatus = (typeof TEMPLE_STATUSES)[number];
export const LINKED_ACCOUNT_STATUSES = [
  'not_started',
  'created',
  'needs_clarification',
  'under_review',
  'activated',
  'rejected',
  'suspended',
] as const;
export type LinkedAccountStatus = (typeof LINKED_ACCOUNT_STATUSES)[number];
export const TEMPLE_DOCUMENT_KINDS = [
  'trust_deed',
  'registration_certificate',
  'society_certificate',
  'other',
] as const;
export type TempleDocumentKind = (typeof TEMPLE_DOCUMENT_KINDS)[number];
export const CHADAWA_STATUSES = ['created', 'paid', 'failed', 'refunded'] as const;
export type ChadawaStatus = (typeof CHADAWA_STATUSES)[number];
export const TRANSFER_STATUSES = ['pending', 'processed', 'failed', 'reversed'] as const;
export type TransferStatus = (typeof TRANSFER_STATUSES)[number];

const inList = (values: readonly string[]) => sql.raw(values.map((v) => `'${v}'`).join(', '));

export const temples = pgTable(
  'temples',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    slug: text('slug').notNull(),
    name: text('name').notNull(),
    nameHi: text('name_hi'),
    legalName: text('legal_name').notNull(),
    registrationNo: text('registration_no'),
    city: text('city').notNull(),
    state: text('state').notNull(),
    deitySlugs: text('deity_slugs')
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    description: text('description'),
    descriptionHi: text('description_hi'),
    images: jsonb('images').$type<string[]>().notNull().default([]),
    location: geographyPoint('location'),
    commissionBps: integer('commission_bps').notNull().default(0),
    status: text('status').$type<TempleStatus>().notNull().default('draft'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('temples_slug_key').on(t.slug),
    index('temples_status_city_idx').on(t.status, t.city),
    check('temples_status_check', sql`${t.status} in (${inList(TEMPLE_STATUSES)})`),
    check('temples_commission_check', sql`${t.commissionBps} between 0 and 10000`),
  ],
);
export type TempleRow = typeof temples.$inferSelect;

export const templeOnboarding = pgTable(
  'temple_onboarding',
  {
    templeId: uuid('temple_id')
      .primaryKey()
      .references(() => temples.id, { onDelete: 'cascade' }),
    documentKind: text('document_kind').$type<TempleDocumentKind>(),
    documentKey: text('document_key'),
    documentMime: text('document_mime'),
    documentUploadedAt: timestamp('document_uploaded_at', { withTimezone: true }),
    documentUploadedBy: uuid('document_uploaded_by').references(() => users.id, {
      onDelete: 'set null',
    }),
    bankHolderName: text('bank_holder_name'),
    bankIfsc: text('bank_ifsc'),
    /** AES-GCM envelope (PII_FIELDS.templeBankAccount). Never returned by any API, never logged. */
    bankAccountEnc: text('bank_account_enc'),
    bankLast4: text('bank_last4'),
    bankUpdatedAt: timestamp('bank_updated_at', { withTimezone: true }),
    bankVerifiedAt: timestamp('bank_verified_at', { withTimezone: true }),
    bankVerifiedBy: uuid('bank_verified_by').references(() => users.id, { onDelete: 'set null' }),
    videoNotes: text('video_notes'),
    videoVerifiedAt: timestamp('video_verified_at', { withTimezone: true }),
    videoVerifiedBy: uuid('video_verified_by').references(() => users.id, { onDelete: 'set null' }),
    activatedAt: timestamp('activated_at', { withTimezone: true }),
    activatedBy: uuid('activated_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check(
      'temple_onboarding_document_kind_check',
      sql`${t.documentKind} is null or ${t.documentKind} in (${inList(TEMPLE_DOCUMENT_KINDS)})`,
    ),
  ],
);
export type TempleOnboardingRow = typeof templeOnboarding.$inferSelect;

export const templeLinkedAccounts = pgTable(
  'temple_linked_accounts',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    templeId: uuid('temple_id')
      .notNull()
      .references(() => temples.id, { onDelete: 'cascade' }),
    providerAccountId: text('provider_account_id').notNull(),
    providerProductId: text('provider_product_id'),
    status: text('status').$type<LinkedAccountStatus>().notNull().default('created'),
    statusDetail: text('status_detail'),
    settlementSubmittedAt: timestamp('settlement_submitted_at', { withTimezone: true }),
    lastSyncedAt: timestamp('last_synced_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('temple_linked_accounts_temple_key').on(t.templeId),
    uniqueIndex('temple_linked_accounts_account_key').on(t.providerAccountId),
    check(
      'temple_linked_accounts_status_check',
      sql`${t.status} in (${inList(LINKED_ACCOUNT_STATUSES)})`,
    ),
  ],
);
export type TempleLinkedAccountRow = typeof templeLinkedAccounts.$inferSelect;

/** The view that encodes "can take money": temple active AND linked account activated. Created by the migration. */
export const bookableTemples = pgView('bookable_temples', {
  id: uuid('id').notNull(),
}).existing();

export const chadawaOfferings = pgTable(
  'chadawa_offerings',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    templeId: uuid('temple_id')
      .notNull()
      .references(() => temples.id, { onDelete: 'cascade' }),
    slug: text('slug').notNull(),
    name: text('name').notNull(),
    nameHi: text('name_hi'),
    description: text('description'),
    descriptionHi: text('description_hi'),
    /** null = custom amount inside [minPaise, maxPaise]. */
    amountPaise: integer('amount_paise'),
    minPaise: integer('min_paise').notNull(),
    maxPaise: integer('max_paise').notNull(),
    isActive: boolean('is_active').notNull().default(true),
    sort: integer('sort').notNull().default(0),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('chadawa_offerings_temple_slug_key').on(t.templeId, t.slug),
    index('chadawa_offerings_temple_idx').on(t.templeId, t.sort, t.name),
    check(
      'chadawa_offerings_range_check',
      sql`${t.minPaise} > 0 and ${t.maxPaise} >= ${t.minPaise}`,
    ),
  ],
);
export type ChadawaOfferingRow = typeof chadawaOfferings.$inferSelect;

export const chadawaConfig = pgTable(
  'chadawa_config',
  {
    version: integer('version').primaryKey().generatedByDefaultAsIdentity(),
    isActive: boolean('is_active').notNull().default(false),
    isPlaceholder: boolean('is_placeholder').notNull().default(true),
    data: jsonb('data').$type<Record<string, unknown>>().notNull(),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    note: text('note'),
  },
  (t) => [
    uniqueIndex('chadawa_config_one_active_key')
      .on(t.isActive)
      .where(sql`${t.isActive}`),
  ],
);
export type ChadawaConfigRow = typeof chadawaConfig.$inferSelect;

export const chadawaQuotes = pgTable(
  'chadawa_quotes',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    templeId: uuid('temple_id')
      .notNull()
      .references(() => temples.id, { onDelete: 'restrict' }),
    offeringId: uuid('offering_id')
      .notNull()
      .references(() => chadawaOfferings.id, { onDelete: 'restrict' }),
    offeringPaise: integer('offering_paise').notNull(),
    feePaise: integer('fee_paise').notNull(),
    feeGstPaise: integer('fee_gst_paise').notNull().default(0),
    totalPaise: integer('total_paise').notNull(),
    configVersion: integer('config_version')
      .notNull()
      .references(() => chadawaConfig.version, { onDelete: 'restrict' }),
    sankalpNames: text('sankalp_names'),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('chadawa_quotes_user_idx').on(t.userId, t.createdAt.desc()),
    index('chadawa_quotes_temple_idx').on(t.templeId),
    index('chadawa_quotes_offering_idx').on(t.offeringId),
    check('chadawa_quotes_total_check', sql`${t.totalPaise} = ${t.offeringPaise} + ${t.feePaise}`),
  ],
);
export type ChadawaQuoteRow = typeof chadawaQuotes.$inferSelect;

export const chadawaTransactions = pgTable(
  'chadawa_transactions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    reference: text('reference').notNull(),
    quoteId: uuid('quote_id')
      .notNull()
      .references(() => chadawaQuotes.id, { onDelete: 'restrict' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    templeId: uuid('temple_id')
      .notNull()
      .references(() => temples.id, { onDelete: 'restrict' }),
    offeringId: uuid('offering_id')
      .notNull()
      .references(() => chadawaOfferings.id, { onDelete: 'restrict' }),
    templeSlug: text('temple_slug').notNull(),
    templeName: text('temple_name').notNull(),
    templeNameHi: text('temple_name_hi'),
    templeLegalName: text('temple_legal_name').notNull(),
    templeRegistrationNo: text('temple_registration_no'),
    offeringName: text('offering_name').notNull(),
    offeringNameHi: text('offering_name_hi'),
    devoteeName: text('devotee_name'),
    sankalpNames: text('sankalp_names'),
    offeringPaise: integer('offering_paise').notNull(),
    feePaise: integer('fee_paise').notNull(),
    feeGstPaise: integer('fee_gst_paise').notNull().default(0),
    totalPaise: integer('total_paise').notNull(),
    status: text('status').$type<ChadawaStatus>().notNull().default('created'),
    provider: text('provider').$type<'razorpay' | 'fake'>().notNull(),
    providerOrderId: text('provider_order_id').notNull(),
    providerPaymentId: text('provider_payment_id'),
    method: text('method'),
    failureCode: text('failure_code'),
    failureReason: text('failure_reason'),
    transferAccountId: text('transfer_account_id').notNull(),
    transferId: text('transfer_id'),
    transferPaise: integer('transfer_paise').notNull(),
    transferStatus: text('transfer_status').$type<TransferStatus>().notNull().default('pending'),
    transferError: text('transfer_error'),
    transferReversedPaise: integer('transfer_reversed_paise').notNull().default(0),
    capturedAt: timestamp('captured_at', { withTimezone: true }),
    refundedPaise: integer('refunded_paise').notNull().default(0),
    refundReason: text('refund_reason'),
    refundProviderId: text('refund_provider_id'),
    refundError: text('refund_error'),
    refundedAt: timestamp('refunded_at', { withTimezone: true }),
    refundedBy: uuid('refunded_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('chadawa_transactions_reference_key').on(t.reference),
    uniqueIndex('chadawa_transactions_quote_key').on(t.quoteId),
    uniqueIndex('chadawa_transactions_order_key').on(t.providerOrderId),
    uniqueIndex('chadawa_transactions_payment_key').on(t.providerPaymentId),
    uniqueIndex('chadawa_transactions_transfer_key').on(t.transferId),
    index('chadawa_transactions_user_idx').on(t.userId, t.createdAt.desc()),
    index('chadawa_transactions_temple_idx').on(t.templeId, t.createdAt.desc()),
    index('chadawa_transactions_status_idx').on(t.status, t.createdAt.desc()),
    check('chadawa_transactions_status_check', sql`${t.status} in (${inList(CHADAWA_STATUSES)})`),
    check(
      'chadawa_transactions_transfer_status_check',
      sql`${t.transferStatus} in (${inList(TRANSFER_STATUSES)})`,
    ),
    check(
      'chadawa_transactions_amounts_check',
      sql`${t.offeringPaise} > 0 and ${t.feePaise} >= 0 and ${t.totalPaise} = ${t.offeringPaise} + ${t.feePaise}`,
    ),
    // 100% of the offering goes to the temple: the transfer can never be anything else.
    check('chadawa_transactions_transfer_check', sql`${t.transferPaise} = ${t.offeringPaise}`),
    check(
      'chadawa_transactions_reversed_check',
      sql`${t.transferReversedPaise} >= 0 and ${t.transferReversedPaise} <= ${t.transferPaise}`,
    ),
    check(
      'chadawa_transactions_refunded_check',
      sql`${t.refundedPaise} >= 0 and ${t.refundedPaise} <= ${t.totalPaise}`,
    ),
  ],
);
export type ChadawaTransactionRow = typeof chadawaTransactions.$inferSelect;

export const chadawaReceiptCounters = pgTable('chadawa_receipt_counters', {
  fiscalYear: text('fiscal_year').primaryKey(),
  lastNumber: integer('last_number').notNull().default(0),
});

export const chadawaReceipts = pgTable(
  'chadawa_receipts',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    transactionId: uuid('transaction_id')
      .notNull()
      .references(() => chadawaTransactions.id, { onDelete: 'restrict' }),
    number: text('number').notNull(),
    storageKey: text('storage_key').notNull(),
    issuedAt: timestamp('issued_at', { withTimezone: true }).notNull().defaultNow(),
    emailedAt: timestamp('emailed_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('chadawa_receipts_transaction_key').on(t.transactionId),
    uniqueIndex('chadawa_receipts_number_key').on(t.number),
  ],
);
export type ChadawaReceiptRow = typeof chadawaReceipts.$inferSelect;
