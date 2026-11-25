import { Injectable } from '@nestjs/common';
import { and, asc, eq, ilike, inArray, or, sql, type SQL } from 'drizzle-orm';
import { PgDatabase } from 'drizzle-orm/pg-core';
import type { PostgresJsQueryResultHKT } from 'drizzle-orm/postgres-js';
import { DbService } from '../../../db/db.module.js';
import { adminAuditLog } from '../../../db/schema/admin-audit-log.js';
import {
  deities,
  festivalPujas,
  festivals,
  pujaCategories,
  pujaTypeAliases,
  pujaTypeModes,
  pujaTypeSlugHistory,
  pujaTypes,
  type PujaStatus,
} from '../../../db/schema/catalog.js';
import type * as schema from '../../../db/schema/index.js';
import { redactPii } from '../../admin/pii-mask.js';
import { SEARCH_MIN_SCORE, type TaxonomyKind } from '../constants.js';
import { escapeLike } from '../text.js';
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
  RefRecord,
  TaxonomyRecord,
  TxAudit,
} from '../repositories/records.js';
import { isForeignKeyViolation, uniqueViolationConstraint } from './pg-errors.js';

/** The Drizzle client or a transaction of it: both expose the same query builders. */
type Q = PgDatabase<PostgresJsQueryResultHKT, typeof schema>;
type Tx = Parameters<Parameters<DbService['client']['transaction']>[0]>[0];

const MODE_ORDER: Record<string, number> = { offline: 0, online: 1 };
const taxonomyTable = (kind: TaxonomyKind) =>
  (kind === 'categories' ? pujaCategories : deities) as unknown as typeof pujaCategories;
const taxonomySlugConstraint = (kind: TaxonomyKind) =>
  kind === 'categories' ? 'puja_categories_slug_key' : 'deities_slug_key';
const strip = <T extends object>(obj: T): Partial<T> =>
  Object.fromEntries(Object.entries(obj).filter(([, v]) => v !== undefined)) as Partial<T>;

@Injectable()
export class DrizzleCatalogRepository implements CatalogRepository {
  constructor(private readonly dbService: DbService) {}

  private get db() {
    return this.dbService.client;
  }

  private async insertAudit(tx: Tx, actorId: string, a: TxAudit): Promise<void> {
    await tx.insert(adminAuditLog).values({
      actorUserId: actorId,
      action: a.action,
      targetType: a.targetType,
      targetId: a.targetId,
      before: redactPii(a.before),
      after: redactPii(a.after),
      requestId: a.requestId,
      ip: a.ip,
    });
  }

  /**
   * Published pujas referencing the row. Written with RAW qualified names on purpose: Drizzle drops the
   * table qualifier from column references inside a single-table select list, which would turn the
   * correlation into `category_id = id` over the subquery's own table.
   */
  private publishedCount(kind: TaxonomyKind): SQL<number> {
    const [fk, outer] =
      kind === 'categories'
        ? ['category_id', '"puja_categories"."id"']
        : ['deity_id', '"deities"."id"'];
    return sql<number>`(select count(*)::int from puja_types pt where pt.${sql.raw(fk)} = ${sql.raw(outer)} and pt.status = 'published')`;
  }

  // ===================================================================== view assembly

