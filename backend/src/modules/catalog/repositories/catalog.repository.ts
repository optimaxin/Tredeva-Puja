import type { PujaFaqRow, PujaMode, PujaStatus } from '../../../db/schema/catalog.js';
import type { TaxonomyKind } from '../constants.js';
import type {
  FestivalRecord,
  ModeRecord,
  PujaHitRecord,
  PujaListItemRecord,
  PujaView,
  TaxonomyRecord,
  TxAudit,
} from './records.js';

export const CATALOG_REPOSITORY = Symbol('CATALOG_REPOSITORY');

export type SaveResult<T, R extends string> = { ok: true; value: T } | { ok: false; reason: R };

/** Builds the audit row from the state read INSIDE the transaction (so `before` is accurate). */
export type AuditBuilder<T> = (before: T | null, after: T | null) => TxAudit;

export interface TaxonomyInput {
  slug: string;
  nameEn: string;
  nameHi: string;
  descriptionEn: string | null;
  descriptionHi: string | null;
  position: number;
}
/** `active` and `imageKey` are only ever set by update paths (reactivate, image upload). */
export type TaxonomyPatch = Partial<TaxonomyInput> & {
  active?: boolean;
  imageKey?: string | null;
};

export interface PujaInput {
  slug: string;
  categoryId: string | null;
  deityId: string | null;
  nameEn: string;
  nameHi: string;
  shortDescriptionEn: string | null;
  shortDescriptionHi: string | null;
  descriptionEn: string | null;
  descriptionHi: string | null;
  benefitsEn: string[];
  benefitsHi: string[];
  faqs: PujaFaqRow[];
  samagriKitId: string | null;
  attributes: Record<string, unknown>;
  position: number;
}
export type PujaPatch = Partial<PujaInput> & { imageKey?: string | null };

export interface FestivalInput {
  slug: string;
  nameEn: string;
  nameHi: string;
  descriptionEn: string | null;
  descriptionHi: string | null;
  startsOn: string;
  endsOn: string;
  published: boolean;
  pujaIds: string[];
}
export type FestivalPatch = Partial<FestivalInput> & { imageKey?: string | null };

export interface PublishedListQuery {
  categorySlug?: string;
  deitySlug?: string;
  mode?: PujaMode;
  after?: { position: number; slug: string };
  /** Rows to return (the service asks for limit + 1). */
  limit: number;
}

export interface SearchQuery {
  /** `catalogNorm(q)` and `catalogCompact(q)` of the user's text (already NFC). */
  norm: string;
  compact: string;
  limit: number;
}

export interface AdminPujaListQuery {
  status?: PujaStatus;
  q?: string;
  afterSlug?: string;
  limit: number;
}

export type StatusChangeResult =
  | { ok: true; value: PujaView }
  | {
      ok: false;
      reason: 'not_found' | 'invalid_transition' | 'unmet';
      from?: PujaStatus;
      missing?: string[];
    };

export interface CatalogRepository {
  // ---------------------------------------------------------------- public reads
  listTaxonomy(kind: TaxonomyKind, opts: { includeInactive: boolean }): Promise<TaxonomyRecord[]>;
  listPublishedFestivals(): Promise<FestivalRecord[]>;
  findPublishedFestival(slug: string): Promise<FestivalRecord | null>;
  listPublishedPujas(query: PublishedListQuery): Promise<PujaView[]>;
  searchPublishedPujas(query: SearchQuery): Promise<PujaHitRecord[]>;
  listPublishedSlugs(): Promise<{ slug: string; updatedAt: Date }[]>;
  findPublishedPuja(slug: string): Promise<PujaView | null>;
  /** The CURRENT slug of a published puja that once had `slug`, else null. */
  findCurrentSlug(retiredSlug: string): Promise<string | null>;
  /** Published pujas by id, in the order of `ids`; unknown or unpublished ids are skipped. */
  findPublishedPujasByIds(ids: string[]): Promise<PujaView[]>;
  /** Published pujas of the same category, else the same deity, excluding `pujaId`. */
  findRelated(
    pujaId: string,
    categoryId: string | null,
    deityId: string | null,
    limit: number,
  ): Promise<PujaView[]>;

