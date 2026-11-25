import { createHash } from 'node:crypto';
import { HttpException, HttpStatus, Inject, Injectable } from '@nestjs/common';
import { buildPage, parsePageQuery } from '../../common/pagination/cursor.js';
import type { PujaStatus } from '../../db/schema/catalog.js';
import type { AuditMeta } from '../admin/audit/audit-context.js';
import type { AuthUser } from '../auth/auth.types.js';
import { sniffMime } from '../pandits/files.js';
import {
  IMAGE_EXTENSION,
  IMAGE_MIME_TYPES,
  MAX_IMAGE_BYTES,
  type ImageKind,
  type ImageMime,
  type TaxonomyKind,
} from './constants.js';
import type {
  AdminPujaListQueryInput,
  AliasesBody,
  CreateFestivalInput,
  CreatePujaInput,
  CreateTaxonomyInput,
  ModesBody,
  UpdateFestivalInput,
  UpdatePujaInput,
  UpdateTaxonomyInput,
} from './dto/schemas.js';
import {
  badReference,
  categoryNotFound,
  deityNotFound,
  festivalNotFound,
  imageTooLarge,
  inUse,
  invalidTransition,
  pujaNotFound,
  publishRequirementsUnmet,
  slugTaken,
  unsupportedImageType,
} from './errors.js';
import { publishProblems } from './publish-rules.js';
import { CATALOG_REPOSITORY, type CatalogRepository } from './repositories/catalog.repository.js';
import type { FestivalRecord, PujaView, TaxonomyRecord, TxAudit } from './repositories/records.js';
import { IMAGE_STORAGE, type ImageStorage } from './storage/image-storage.js';
import { catalogNorm, cleanAlias } from './text.js';
import {
  toAdminFestival,
  toAdminPuja,
  toAdminPujaListItem,
  toAdminTaxonomy,
  type AdminFestival,
  type AdminPuja,
  type AdminPujaListItem,
  type AdminTaxonomy,
} from './view.js';

const notFoundFor = (kind: TaxonomyKind) =>
  kind === 'categories' ? categoryNotFound() : deityNotFound();
const labelFor = (kind: TaxonomyKind) => (kind === 'categories' ? 'category' : 'deity');
const validation = (message: string) =>
  new HttpException({ code: 'VALIDATION_ERROR', message }, HttpStatus.BAD_REQUEST);

// Audit rows go through redactPii, which blanks any key that starts with "name": use "title".
const taxonomySummary = (t: TaxonomyRecord | null) =>
  t && {
    slug: t.slug,
    titleEn: t.nameEn,
    titleHi: t.nameHi,
    position: t.position,
    active: t.active,
    imageKey: t.imageKey,
  };
const pujaSummary = (p: PujaView | null) =>
  p && {
    slug: p.slug,
    status: p.status,
    titleEn: p.nameEn,
    titleHi: p.nameHi,
    categoryId: p.categoryId,
    deityId: p.deityId,
    modes: p.modes,
    aliasCount: p.aliases.length,
    imageKey: p.imageKey,
  };
const festivalSummary = (f: FestivalRecord | null) =>
  f && {
    slug: f.slug,
    titleEn: f.nameEn,
    startsOn: f.startsOn,
    endsOn: f.endsOn,
    published: f.published,
    pujaCount: f.pujaIds.length,
    imageKey: f.imageKey,
  };

/**
 * Admin CRUD for the catalog (permission catalog.manage is enforced on the controllers). Every write
 * commits its audit row in the same transaction. A puja must meet the publish rules to go live and cannot
 * lose its last priced mode while live.
 */
@Injectable()
export class CatalogAdminService {
  constructor(
    @Inject(CATALOG_REPOSITORY) private readonly repo: CatalogRepository,
    @Inject(IMAGE_STORAGE) private readonly storage: ImageStorage,
  ) {}

  private readonly url = (key: string | null) => (key ? this.storage.publicUrl(key) : null);

  private audit<T>(
    meta: AuditMeta,
    action: string,
    targetType: string,
    targetId: () => string,
    summary: (v: T | null) => unknown,
    extra?: unknown,
  ) {
    return (before: T | null, after: T | null): TxAudit => ({
      action,
      targetType,
      targetId: targetId(),
      requestId: meta.requestId,
      ip: meta.ip,
      before: summary(before),
      after:
        extra === undefined
          ? summary(after)
          : { ...(summary(after) as object), ...(extra as object) },
    });
  }