  /** Attaches category/deity refs, modes and aliases to puja rows (4 batched queries, order kept). */
  private async toViews(q: Q, rows: PujaRecord[]): Promise<PujaView[]> {
    if (rows.length === 0) return [];
    const ids = rows.map((r) => r.id);
    const catIds = [...new Set(rows.map((r) => r.categoryId).filter((v): v is string => !!v))];
    const deityIds = [...new Set(rows.map((r) => r.deityId).filter((v): v is string => !!v))];
    const refCols = (t: typeof pujaCategories) => ({
      id: t.id,
      slug: t.slug,
      nameEn: t.nameEn,
      nameHi: t.nameHi,
    });
    const [modes, aliases, cats, deis] = await Promise.all([
      q.select().from(pujaTypeModes).where(inArray(pujaTypeModes.pujaTypeId, ids)),
      q
        .select({ pujaTypeId: pujaTypeAliases.pujaTypeId, alias: pujaTypeAliases.alias })
        .from(pujaTypeAliases)
        .where(inArray(pujaTypeAliases.pujaTypeId, ids))
        .orderBy(sql`${pujaTypeAliases.aliasNorm} collate "C"`),
      catIds.length
        ? q
            .select(refCols(pujaCategories))
            .from(pujaCategories)
            .where(inArray(pujaCategories.id, catIds))
        : Promise.resolve([] as RefRecord[]),
      deityIds.length
        ? q
            .select(refCols(deities as unknown as typeof pujaCategories))
            .from(deities)
            .where(inArray(deities.id, deityIds))
        : Promise.resolve([] as RefRecord[]),
    ]);
    const catById = new Map(cats.map((c) => [c.id, c]));
    const deityById = new Map(deis.map((d) => [d.id, d]));
    const modesBy = new Map<string, ModeRecord[]>();
    for (const m of modes) {
      const list = modesBy.get(m.pujaTypeId) ?? [];
      list.push({
        mode: m.mode,
        durationMinutes: m.durationMinutes,
        basePricePaise: m.basePricePaise,
      });
      modesBy.set(m.pujaTypeId, list);
    }
    const aliasesBy = new Map<string, string[]>();
    for (const a of aliases) {
      const list = aliasesBy.get(a.pujaTypeId) ?? [];
      list.push(a.alias);
      aliasesBy.set(a.pujaTypeId, list);
    }
    return rows.map((r) => ({
      ...r,
      category: r.categoryId ? (catById.get(r.categoryId) ?? null) : null,
      deity: r.deityId ? (deityById.get(r.deityId) ?? null) : null,
      modes: (modesBy.get(r.id) ?? []).sort((a, b) => MODE_ORDER[a.mode]! - MODE_ORDER[b.mode]!),
      aliases: aliasesBy.get(r.id) ?? [],
    }));
  }

  private async viewById(q: Q, id: string): Promise<PujaView | null> {
    const [row] = await q.select().from(pujaTypes).where(eq(pujaTypes.id, id));
    if (!row) return null;
    return (await this.toViews(q, [row]))[0] ?? null;
  }

  private async toFestivals(
    q: Q,
    rows: (typeof festivals.$inferSelect)[],
  ): Promise<FestivalRecord[]> {
    if (rows.length === 0) return [];
    const links = await q
      .select()
      .from(festivalPujas)
      .where(
        inArray(
          festivalPujas.festivalId,
          rows.map((r) => r.id),
        ),
      )
      .orderBy(asc(festivalPujas.position));
    const byFestival = new Map<string, string[]>();
    for (const l of links) {
      const list = byFestival.get(l.festivalId) ?? [];
      list.push(l.pujaTypeId);
      byFestival.set(l.festivalId, list);
    }
    return rows.map((r) => ({
      id: r.id,
      slug: r.slug,
      nameEn: r.nameEn,
      nameHi: r.nameHi,
      descriptionEn: r.descriptionEn,
      descriptionHi: r.descriptionHi,
      startsOn: r.startsOn,
      endsOn: r.endsOn,
      imageKey: r.imageKey,
      published: r.published,
      pujaIds: byFestival.get(r.id) ?? [],
    }));
  }

  // ===================================================================== public reads

  async listTaxonomy(
    kind: TaxonomyKind,
    opts: { includeInactive: boolean },
  ): Promise<TaxonomyRecord[]> {
    const t = taxonomyTable(kind);
    return this.db
      .select({
        id: t.id,
        slug: t.slug,
        nameEn: t.nameEn,
        nameHi: t.nameHi,
        descriptionEn: t.descriptionEn,
        descriptionHi: t.descriptionHi,
        imageKey: t.imageKey,
        position: t.position,
        active: t.active,
        pujaCount: this.publishedCount(kind),
      })
      .from(t)
      .where(opts.includeInactive ? undefined : eq(t.active, true))
      .orderBy(asc(t.position), asc(t.slug));
  }

