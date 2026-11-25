/* eslint-disable @typescript-eslint/require-await -- in-memory fake: async only to satisfy the repository interface */
import { randomUUID } from 'node:crypto';
import type { PujaStatus } from '../../../db/schema/catalog.js';
import type { TaxonomyKind } from '../constants.js';
import type {
  AdminPujaListQuery,
  AuditBuilder,
  CatalogRepository,
  FestivalInput,
  FestivalPatch,
  PublishedListQuery,
  PujaInput,
  PujaPatch,
  SaveResult,
  SearchQuery,
  StatusChangeResult,
  TaxonomyInput,
  TaxonomyPatch,
} from '../repositories/catalog.repository.js';
import type {
  FestivalRecord,
  ModeRecord,
  PujaHitRecord,
  PujaListItemRecord,
  PujaRecord,
  PujaView,
  TaxonomyRecord,
  TxAudit,
} from '../repositories/records.js';
import { catalogNorm } from '../text.js';
import { scorePuja } from './ranking.js';

type TaxRow = Omit<TaxonomyRecord, 'pujaCount'> & { createdAt: Date };
const MODE_ORDER: Record<string, number> = { offline: 0, online: 1 };
const strip = <T extends object>(obj: T): Partial<T> =>
  Object.fromEntries(Object.entries(obj).filter(([, v]) => v !== undefined)) as Partial<T>;

/** In-memory CatalogRepository with the same semantics as the Drizzle one (tests only). */
export class InMemoryCatalogRepository implements CatalogRepository {
  readonly categories = new Map<string, TaxRow>();
  readonly deities = new Map<string, TaxRow>();
  readonly pujas = new Map<string, PujaRecord>();
  readonly modes = new Map<string, ModeRecord[]>();
  readonly aliases = new Map<string, string[]>();
  /** retired slug -> puja id */
  readonly slugHistory = new Map<string, string>();
  readonly festivals = new Map<string, Omit<FestivalRecord, never>>();
  readonly audits: (TxAudit & { actorId: string })[] = [];
  /** Throw from the next audited write (to prove nothing is half-applied). */
  auditFault: Error | null = null;

  private audit(actorId: string, a: TxAudit): void {
    if (this.auditFault) throw this.auditFault;
    this.audits.push({ ...structuredClone(a), actorId });
  }

  private tax(kind: TaxonomyKind) {
    return kind === 'categories' ? this.categories : this.deities;
  }

  private taxRecord(kind: TaxonomyKind, row: TaxRow): TaxonomyRecord {
    const fk = kind === 'categories' ? 'categoryId' : 'deityId';
    const pujaCount = [...this.pujas.values()].filter(
      (p) => p[fk] === row.id && p.status === 'published',
    ).length;
    return {
      id: row.id,
      slug: row.slug,
      nameEn: row.nameEn,
      nameHi: row.nameHi,
      descriptionEn: row.descriptionEn,
      descriptionHi: row.descriptionHi,
      imageKey: row.imageKey,
      position: row.position,
      active: row.active,
      pujaCount,
    };
  }

  private view(p: PujaRecord): PujaView {
    const ref = (m: Map<string, TaxRow>, id: string | null) => {
      const r = id ? m.get(id) : undefined;
      return r ? { id: r.id, slug: r.slug, nameEn: r.nameEn, nameHi: r.nameHi } : null;
    };
    return structuredClone({
      ...p,
      category: ref(this.categories, p.categoryId),
      deity: ref(this.deities, p.deityId),
      modes: [...(this.modes.get(p.id) ?? [])].sort(
        (a, b) => MODE_ORDER[a.mode]! - MODE_ORDER[b.mode]!,
      ),
      // Same order as `order by alias_norm collate "C"` (code point order).
      aliases: [...(this.aliases.get(p.id) ?? [])].sort((a, b) =>
        catalogNorm(a) < catalogNorm(b) ? -1 : 1,
      ),
    });
  }

  private published(): PujaRecord[] {
    return [...this.pujas.values()].filter((p) => p.status === 'published');
  }

  private touch(p: PujaRecord): void {
    p.updatedAt = new Date();
  }

  // ------------------------------------------------------------------ public reads
  async listTaxonomy(kind: TaxonomyKind, opts: { includeInactive: boolean }) {
    return [...this.tax(kind).values()]
      .filter((r) => opts.includeInactive || r.active)
      .sort((a, b) => a.position - b.position || a.slug.localeCompare(b.slug))
      .map((r) => this.taxRecord(kind, r));
  }