  // ===================================================================== taxonomy

  async listTaxonomy(kind: TaxonomyKind): Promise<{ items: AdminTaxonomy[] }> {
    const rows = await this.repo.listTaxonomy(kind, { includeInactive: true });
    return { items: rows.map((r) => toAdminTaxonomy(r, this.url)) };
  }

  async createTaxonomy(
    kind: TaxonomyKind,
    actor: AuthUser,
    input: CreateTaxonomyInput,
    meta: AuditMeta,
  ): Promise<AdminTaxonomy> {
    const r = await this.repo.createTaxonomyAudited(kind, input, actor.id, (_b, after) =>
      this.audit<TaxonomyRecord>(
        meta,
        `catalog.${labelFor(kind)}.create`,
        labelFor(kind),
        () => after?.id ?? '',
        taxonomySummary,
      )(null, after),
    );
    if (!r.ok) throw slugTaken();
    return toAdminTaxonomy(r.value, this.url);
  }

  async updateTaxonomy(
    kind: TaxonomyKind,
    actor: AuthUser,
    id: string,
    patch: UpdateTaxonomyInput,
    meta: AuditMeta,
  ): Promise<AdminTaxonomy> {
    const r = await this.repo.updateTaxonomyAudited(
      kind,
      id,
      patch,
      actor.id,
      this.audit<TaxonomyRecord>(
        meta,
        `catalog.${labelFor(kind)}.update`,
        labelFor(kind),
        () => id,
        taxonomySummary,
        { changed: Object.keys(patch) },
      ),
    );
    if (!r.ok) throw r.reason === 'slug_taken' ? slugTaken() : notFoundFor(kind);
    return toAdminTaxonomy(r.value, this.url);
  }

  async deleteTaxonomy(
    kind: TaxonomyKind,
    actor: AuthUser,
    id: string,
    meta: AuditMeta,
  ): Promise<void> {
    const r = await this.repo.deactivateTaxonomyAudited(
      kind,
      id,
      actor.id,
      this.audit<TaxonomyRecord>(
        meta,
        `catalog.${labelFor(kind)}.delete`,
        labelFor(kind),
        () => id,
        taxonomySummary,
      ),
    );
    if (!r.ok) throw r.reason === 'in_use' ? inUse(labelFor(kind)) : notFoundFor(kind);
  }

  // ===================================================================== pujas

  async listPujas(
    query: AdminPujaListQueryInput,
  ): Promise<{ items: AdminPujaListItem[]; nextCursor: string | null }> {
    const page = parsePageQuery(
      { cursor: query.cursor, limit: query.limit },
      {
        validate: (v): v is { s: string } => typeof v.s === 'string',
        defaultLimit: query.limit,
        maxLimit: 100,
      },
    );
    const rows = await this.repo.listAdminPujas({
      status: query.status,
      q: query.q,
      afterSlug: page.after?.s,
      limit: page.fetchLimit,
    });
    const result = buildPage(rows, page.limit, (last) => ({ s: last.slug }));
    return { items: result.items.map(toAdminPujaListItem), nextCursor: result.nextCursor };
  }

  async getPuja(id: string): Promise<AdminPuja> {
    const p = await this.repo.findPujaById(id);
    if (!p) throw pujaNotFound();
    return toAdminPuja(p, this.url);
  }

  async createPuja(actor: AuthUser, input: CreatePujaInput, meta: AuditMeta): Promise<AdminPuja> {
    const r = await this.repo.createPujaAudited(input, actor.id, (_b, after) =>
      this.audit<PujaView>(
        meta,
        'catalog.puja.create',
        'puja',
        () => after?.id ?? '',
        pujaSummary,
      )(null, after),
    );
    if (!r.ok) throw r.reason === 'slug_taken' ? slugTaken() : badReference('category or deity');
    return toAdminPuja(r.value, this.url);
  }

  async updatePuja(
    actor: AuthUser,
    id: string,
    patch: UpdatePujaInput,
    meta: AuditMeta,
  ): Promise<AdminPuja> {
    const r = await this.repo.updatePujaAudited(
      id,
      patch,
      actor.id,
      this.audit<PujaView>(meta, 'catalog.puja.update', 'puja', () => id, pujaSummary, {
        changed: Object.keys(patch),
      }),
    );
    if (!r.ok) {
      if (r.reason === 'slug_taken') throw slugTaken();
      if (r.reason === 'bad_reference') throw badReference('category or deity');
      throw pujaNotFound();
    }
    return toAdminPuja(r.value, this.url);
  }