  async findTaxonomy(kind: TaxonomyKind, id: string): Promise<TaxonomyRecord | null> {
    return (await this.taxonomyById(this.db, kind, id)) ?? null;
  }

  private async taxonomyById(
    q: Q,
    kind: TaxonomyKind,
    id: string,
  ): Promise<TaxonomyRecord | undefined> {
    const t = taxonomyTable(kind);
    const [row] = await q
      .select({
        id: t.id,
        slug: t.slug,
        nameEn: t.nameEn,
        nameHi: t.nameHi,
        descriptionEn: t.descriptionEn,
        descriptionHi: t.descriptionHi,
        imageKey: t.imageKey,
        position: t.position,
        active: t.active,
        pujaCount: this.publishedCount(kind),
      })
      .from(t)
      .where(eq(t.id, id));
    return row;
  }

  async listPublishedFestivals(): Promise<FestivalRecord[]> {
    const rows = await this.db
      .select()
      .from(festivals)
      .where(eq(festivals.published, true))
      .orderBy(asc(festivals.startsOn), asc(festivals.slug));
    return this.toFestivals(this.db, rows);
  }

  async findPublishedFestival(slug: string): Promise<FestivalRecord | null> {
    const [row] = await this.db
      .select()
      .from(festivals)
      .where(and(eq(festivals.slug, slug), eq(festivals.published, true)));
    return row ? ((await this.toFestivals(this.db, [row]))[0] ?? null) : null;
  }

  async listPublishedPujas(query: PublishedListQuery): Promise<PujaView[]> {
    const conds: (SQL | undefined)[] = [eq(pujaTypes.status, 'published')];
    if (query.categorySlug) {
      conds.push(
        sql`exists (select 1 from ${pujaCategories} c where c.id = ${pujaTypes.categoryId} and c.slug = ${query.categorySlug} and c.active)`,
      );
    }
    if (query.deitySlug) {
      conds.push(
        sql`exists (select 1 from ${deities} d where d.id = ${pujaTypes.deityId} and d.slug = ${query.deitySlug} and d.active)`,
      );
    }
    if (query.mode) {
      conds.push(
        sql`exists (select 1 from ${pujaTypeModes} m where m.puja_type_id = ${pujaTypes.id} and m.mode = ${query.mode})`,
      );
    }
    if (query.after) {
      conds.push(
        sql`(${pujaTypes.position}, ${pujaTypes.slug}) > (${query.after.position}, ${query.after.slug})`,
      );
    }
    const rows = await this.db
      .select()
      .from(pujaTypes)
      .where(and(...conds))
      .orderBy(asc(pujaTypes.position), asc(pujaTypes.slug))
      .limit(query.limit);
    return this.toViews(this.db, rows);
  }