  async findTaxonomy(kind: TaxonomyKind, id: string) {
    const r = this.tax(kind).get(id);
    return r ? this.taxRecord(kind, r) : null;
  }

  async listPublishedFestivals() {
    return [...this.festivals.values()]
      .filter((f) => f.published)
      .sort((a, b) => a.startsOn.localeCompare(b.startsOn) || a.slug.localeCompare(b.slug))
      .map((f) => structuredClone(f));
  }

  async findPublishedFestival(slug: string) {
    const f = [...this.festivals.values()].find((x) => x.slug === slug && x.published);
    return f ? structuredClone(f) : null;
  }

  async listPublishedPujas(q: PublishedListQuery) {
    let rows = this.published();
    if (q.categorySlug) {
      const c = [...this.categories.values()].find((x) => x.slug === q.categorySlug && x.active);
      rows = rows.filter((p) => c && p.categoryId === c.id);
    }
    if (q.deitySlug) {
      const d = [...this.deities.values()].find((x) => x.slug === q.deitySlug && x.active);
      rows = rows.filter((p) => d && p.deityId === d.id);
    }
    if (q.mode)
      rows = rows.filter((p) => (this.modes.get(p.id) ?? []).some((m) => m.mode === q.mode));
    rows.sort((a, b) => a.position - b.position || (a.slug < b.slug ? -1 : 1));
    if (q.after) {
      const { position, slug } = q.after;
      rows = rows.filter(
        (p) => p.position > position || (p.position === position && p.slug > slug),
      );
    }
    return rows.slice(0, q.limit).map((p) => this.view(p));
  }

  async searchPublishedPujas(q: SearchQuery): Promise<PujaHitRecord[]> {
    if (q.norm === '' || q.compact === '') return [];
    const hits: (PujaHitRecord & { position: number; slug: string })[] = [];
    for (const p of this.published()) {
      const aliases = (this.aliases.get(p.id) ?? []).map((alias) => ({
        alias,
        norm: catalogNorm(alias),
      }));
      const wordList = (s: string | null) => catalogNorm(s ?? '').split(' ');
      const textMatch = [p.nameEn, p.nameHi, p.shortDescriptionEn, p.shortDescriptionHi].some((s) =>
        wordList(s).includes(q.norm),
      );
      const scored = scorePuja(
        [catalogNorm(p.nameEn), catalogNorm(p.nameHi)],
        aliases,
        q.norm,
        q.compact,
        textMatch,
      );
      if (scored) {
        hits.push({
          puja: this.view(p),
          matchedAlias: scored.matchedAlias,
          score: scored.score,
          position: p.position,
          slug: p.slug,
        });
      }
    }
    hits.sort((a, b) => b.score - a.score || a.position - b.position || (a.slug < b.slug ? -1 : 1));
    return hits.slice(0, q.limit).map(({ position: _p, slug: _s, ...h }) => h);
  }

  async listPublishedSlugs() {
    return this.published()
      .sort((a, b) => a.position - b.position || (a.slug < b.slug ? -1 : 1))
      .map((p) => ({ slug: p.slug, updatedAt: p.updatedAt }));
  }

  async findPublishedPuja(slug: string) {
    const p = this.published().find((x) => x.slug === slug);
    return p ? this.view(p) : null;
  }

  async findCurrentSlug(retired: string) {
    const id = this.slugHistory.get(retired);
    const p = id ? this.pujas.get(id) : undefined;
    return p && p.status === 'published' ? p.slug : null;
  }

  async findPublishedPujasByIds(ids: string[]) {
    return ids.flatMap((id) => {
      const p = this.pujas.get(id);
      return p && p.status === 'published' ? [this.view(p)] : [];
    });
  }

  async findRelated(
    pujaId: string,
    categoryId: string | null,
    deityId: string | null,
    limit: number,
  ) {
    const out: PujaRecord[] = [];
    const take = (pred: (p: PujaRecord) => boolean) => {
      const rows = this.published()
        .filter((p) => p.id !== pujaId && !out.includes(p) && pred(p))
        .sort((a, b) => a.position - b.position || (a.slug < b.slug ? -1 : 1));
      out.push(...rows.slice(0, limit - out.length));
    };
    if (categoryId) take((p) => p.categoryId === categoryId);
    if (deityId && out.length < limit) take((p) => p.deityId === deityId);
    return out.map((p) => this.view(p));
  }