  async setModes(
    actor: AuthUser,
    id: string,
    body: ModesBody,
    meta: AuditMeta,
  ): Promise<AdminPuja> {
    const r = await this.repo.replaceModesAudited(
      id,
      body.modes,
      actor.id,
      this.audit<PujaView>(meta, 'catalog.puja.modes', 'puja', () => id, pujaSummary),
    );
    if (!r.ok) {
      if (r.reason === 'would_unprice') throw publishRequirementsUnmet(['pricedMode']);
      throw pujaNotFound();
    }
    return toAdminPuja(r.value, this.url);
  }

  async setAliases(
    actor: AuthUser,
    id: string,
    body: AliasesBody,
    meta: AuditMeta,
  ): Promise<AdminPuja> {
    const seen = new Set<string>();
    const aliases: string[] = [];
    for (const raw of body.aliases) {
      const alias = cleanAlias(raw);
      const norm = catalogNorm(alias);
      if (norm === '' || seen.has(norm)) continue;
      seen.add(norm);
      aliases.push(alias);
    }
    const r = await this.repo.replaceAliasesAudited(
      id,
      aliases,
      actor.id,
      this.audit<PujaView>(meta, 'catalog.puja.aliases', 'puja', () => id, pujaSummary),
    );
    if (!r.ok) throw pujaNotFound();
    return toAdminPuja(r.value, this.url);
  }

  private async changeStatus(
    actor: AuthUser,
    id: string,
    to: PujaStatus,
    allowedFrom: readonly PujaStatus[],
    action: string,
    meta: AuditMeta,
  ): Promise<AdminPuja> {
    const r = await this.repo.setPujaStatusAudited(
      id,
      to,
      allowedFrom,
      publishProblems,
      actor.id,
      this.audit<PujaView>(meta, action, 'puja', () => id, pujaSummary),
    );
    if (!r.ok) {
      if (r.reason === 'unmet') throw publishRequirementsUnmet(r.missing ?? []);
      if (r.reason === 'invalid_transition') throw invalidTransition(r.from ?? 'unknown', to);
      throw pujaNotFound();
    }
    return toAdminPuja(r.value, this.url);
  }

  publish(actor: AuthUser, id: string, meta: AuditMeta): Promise<AdminPuja> {
    return this.changeStatus(
      actor,
      id,
      'published',
      ['draft', 'archived'],
      'catalog.puja.publish',
      meta,
    );
  }
  unpublish(actor: AuthUser, id: string, meta: AuditMeta): Promise<AdminPuja> {
    return this.changeStatus(actor, id, 'draft', ['published'], 'catalog.puja.unpublish', meta);
  }
  archive(actor: AuthUser, id: string, meta: AuditMeta): Promise<AdminPuja> {
    return this.changeStatus(
      actor,
      id,
      'archived',
      ['draft', 'published'],
      'catalog.puja.archive',
      meta,
    );
  }

  // ===================================================================== festivals

  async listFestivals(): Promise<{ items: AdminFestival[] }> {
    const rows = await this.repo.listAllFestivals();
    return { items: rows.map((f) => toAdminFestival(f, this.url)) };
  }

  async createFestival(
    actor: AuthUser,
    input: CreateFestivalInput,
    meta: AuditMeta,
  ): Promise<AdminFestival> {
    const r = await this.repo.createFestivalAudited(input, actor.id, (_b, after) =>
      this.audit<FestivalRecord>(
        meta,
        'catalog.festival.create',
        'festival',
        () => after?.id ?? '',
        festivalSummary,
      )(null, after),
    );
    if (!r.ok) throw r.reason === 'slug_taken' ? slugTaken() : badReference('puja');
    return toAdminFestival(r.value, this.url);
  }