  async searchPublishedPujas(query: SearchQuery): Promise<PujaHitRecord[]> {
    const norm = query.norm;
    const compact = query.compact;
    // An empty needle would match everything through LIKE '%%'.
    if (norm === '' || compact === '') return [];
    const nEsc = escapeLike(norm);
    const cEsc = escapeLike(compact);
    const prefixN = `${nEsc}%`;
    const wordN = `% ${nEsc}%`;
    const containsN = `%${nEsc}%`;
    const prefixC = `${cEsc}%`;
    const containsC = `%${cEsc}%`;
    // Mirrors the TS ranking notes in docs/PHASE4_CONTRACT.md: trigram similarity + prefix/word-prefix
    // bonus + contains bonus on names and on the best alias; a whole-word tsvector hit adds a bonus.
    const rows = (await this.db.execute(sql`
      with cand as (
        select p.id, p.position, p.slug,
          catalog_norm(p.name_en) as ne, catalog_norm(p.name_hi) as nh,
          (p.search_tsv @@ plainto_tsquery('simple', ${norm})) as ts
        from puja_types p
        where p.status = 'published'
      ), named as (
        select c.*,
          greatest(
            extensions.similarity(c.ne, ${norm}), extensions.similarity(c.nh, ${norm}),
            extensions.similarity(replace(c.ne, ' ', ''), ${compact}),
            extensions.similarity(replace(c.nh, ' ', ''), ${compact})
          ) as sim,
          (c.ne like ${prefixN} or c.nh like ${prefixN} or c.ne like ${wordN} or c.nh like ${wordN}
            or replace(c.ne, ' ', '') like ${prefixC} or replace(c.nh, ' ', '') like ${prefixC}) as pre,
          (c.ne like ${containsN} or c.nh like ${containsN}
            or replace(c.ne, ' ', '') like ${containsC} or replace(c.nh, ' ', '') like ${containsC}) as con
        from cand c
      ), scored as (
        select n.id, n.position, n.slug, n.ts,
          n.sim + (case when n.pre then 0.6 else 0 end) + (case when n.con then 0.2 else 0 end) as name_score,
          al.alias, coalesce(al.alias_score, 0) as alias_score
        from named n
        left join lateral (
          select a.alias,
            greatest(extensions.similarity(a.alias_norm, ${norm}), extensions.similarity(a.alias_compact, ${compact}))
              + (case when a.alias_norm like ${prefixN} or a.alias_norm like ${wordN} or a.alias_compact like ${prefixC} then 0.6 else 0 end)
              + (case when a.alias_norm like ${containsN} or a.alias_compact like ${containsC} then 0.2 else 0 end)
              as alias_score
          from puja_type_aliases a
          where a.puja_type_id = n.id
          order by 2 desc, a.alias
          limit 1
        ) al on true
      )
      select s.id,
        (case when s.alias_score > s.name_score then s.alias else null end) as matched_alias,
        (greatest(s.name_score, s.alias_score) + (case when s.ts then 0.3 else 0 end))::float8 as score
      from scored s
      where greatest(s.name_score, s.alias_score) + (case when s.ts then 0.3 else 0 end) >= ${SEARCH_MIN_SCORE}
      order by score desc, s.position, s.slug
      limit ${query.limit}
    `)) as unknown as { id: string; matched_alias: string | null; score: number }[];
    if (rows.length === 0) return [];
    const rowsArr = Array.from(rows);
    const found = await this.findPublishedPujasByIds(rowsArr.map((r) => r.id));
    const byId = new Map(found.map((v) => [v.id, v]));
    return rowsArr.flatMap((r) => {
      const puja = byId.get(r.id);
      return puja ? [{ puja, matchedAlias: r.matched_alias, score: Number(r.score) }] : [];
    });
  }

  async listPublishedSlugs(): Promise<{ slug: string; updatedAt: Date }[]> {
    return this.db
      .select({ slug: pujaTypes.slug, updatedAt: pujaTypes.updatedAt })
      .from(pujaTypes)
      .where(eq(pujaTypes.status, 'published'))
      .orderBy(asc(pujaTypes.position), asc(pujaTypes.slug));
  }

  async findPublishedPuja(slug: string): Promise<PujaView | null> {
    const [row] = await this.db
      .select()
      .from(pujaTypes)
      .where(and(eq(pujaTypes.slug, slug), eq(pujaTypes.status, 'published')));
    return row ? ((await this.toViews(this.db, [row]))[0] ?? null) : null;
  }

  async findCurrentSlug(retiredSlug: string): Promise<string | null> {
    const [row] = await this.db
      .select({ slug: pujaTypes.slug })
      .from(pujaTypeSlugHistory)
      .innerJoin(pujaTypes, eq(pujaTypes.id, pujaTypeSlugHistory.pujaTypeId))
      .where(and(eq(pujaTypeSlugHistory.slug, retiredSlug), eq(pujaTypes.status, 'published')));
    return row?.slug ?? null;
  }

  async findPublishedPujasByIds(ids: string[]): Promise<PujaView[]> {
    if (ids.length === 0) return [];
    const rows = await this.db
      .select()
      .from(pujaTypes)
      .where(and(inArray(pujaTypes.id, ids), eq(pujaTypes.status, 'published')));
    const views = await this.toViews(this.db, rows);
    const byId = new Map(views.map((v) => [v.id, v]));
    return ids.flatMap((id) => {
      const v = byId.get(id);
      return v ? [v] : [];
    });
  }