  // ---------------------------------------------------------------- admin: taxonomy
  findTaxonomy(kind: TaxonomyKind, id: string): Promise<TaxonomyRecord | null>;
  createTaxonomyAudited(
    kind: TaxonomyKind,
    input: TaxonomyInput,
    actorId: string,
    audit: AuditBuilder<TaxonomyRecord>,
  ): Promise<SaveResult<TaxonomyRecord, 'slug_taken'>>;
  updateTaxonomyAudited(
    kind: TaxonomyKind,
    id: string,
    patch: TaxonomyPatch,
    actorId: string,
    audit: AuditBuilder<TaxonomyRecord>,
  ): Promise<SaveResult<TaxonomyRecord, 'slug_taken' | 'not_found'>>;
  /** Soft delete (`active = false`). `in_use` when any puja (any status) references it. */
  deactivateTaxonomyAudited(
    kind: TaxonomyKind,
    id: string,
    actorId: string,
    audit: AuditBuilder<TaxonomyRecord>,
  ): Promise<SaveResult<TaxonomyRecord, 'not_found' | 'in_use'>>;

  // ---------------------------------------------------------------- admin: pujas
  listAdminPujas(query: AdminPujaListQuery): Promise<PujaListItemRecord[]>;
  findPujaById(id: string): Promise<PujaView | null>;
  createPujaAudited(
    input: PujaInput,
    actorId: string,
    audit: AuditBuilder<PujaView>,
  ): Promise<SaveResult<PujaView, 'slug_taken' | 'bad_reference'>>;
  /** A changed slug of a published puja writes the old one to the slug history, atomically. */
  updatePujaAudited(
    id: string,
    patch: PujaPatch,
    actorId: string,
    audit: AuditBuilder<PujaView>,
  ): Promise<SaveResult<PujaView, 'slug_taken' | 'bad_reference' | 'not_found'>>;
  /** Replaces the whole list. `would_unprice` when the puja is published and no priced mode would remain. */
  replaceModesAudited(
    id: string,
    modes: ModeRecord[],
    actorId: string,
    audit: AuditBuilder<PujaView>,
  ): Promise<SaveResult<PujaView, 'not_found' | 'would_unprice'>>;
  replaceAliasesAudited(
    id: string,
    aliases: string[],
    actorId: string,
    audit: AuditBuilder<PujaView>,
  ): Promise<SaveResult<PujaView, 'not_found'>>;
  /**
   * Moves the puja to `to` (draft/published/archived) when its current status is in `allowedFrom`
   * (else `invalid_transition`). For `published`, `check` runs INSIDE the transaction on the current
   * state and returns the unmet requirements (empty = ok). Setting the status it already has is a
   * no-op that writes no audit row.
   */
  setPujaStatusAudited(
    id: string,
    to: PujaStatus,
    allowedFrom: readonly PujaStatus[],
    check: (puja: PujaView) => string[],
    actorId: string,
    audit: AuditBuilder<PujaView>,
  ): Promise<StatusChangeResult>;

  // ---------------------------------------------------------------- admin: festivals
  listAllFestivals(): Promise<FestivalRecord[]>;
  findFestivalById(id: string): Promise<FestivalRecord | null>;
  createFestivalAudited(
    input: FestivalInput,
    actorId: string,
    audit: AuditBuilder<FestivalRecord>,
  ): Promise<SaveResult<FestivalRecord, 'slug_taken' | 'bad_reference'>>;
  updateFestivalAudited(
    id: string,
    patch: FestivalPatch,
    actorId: string,
    audit: AuditBuilder<FestivalRecord>,
  ): Promise<SaveResult<FestivalRecord, 'slug_taken' | 'bad_reference' | 'not_found'>>;
  deleteFestivalAudited(
    id: string,
    actorId: string,
    audit: AuditBuilder<FestivalRecord>,
  ): Promise<SaveResult<FestivalRecord, 'not_found'>>;
}