  async updateFestival(
    actor: AuthUser,
    id: string,
    patch: UpdateFestivalInput,
    meta: AuditMeta,
  ): Promise<AdminFestival> {
    if (patch.startsOn !== undefined || patch.endsOn !== undefined) {
      const current = await this.repo.findFestivalById(id);
      if (!current) throw festivalNotFound();
      const startsOn = patch.startsOn ?? current.startsOn;
      const endsOn = patch.endsOn ?? current.endsOn;
      if (endsOn < startsOn) throw validation('endsOn must not be before startsOn');
    }
    const r = await this.repo.updateFestivalAudited(
      id,
      patch,
      actor.id,
      this.audit<FestivalRecord>(
        meta,
        'catalog.festival.update',
        'festival',
        () => id,
        festivalSummary,
        {
          changed: Object.keys(patch),
        },
      ),
    );
    if (!r.ok) {
      if (r.reason === 'slug_taken') throw slugTaken();
      if (r.reason === 'bad_reference') throw badReference('puja');
      throw festivalNotFound();
    }
    return toAdminFestival(r.value, this.url);
  }

  async deleteFestival(actor: AuthUser, id: string, meta: AuditMeta): Promise<void> {
    const r = await this.repo.deleteFestivalAudited(
      id,
      actor.id,
      this.audit<FestivalRecord>(
        meta,
        'catalog.festival.delete',
        'festival',
        () => id,
        festivalSummary,
      ),
    );
    if (!r.ok) throw festivalNotFound();
  }

  // ===================================================================== images

  /**
   * Stores an image in R2 and points the record at it. Checks (size, magic bytes that match the declared
   * type) run before any storage call; the old object is removed only after the record points at the new
   * one, and the new one is removed again if the record update fails.
   */
  async setImage(
    kind: ImageKind,
    actor: AuthUser,
    id: string,
    body: unknown,
    contentType: string,
    meta: AuditMeta,
  ): Promise<{ imageKey: string; imageUrl: string | null }> {
    if (!Buffer.isBuffer(body)) throw unsupportedImageType();
    if (body.length > MAX_IMAGE_BYTES) throw imageTooLarge(MAX_IMAGE_BYTES / (1024 * 1024));
    const declared = contentType.split(';')[0]!.trim().toLowerCase();
    const sniffed = sniffMime(body);
    if (
      !sniffed ||
      !(IMAGE_MIME_TYPES as readonly string[]).includes(sniffed) ||
      sniffed !== declared
    ) {
      throw unsupportedImageType();
    }
    const mime = sniffed as ImageMime;
    const oldKey = await this.currentImageKey(kind, id); // also 404s an unknown id
    const digest = createHash('sha256').update(body).digest('hex').slice(0, 8);
    const key = `catalog/${kind}/${id}/${digest}.${IMAGE_EXTENSION[mime]}`;

    await this.storage.put(key, body, mime);
    try {
      await this.pointAt(kind, actor, id, key, meta);
    } catch (err) {
      if (key !== oldKey) await this.storage.remove(key);
      throw err;
    }
    if (oldKey && oldKey !== key) await this.storage.remove(oldKey);
    return { imageKey: key, imageUrl: this.url(key) };
  }

  private async currentImageKey(kind: ImageKind, id: string): Promise<string | null> {
    if (kind === 'pujas') {
      const p = await this.repo.findPujaById(id);
      if (!p) throw pujaNotFound();
      return p.imageKey;
    }
    if (kind === 'festivals') {
      const f = await this.repo.findFestivalById(id);
      if (!f) throw festivalNotFound();
      return f.imageKey;
    }
    const t = await this.repo.findTaxonomy(kind, id);
    if (!t) throw notFoundFor(kind);
    return t.imageKey;
  }

  private async pointAt(
    kind: ImageKind,
    actor: AuthUser,
    id: string,
    imageKey: string,
    meta: AuditMeta,
  ): Promise<void> {
    if (kind === 'pujas') {
      const r = await this.repo.updatePujaAudited(
        id,
        { imageKey },
        actor.id,
        this.audit<PujaView>(meta, 'catalog.puja.image', 'puja', () => id, pujaSummary),
      );
      if (!r.ok) throw pujaNotFound();
    } else if (kind === 'festivals') {
      const r = await this.repo.updateFestivalAudited(
        id,
        { imageKey },
        actor.id,
        this.audit<FestivalRecord>(
          meta,
          'catalog.festival.image',
          'festival',
          () => id,
          festivalSummary,
        ),
      );
      if (!r.ok) throw festivalNotFound();
    } else {
      const r = await this.repo.updateTaxonomyAudited(
        kind,
        id,
        { imageKey },
        actor.id,
        this.audit<TaxonomyRecord>(
          meta,
          `catalog.${labelFor(kind)}.image`,
          labelFor(kind),
          () => id,
          taxonomySummary,
        ),
      );
      if (!r.ok) throw notFoundFor(kind);
    }
  }
}