  async findRelated(
    pujaId: string,
    categoryId: string | null,
    deityId: string | null,
    limit: number,
  ): Promise<PujaView[]> {
    const picked: PujaView[] = [];
    const seen = new Set<string>([pujaId]);
    const take = async (where: SQL) => {
      if (picked.length >= limit) return;
      const rows = await this.db
        .select()
        .from(pujaTypes)
        .where(and(eq(pujaTypes.status, 'published'), where))
        .orderBy(asc(pujaTypes.position), asc(pujaTypes.slug))
        .limit(limit + 1);
      const fresh = rows.filter((r) => !seen.has(r.id)).slice(0, limit - picked.length);
      for (const r of fresh) seen.add(r.id);
      picked.push(...(await this.toViews(this.db, fresh)));
    };
    if (categoryId) await take(eq(pujaTypes.categoryId, categoryId));
    if (deityId) await take(eq(pujaTypes.deityId, deityId));
    return picked;
  }

  // ===================================================================== admin: taxonomy

  async createTaxonomyAudited(
    kind: TaxonomyKind,
    input: TaxonomyInput,
    actorId: string,
    audit: AuditBuilder<TaxonomyRecord>,
  ): Promise<SaveResult<TaxonomyRecord, 'slug_taken'>> {
    const t = taxonomyTable(kind);
    try {
      return await this.db.transaction(async (tx) => {
        const [row] = await tx.insert(t).values(input).returning({ id: t.id });
        if (!row) throw new Error('taxonomy insert returned no row');
        const after = (await this.taxonomyById(tx, kind, row.id))!;
        await this.insertAudit(tx, actorId, audit(null, after));
        return { ok: true as const, value: after };
      });
    } catch (err) {
      if (uniqueViolationConstraint(err) === taxonomySlugConstraint(kind)) {
        return { ok: false, reason: 'slug_taken' };
      }
      throw err;
    }
  }

  async updateTaxonomyAudited(
    kind: TaxonomyKind,
    id: string,
    patch: TaxonomyPatch,
    actorId: string,
    audit: AuditBuilder<TaxonomyRecord>,
  ): Promise<SaveResult<TaxonomyRecord, 'slug_taken' | 'not_found'>> {
    const t = taxonomyTable(kind);
    try {
      return await this.db.transaction(async (tx) => {
        const before = await this.taxonomyById(tx, kind, id);
        if (!before) return { ok: false as const, reason: 'not_found' as const };
        const set = strip(patch);
        if (Object.keys(set).length > 0) await tx.update(t).set(set).where(eq(t.id, id));
        const after = (await this.taxonomyById(tx, kind, id))!;
        await this.insertAudit(tx, actorId, audit(before, after));
        return { ok: true as const, value: after };
      });
    } catch (err) {
      if (uniqueViolationConstraint(err) === taxonomySlugConstraint(kind)) {
        return { ok: false, reason: 'slug_taken' };
      }
      throw err;
    }
  }

  async deactivateTaxonomyAudited(
    kind: TaxonomyKind,
    id: string,
    actorId: string,
    audit: AuditBuilder<TaxonomyRecord>,
  ): Promise<SaveResult<TaxonomyRecord, 'not_found' | 'in_use'>> {
    const t = taxonomyTable(kind);
    const fk = kind === 'categories' ? pujaTypes.categoryId : pujaTypes.deityId;
    return this.db.transaction(async (tx) => {
      const before = await this.taxonomyById(tx, kind, id);
      if (!before) return { ok: false as const, reason: 'not_found' as const };
      const [used] = await tx
        .select({ id: pujaTypes.id })
        .from(pujaTypes)
        .where(eq(fk, id))
        .limit(1);
      if (used) return { ok: false as const, reason: 'in_use' as const };
      await tx.update(t).set({ active: false }).where(eq(t.id, id));
      const after = (await this.taxonomyById(tx, kind, id))!;
      await this.insertAudit(tx, actorId, audit(before, after));
      return { ok: true as const, value: after };
    });
  }