  // ------------------------------------------------------------------ admin: taxonomy
  async createTaxonomyAudited(
    kind: TaxonomyKind,
    input: TaxonomyInput,
    actorId: string,
    audit: AuditBuilder<TaxonomyRecord>,
  ): Promise<SaveResult<TaxonomyRecord, 'slug_taken'>> {
    if ([...this.tax(kind).values()].some((r) => r.slug === input.slug)) {
      return { ok: false, reason: 'slug_taken' };
    }
    const row: TaxRow = {
      id: randomUUID(),
      ...input,
      imageKey: null,
      active: true,
      createdAt: new Date(),
    };
    const after = this.taxRecord(kind, row);
    this.audit(actorId, audit(null, after));
    this.tax(kind).set(row.id, row);
    return { ok: true, value: after };
  }

  async updateTaxonomyAudited(
    kind: TaxonomyKind,
    id: string,
    patch: TaxonomyPatch,
    actorId: string,
    audit: AuditBuilder<TaxonomyRecord>,
  ): Promise<SaveResult<TaxonomyRecord, 'slug_taken' | 'not_found'>> {
    const row = this.tax(kind).get(id);
    if (!row) return { ok: false, reason: 'not_found' };
    if (
      patch.slug &&
      [...this.tax(kind).values()].some((r) => r.slug === patch.slug && r.id !== id)
    ) {
      return { ok: false, reason: 'slug_taken' };
    }
    const before = this.taxRecord(kind, row);
    const next = { ...row, ...strip(patch) };
    const after = this.taxRecord(kind, next);
    this.audit(actorId, audit(before, after));
    this.tax(kind).set(id, next);
    return { ok: true, value: after };
  }

  async deactivateTaxonomyAudited(
    kind: TaxonomyKind,
    id: string,
    actorId: string,
    audit: AuditBuilder<TaxonomyRecord>,
  ): Promise<SaveResult<TaxonomyRecord, 'not_found' | 'in_use'>> {
    const row = this.tax(kind).get(id);
    if (!row) return { ok: false, reason: 'not_found' };
    const fk = kind === 'categories' ? 'categoryId' : 'deityId';
    if ([...this.pujas.values()].some((p) => p[fk] === id)) return { ok: false, reason: 'in_use' };
    const before = this.taxRecord(kind, row);
    const next = { ...row, active: false };
    const after = this.taxRecord(kind, next);
    this.audit(actorId, audit(before, after));
    this.tax(kind).set(id, next);
    return { ok: true, value: after };
  }

  // ------------------------------------------------------------------ admin: pujas
  async listAdminPujas(q: AdminPujaListQuery): Promise<PujaListItemRecord[]> {
    const needle = q.q?.trim().toLowerCase();
    return [...this.pujas.values()]
      .filter((p) => !q.status || p.status === q.status)
      .filter(
        (p) =>
          !needle ||
          p.slug.includes(needle) ||
          p.nameEn.toLowerCase().includes(needle) ||
          p.nameHi.toLowerCase().includes(needle),
      )
      .filter((p) => !q.afterSlug || p.slug > q.afterSlug)
      .sort((a, b) => (a.slug < b.slug ? -1 : 1))
      .slice(0, q.limit)
      .map((p) => ({
        id: p.id,
        slug: p.slug,
        status: p.status,
        nameEn: p.nameEn,
        nameHi: p.nameHi,
        categoryId: p.categoryId,
        deityId: p.deityId,
        priced: (this.modes.get(p.id) ?? []).some((m) => m.basePricePaise !== null),
        updatedAt: p.updatedAt,
      }));
  }

  async findPujaById(id: string) {
    const p = this.pujas.get(id);
    return p ? this.view(p) : null;
  }

  private refsOk(categoryId: string | null | undefined, deityId: string | null | undefined) {
    return (
      (!categoryId || this.categories.has(categoryId)) && (!deityId || this.deities.has(deityId))
    );
  }

  async createPujaAudited(
    input: PujaInput,
    actorId: string,
    audit: AuditBuilder<PujaView>,
  ): Promise<SaveResult<PujaView, 'slug_taken' | 'bad_reference'>> {
    if (
      [...this.pujas.values()].some((p) => p.slug === input.slug) ||
      this.slugHistory.has(input.slug)
    ) {
      return { ok: false, reason: 'slug_taken' };
    }
    if (!this.refsOk(input.categoryId, input.deityId))
      return { ok: false, reason: 'bad_reference' };
    const now = new Date();
    const rec: PujaRecord = {
      id: randomUUID(),
      status: 'draft',
      imageKey: null,
      publishedAt: null,
      createdAt: now,
      updatedAt: now,
      ...structuredClone(input),
    };
    const after = this.view(rec);
    this.audit(actorId, audit(null, after));
    this.pujas.set(rec.id, rec);
    return { ok: true, value: after };
  }

