import type {
  LinkedAccountStatus,
  TempleDocumentKind,
  TempleStatus,
} from '../../../db/schema/temples.js';
import type { AuditBuilder } from '../../bookings/repositories/bookings.repository.js';
import type { TxAudit } from '../../bookings/repositories/records.js';

export const TEMPLES_REPOSITORY = Symbol('TEMPLES_REPOSITORY');
export type { AuditBuilder, TxAudit };

export interface TempleRecord {
  id: string;
  slug: string;
  name: string;
  nameHi: string | null;
  legalName: string;
  registrationNo: string | null;
  city: string;
  state: string;
  deitySlugs: string[];
  description: string | null;
  descriptionHi: string | null;
  images: string[];
  latitude: number | null;
  longitude: number | null;
  commissionBps: number;
  status: TempleStatus;
  createdAt: Date;
  updatedAt: Date;
}

/** A temple that passed `bookable_temples`, with the linked account money would go to. Internal: never serialised as is. */
export interface BookableTempleRecord extends TempleRecord {
  linkedAccountId: string;
}

export interface TempleOnboardingRecord {
  templeId: string;
  documentKind: TempleDocumentKind | null;
  documentKey: string | null;
  documentMime: string | null;
  documentUploadedAt: Date | null;
  documentUploadedBy: string | null;
  bankHolderName: string | null;
  bankIfsc: string | null;
  /** AES-GCM envelope. Only the Route settlement call decrypts it. */
  bankAccountEnc: string | null;
  bankLast4: string | null;
  bankUpdatedAt: Date | null;
  bankVerifiedAt: Date | null;
  bankVerifiedBy: string | null;
  videoNotes: string | null;
  videoVerifiedAt: Date | null;
  videoVerifiedBy: string | null;
  activatedAt: Date | null;
  activatedBy: string | null;
}

export interface LinkedAccountRecord {
  id: string;
  templeId: string;
  providerAccountId: string;
  providerProductId: string | null;
  status: LinkedAccountStatus;
  statusDetail: string | null;
  settlementSubmittedAt: Date | null;
  lastSyncedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface NewTemple {
  slug: string;
  name: string;
  nameHi: string | null;
  legalName: string;
  registrationNo: string | null;
  city: string;
  state: string;
  deitySlugs: string[];
  description: string | null;
  descriptionHi: string | null;
  images: string[];
  latitude: number | null;
  longitude: number | null;
  commissionBps: number;
}

export type TemplePatch = Partial<Omit<NewTemple, 'slug'>> & { slug?: string };

export interface PublicTempleQuery {
  city?: string;
  deity?: string;
  q?: string;
  after?: { name: string; id: string };
  /** Rows to fetch (the caller asks for limit + 1). */
  limit: number;
}

export interface AdminTempleQuery {
  status?: TempleStatus;
  q?: string;
  after?: { name: string; id: string };
  limit: number;
}

/** Slug taken (unique violation): the repository throws this, the service maps it to 409. */
export class TempleSlugTakenError extends Error {
  constructor() {
    super('temple slug taken');
    this.name = 'TempleSlugTakenError';
  }
}

export type OnboardingPatch = Partial<
  Omit<TempleOnboardingRecord, 'templeId' | 'documentUploadedAt' | 'bankUpdatedAt'>
> & { documentUploadedAt?: Date | null; bankUpdatedAt?: Date | null };

export interface LinkedAccountPatch {
  providerAccountId?: string;
  providerProductId?: string | null;
  status?: LinkedAccountStatus;
  statusDetail?: string | null;
  settlementSubmittedAt?: Date | null;
  lastSyncedAt?: Date | null;
}

/** Persistence for temples, their onboarding and their Route linked account. Tests use `InMemoryTemplesRepository`. */
export interface TemplesRepository {
  // ----------------------------------------------------------- public (all go through `bookable_temples`)
  listBookable(query: PublicTempleQuery): Promise<TempleRecord[]>;
  findBookableBySlug(slug: string): Promise<BookableTempleRecord | null>;
  findBookableById(id: string): Promise<BookableTempleRecord | null>;

  // ----------------------------------------------------------- admin
  listTemples(query: AdminTempleQuery): Promise<TempleRecord[]>;
  findTemple(id: string): Promise<TempleRecord | null>;
  /** Also creates the (empty) onboarding row. Throws `TempleSlugTakenError`. */
  createTemple(
    input: NewTemple,
    actorId: string,
    audit: AuditBuilder<TempleRecord>,
  ): Promise<TempleRecord>;
  updateTemple(
    id: string,
    patch: TemplePatch,
    actorId: string,
    audit: AuditBuilder<TempleRecord>,
  ): Promise<TempleRecord | null>;
  /**
   * Sets the status. `activate` also stamps `temple_onboarding.activated_at/by` in the same transaction. Null when the
   * temple does not exist.
   */
  setTempleStatus(
    id: string,
    status: TempleStatus,
    actorId: string,
    audit: AuditBuilder<TempleRecord>,
  ): Promise<TempleRecord | null>;

  getOnboarding(templeId: string): Promise<TempleOnboardingRecord | null>;
  patchOnboarding(
    templeId: string,
    patch: OnboardingPatch,
    actorId: string,
    audit: AuditBuilder<TempleOnboardingRecord>,
  ): Promise<TempleOnboardingRecord | null>;

  getLinkedAccount(templeId: string): Promise<LinkedAccountRecord | null>;
  findLinkedAccountByProviderId(accountId: string): Promise<LinkedAccountRecord | null>;
  findLinkedAccountByProductId(productId: string): Promise<LinkedAccountRecord | null>;
  /**
   * Creates (patch must carry `providerAccountId`) or updates the temple's linked account. `actorId` and `audit` are
   * null for a provider-driven update (webhook), which writes no admin audit row.
   */
  saveLinkedAccount(
    templeId: string,
    patch: LinkedAccountPatch,
    actorId: string | null,
    audit: AuditBuilder<LinkedAccountRecord> | null,
  ): Promise<LinkedAccountRecord>;

  /** A plain audit row (no change to write alongside), e.g. an admin viewing a document. */
  writeAudit(actorId: string, audit: TxAudit): Promise<void>;
}