  // ===================================================================== admin: pujas

  async listAdminPujas(query: AdminPujaListQuery): Promise<PujaListItemRecord[]> {
    const conds: (SQL | undefined)[] = [];
    if (query.status) conds.push(eq(pujaTypes.status, query.status));
    if (query.q) {
      const like = `%${escapeLike(query.q.trim())}%`;
      conds.push(
        or(
          ilike(pujaTypes.slug, like),
          ilike(pujaTypes.nameEn, like),
          ilike(pujaTypes.nameHi, like),
        ),
      );
    }
    if (query.afterSlug) conds.push(sql`${pujaTypes.slug} > ${query.afterSlug}`);
    return this.db
      .select({
        id: pujaTypes.id,
        slug: pujaTypes.slug,
        status: pujaTypes.status,
        nameEn: pujaTypes.nameEn,
        nameHi: pujaTypes.nameHi,
        categoryId: pujaTypes.categoryId,
        deityId: pujaTypes.deityId,
        // raw qualified name: see publishedCount()
        priced: sql<boolean>`exists (select 1 from puja_type_modes m where m.puja_type_id = "puja_types"."id" and m.base_price_paise is not null)`,
        updatedAt: pujaTypes.updatedAt,
      })
      .from(pujaTypes)
      .where(and(...conds))
      .orderBy(asc(pujaTypes.slug))
      .limit(query.limit);
  }

  findPujaById(id: string): Promise<PujaView | null> {
    return this.viewById(this.db, id);
  }

  async createPujaAudited(
    input: PujaInput,
    actorId: string,
    audit: AuditBuilder<PujaView>,
  ): Promise<SaveResult<PujaView, 'slug_taken' | 'bad_reference'>> {
    try {
      return await this.db.transaction(async (tx) => {
        const [retired] = await tx
          .select({ slug: pujaTypeSlugHistory.slug })
          .from(pujaTypeSlugHistory)
          .where(eq(pujaTypeSlugHistory.slug, input.slug));
        if (retired) return { ok: false as const, reason: 'slug_taken' as const };
        const [row] = await tx.insert(pujaTypes).values(input).returning({ id: pujaTypes.id });
        if (!row) throw new Error('puja insert returned no row');
        const after = (await this.viewById(tx, row.id))!;
        await this.insertAudit(tx, actorId, audit(null, after));
        return { ok: true as const, value: after };
      });
    } catch (err) {
      if (uniqueViolationConstraint(err) === 'puja_types_slug_key') {
        return { ok: false, reason: 'slug_taken' };
      }
      if (isForeignKeyViolation(err)) return { ok: false, reason: 'bad_reference' };
      throw err;
    }
  }

  async updatePujaAudited(
    id: string,
    patch: PujaPatch,
    actorId: string,
    audit: AuditBuilder<PujaView>,
  ): Promise<SaveResult<PujaView, 'slug_taken' | 'bad_reference' | 'not_found'>> {
    try {
      return await this.db.transaction(async (tx) => {
        const [current] = await tx
          .select()
          .from(pujaTypes)
          .where(eq(pujaTypes.id, id))
          .for('update');
        if (!current) return { ok: false as const, reason: 'not_found' as const };
        const before = (await this.toViews(tx, [current]))[0]!;
        if (patch.slug !== undefined && patch.slug !== current.slug) {
          const [hist] = await tx
            .select()
            .from(pujaTypeSlugHistory)
            .where(eq(pujaTypeSlugHistory.slug, patch.slug));
          if (hist && hist.pujaTypeId !== id) {
            return { ok: false as const, reason: 'slug_taken' as const };
          }
          // Going back to an own retired slug un-retires it.
          if (hist)
            await tx.delete(pujaTypeSlugHistory).where(eq(pujaTypeSlugHistory.slug, patch.slug));
          if (current.status === 'published') {
            await tx
              .insert(pujaTypeSlugHistory)
              .values({ slug: current.slug, pujaTypeId: id })
              .onConflictDoNothing();
          }
        }
        const set = strip(patch);
        if (Object.keys(set).length > 0)
          await tx.update(pujaTypes).set(set).where(eq(pujaTypes.id, id));
        const after = (await this.viewById(tx, id))!;
        await this.insertAudit(tx, actorId, audit(before, after));
        return { ok: true as const, value: after };
      });
    } catch (err) {
      if (uniqueViolationConstraint(err) === 'puja_types_slug_key') {
        return { ok: false, reason: 'slug_taken' };
      }
      if (isForeignKeyViolation(err)) return { ok: false, reason: 'bad_reference' };
      throw err;
    }
  }