  async updatePujaAudited(
    id: string,
    patch: PujaPatch,
    actorId: string,
    audit: AuditBuilder<PujaView>,
  ): Promise<SaveResult<PujaView, 'slug_taken' | 'bad_reference' | 'not_found'>> {
    const cur = this.pujas.get(id);
    if (!cur) return { ok: false, reason: 'not_found' };
    if (!this.refsOk(patch.categoryId, patch.deityId))
      return { ok: false, reason: 'bad_reference' };
    const slugChanged = patch.slug !== undefined && patch.slug !== cur.slug;
    if (slugChanged) {
      if ([...this.pujas.values()].some((p) => p.slug === patch.slug)) {
        return { ok: false, reason: 'slug_taken' };
      }
      const owner = this.slugHistory.get(patch.slug!);
      if (owner && owner !== id) return { ok: false, reason: 'slug_taken' };
    }
    const before = this.view(cur);
    const next: PujaRecord = { ...cur, ...structuredClone(strip(patch)), updatedAt: new Date() };
    const after = this.view(next);
    this.audit(actorId, audit(before, after));
    if (slugChanged) {
      this.slugHistory.delete(patch.slug!);
      if (cur.status === 'published') this.slugHistory.set(cur.slug, id);
    }
    this.pujas.set(id, next);
    return { ok: true, value: this.view(next) };
  }

  async replaceModesAudited(
    id: string,
    modes: ModeRecord[],
    actorId: string,
    audit: AuditBuilder<PujaView>,
  ): Promise<SaveResult<PujaView, 'not_found' | 'would_unprice'>> {
    const cur = this.pujas.get(id);
    if (!cur) return { ok: false, reason: 'not_found' };
    if (cur.status === 'published' && !modes.some((m) => m.basePricePaise !== null)) {
      return { ok: false, reason: 'would_unprice' };
    }
    const before = this.view(cur);
    const prev = this.modes.get(id);
    this.modes.set(id, structuredClone(modes));
    const touched = { ...cur, updatedAt: new Date() };
    try {
      this.audit(actorId, audit(before, this.view(touched)));
    } catch (err) {
      if (prev) this.modes.set(id, prev);
      else this.modes.delete(id);
      throw err;
    }
    this.pujas.set(id, touched);
    return { ok: true, value: this.view(touched) };
  }

  async replaceAliasesAudited(
    id: string,
    aliases: string[],
    actorId: string,
    audit: AuditBuilder<PujaView>,
  ): Promise<SaveResult<PujaView, 'not_found'>> {
    const cur = this.pujas.get(id);
    if (!cur) return { ok: false, reason: 'not_found' };
    const before = this.view(cur);
    const prev = this.aliases.get(id);
    this.aliases.set(id, [...aliases]);
    const touched = { ...cur, updatedAt: new Date() };
    try {
      this.audit(actorId, audit(before, this.view(touched)));
    } catch (err) {
      if (prev) this.aliases.set(id, prev);
      else this.aliases.delete(id);
      throw err;
    }
    this.pujas.set(id, touched);
    return { ok: true, value: this.view(touched) };
  }

  async setPujaStatusAudited(
    id: string,
    to: PujaStatus,
    allowedFrom: readonly PujaStatus[],
    check: (puja: PujaView) => string[],
    actorId: string,
    audit: AuditBuilder<PujaView>,
  ): Promise<StatusChangeResult> {
    const cur = this.pujas.get(id);
    if (!cur) return { ok: false, reason: 'not_found' };
    const before = this.view(cur);
    if (cur.status === to) return { ok: true, value: before };
    if (!allowedFrom.includes(cur.status)) {
      return { ok: false, reason: 'invalid_transition', from: cur.status };
    }
    if (to === 'published') {
      const missing = check(before);
      if (missing.length > 0) return { ok: false, reason: 'unmet', missing };
    }
    const next: PujaRecord = {
      ...cur,
      status: to,
      publishedAt: to === 'published' && cur.publishedAt === null ? new Date() : cur.publishedAt,
      updatedAt: new Date(),
    };
    this.audit(actorId, audit(before, this.view(next)));
    this.pujas.set(id, next);
    return { ok: true, value: this.view(next) };
  }