  async replaceModesAudited(
    id: string,
    modes: ModeRecord[],
    actorId: string,
    audit: AuditBuilder<PujaView>,
  ): Promise<SaveResult<PujaView, 'not_found' | 'would_unprice'>> {
    return this.db.transaction(async (tx) => {
      const [current] = await tx.select().from(pujaTypes).where(eq(pujaTypes.id, id)).for('update');
      if (!current) return { ok: false as const, reason: 'not_found' as const };
      if (current.status === 'published' && !modes.some((m) => m.basePricePaise !== null)) {
        return { ok: false as const, reason: 'would_unprice' as const };
      }
      const before = (await this.toViews(tx, [current]))[0]!;
      await tx.delete(pujaTypeModes).where(eq(pujaTypeModes.pujaTypeId, id));
      if (modes.length > 0) {
        await tx.insert(pujaTypeModes).values(modes.map((m) => ({ ...m, pujaTypeId: id })));
      }
      await tx
        .update(pujaTypes)
        .set({ updatedAt: sql`now()` })
        .where(eq(pujaTypes.id, id));
      const after = (await this.viewById(tx, id))!;
      await this.insertAudit(tx, actorId, audit(before, after));
      return { ok: true as const, value: after };
    });
  }

  async replaceAliasesAudited(
    id: string,
    aliases: string[],
    actorId: string,
    audit: AuditBuilder<PujaView>,
  ): Promise<SaveResult<PujaView, 'not_found'>> {
    return this.db.transaction(async (tx) => {
      const [current] = await tx.select().from(pujaTypes).where(eq(pujaTypes.id, id)).for('update');
      if (!current) return { ok: false as const, reason: 'not_found' as const };
      const before = (await this.toViews(tx, [current]))[0]!;
      await tx.delete(pujaTypeAliases).where(eq(pujaTypeAliases.pujaTypeId, id));
      if (aliases.length > 0) {
        await tx
          .insert(pujaTypeAliases)
          .values(aliases.map((alias) => ({ pujaTypeId: id, alias })));
      }
      await tx
        .update(pujaTypes)
        .set({ updatedAt: sql`now()` })
        .where(eq(pujaTypes.id, id));
      const after = (await this.viewById(tx, id))!;
      await this.insertAudit(tx, actorId, audit(before, after));
      return { ok: true as const, value: after };
    });
  }

  async setPujaStatusAudited(
    id: string,
    to: PujaStatus,
    allowedFrom: readonly PujaStatus[],
    check: (puja: PujaView) => string[],
    actorId: string,
    audit: AuditBuilder<PujaView>,
  ): Promise<StatusChangeResult> {
    return this.db.transaction(async (tx) => {
      const [current] = await tx.select().from(pujaTypes).where(eq(pujaTypes.id, id)).for('update');
      if (!current) return { ok: false as const, reason: 'not_found' as const };
      const before = (await this.toViews(tx, [current]))[0]!;
      if (current.status === to) return { ok: true as const, value: before };
      if (!allowedFrom.includes(current.status)) {
        return { ok: false as const, reason: 'invalid_transition' as const, from: current.status };
      }
      if (to === 'published') {
        const missing = check(before);
        if (missing.length > 0) return { ok: false as const, reason: 'unmet' as const, missing };
      }
      await tx
        .update(pujaTypes)
        .set({
          status: to,
          ...(to === 'published' && current.publishedAt === null
            ? { publishedAt: sql`now()` }
            : {}),
        })
        .where(eq(pujaTypes.id, id));
      const after = (await this.viewById(tx, id))!;
      await this.insertAudit(tx, actorId, audit(before, after));
      return { ok: true as const, value: after };
    });
  }