  // ------------------------------------------------------------------ admin: festivals
  async listAllFestivals() {
    return [...this.festivals.values()]
      .sort((a, b) => a.startsOn.localeCompare(b.startsOn) || a.slug.localeCompare(b.slug))
      .map((f) => structuredClone(f));
  }

  async findFestivalById(id: string) {
    const f = this.festivals.get(id);
    return f ? structuredClone(f) : null;
  }

  async createFestivalAudited(
    input: FestivalInput,
    actorId: string,
    audit: AuditBuilder<FestivalRecord>,
  ): Promise<SaveResult<FestivalRecord, 'slug_taken' | 'bad_reference'>> {
    if ([...this.festivals.values()].some((f) => f.slug === input.slug)) {
      return { ok: false, reason: 'slug_taken' };
    }
    if (input.pujaIds.some((id) => !this.pujas.has(id)))
      return { ok: false, reason: 'bad_reference' };
    const rec: FestivalRecord = { id: randomUUID(), imageKey: null, ...structuredClone(input) };
    this.audit(actorId, audit(null, rec));
    this.festivals.set(rec.id, rec);
    return { ok: true, value: structuredClone(rec) };
  }

  async updateFestivalAudited(
    id: string,
    patch: FestivalPatch,
    actorId: string,
    audit: AuditBuilder<FestivalRecord>,
  ): Promise<SaveResult<FestivalRecord, 'slug_taken' | 'bad_reference' | 'not_found'>> {
    const cur = this.festivals.get(id);
    if (!cur) return { ok: false, reason: 'not_found' };
    if (
      patch.slug &&
      [...this.festivals.values()].some((f) => f.slug === patch.slug && f.id !== id)
    ) {
      return { ok: false, reason: 'slug_taken' };
    }
    if (patch.pujaIds?.some((p) => !this.pujas.has(p)))
      return { ok: false, reason: 'bad_reference' };
    const next: FestivalRecord = { ...cur, ...structuredClone(strip(patch)) };
    this.audit(actorId, audit(structuredClone(cur), next));
    this.festivals.set(id, next);
    return { ok: true, value: structuredClone(next) };
  }

  async deleteFestivalAudited(
    id: string,
    actorId: string,
    audit: AuditBuilder<FestivalRecord>,
  ): Promise<SaveResult<FestivalRecord, 'not_found'>> {
    const cur = this.festivals.get(id);
    if (!cur) return { ok: false, reason: 'not_found' };
    this.audit(actorId, audit(structuredClone(cur), null));
    this.festivals.delete(id);
    return { ok: true, value: cur };
  }

  // ------------------------------------------------------------------ test helpers
  /** Creates and (optionally) publishes a puja directly, bypassing the service rules. */
  seedPuja(
    over: Partial<PujaRecord> & { slug: string; nameEn: string; nameHi?: string },
    extra: { modes?: ModeRecord[]; aliases?: string[] } = {},
  ): PujaView {
    const now = new Date();
    const rec: PujaRecord = {
      id: randomUUID(),
      status: 'published',
      categoryId: null,
      deityId: null,
      nameHi: over.nameEn,
      shortDescriptionEn: 'A short description.',
      shortDescriptionHi: 'संक्षिप्त विवरण।',
      descriptionEn: null,
      descriptionHi: null,
      benefitsEn: [],
      benefitsHi: [],
      faqs: [],
      imageKey: null,
      samagriKitId: null,
      attributes: {},
      position: 0,
      publishedAt: over.status === 'draft' ? null : now,
      createdAt: now,
      updatedAt: now,
      ...over,
    };
    this.pujas.set(rec.id, rec);
    this.modes.set(
      rec.id,
      extra.modes ?? [{ mode: 'offline', durationMinutes: 60, basePricePaise: 150_000 }],
    );
    this.aliases.set(rec.id, extra.aliases ?? []);
    return this.view(rec);
  }

  seedTaxonomy(kind: TaxonomyKind, slug: string, nameEn: string, nameHi = nameEn): TaxonomyRecord {
    const row: TaxRow = {
      id: randomUUID(),
      slug,
      nameEn,
      nameHi,
      descriptionEn: null,
      descriptionHi: null,
      imageKey: null,
      position: 0,
      active: true,
      createdAt: new Date(),
    };
    this.tax(kind).set(row.id, row);
    return this.taxRecord(kind, row);
  }
}