  // ===================================================================== admin: festivals

  async listAllFestivals(): Promise<FestivalRecord[]> {
    const rows = await this.db
      .select()
      .from(festivals)
      .orderBy(asc(festivals.startsOn), asc(festivals.slug));
    return this.toFestivals(this.db, rows);
  }

  async findFestivalById(id: string): Promise<FestivalRecord | null> {
    return this.festivalById(this.db, id);
  }

  private async festivalById(q: Q, id: string): Promise<FestivalRecord | null> {
    const [row] = await q.select().from(festivals).where(eq(festivals.id, id));
    return row ? ((await this.toFestivals(q, [row]))[0] ?? null) : null;
  }

  private async replaceLinks(tx: Tx, festivalId: string, pujaIds: string[]): Promise<void> {
    await tx.delete(festivalPujas).where(eq(festivalPujas.festivalId, festivalId));
    if (pujaIds.length > 0) {
      await tx
        .insert(festivalPujas)
        .values(pujaIds.map((pujaTypeId, position) => ({ festivalId, pujaTypeId, position })));
    }
  }

  async createFestivalAudited(
    input: FestivalInput,
    actorId: string,
    audit: AuditBuilder<FestivalRecord>,
  ): Promise<SaveResult<FestivalRecord, 'slug_taken' | 'bad_reference'>> {
    const { pujaIds, ...cols } = input;
    try {
      return await this.db.transaction(async (tx) => {
        const [row] = await tx.insert(festivals).values(cols).returning({ id: festivals.id });
        if (!row) throw new Error('festival insert returned no row');
        await this.replaceLinks(tx, row.id, pujaIds);
        const after = (await this.festivalById(tx, row.id))!;
        await this.insertAudit(tx, actorId, audit(null, after));
        return { ok: true as const, value: after };
      });
    } catch (err) {
      if (uniqueViolationConstraint(err) === 'festivals_slug_key') {
        return { ok: false, reason: 'slug_taken' };
      }
      if (isForeignKeyViolation(err)) return { ok: false, reason: 'bad_reference' };
      throw err;
    }
  }

  async updateFestivalAudited(
    id: string,
    patch: FestivalPatch,
    actorId: string,
    audit: AuditBuilder<FestivalRecord>,
  ): Promise<SaveResult<FestivalRecord, 'slug_taken' | 'bad_reference' | 'not_found'>> {
    const { pujaIds, ...cols } = patch;
    try {
      return await this.db.transaction(async (tx) => {
        const before = await this.festivalById(tx, id);
        if (!before) return { ok: false as const, reason: 'not_found' as const };
        const set = strip(cols);
        if (Object.keys(set).length > 0)
          await tx.update(festivals).set(set).where(eq(festivals.id, id));
        if (pujaIds !== undefined) await this.replaceLinks(tx, id, pujaIds);
        const after = (await this.festivalById(tx, id))!;
        await this.insertAudit(tx, actorId, audit(before, after));
        return { ok: true as const, value: after };
      });
    } catch (err) {
      if (uniqueViolationConstraint(err) === 'festivals_slug_key') {
        return { ok: false, reason: 'slug_taken' };
      }
      if (isForeignKeyViolation(err)) return { ok: false, reason: 'bad_reference' };
      throw err;
    }
  }

  async deleteFestivalAudited(
    id: string,
    actorId: string,
    audit: AuditBuilder<FestivalRecord>,
  ): Promise<SaveResult<FestivalRecord, 'not_found'>> {
    return this.db.transaction(async (tx) => {
      const before = await this.festivalById(tx, id);
      if (!before) return { ok: false as const, reason: 'not_found' as const };
      await tx.delete(festivals).where(eq(festivals.id, id));
      await this.insertAudit(tx, actorId, audit(before, null));
      return { ok: true as const, value: before };
    });
  }
}
