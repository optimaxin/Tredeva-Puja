import { Injectable } from '@nestjs/common';
import { and, asc, eq, getTableColumns, gt, ilike, inArray, or, sql, type SQL } from 'drizzle-orm';
import { DbService } from '../../../db/db.module.js';
import { adminAuditLog } from '../../../db/schema/admin-audit-log.js';
import {
  bookableTemples,
  templeLinkedAccounts,
  templeOnboarding,
  temples,
  type TempleLinkedAccountRow,
  type TempleOnboardingRow,
  type TempleStatus,
} from '../../../db/schema/temples.js';
import { redactPii } from '../../admin/pii-mask.js';
import { pgErrorCode } from '../../catalog/drizzle/pg-errors.js';
import {
  TempleSlugTakenError,
  type AdminTempleQuery,
  type AuditBuilder,
  type BookableTempleRecord,
  type LinkedAccountPatch,
  type LinkedAccountRecord,
  type NewTemple,
  type OnboardingPatch,
  type PublicTempleQuery,
  type TempleOnboardingRecord,
  type TemplePatch,
  type TempleRecord,
  type TemplesRepository,
  type TxAudit,
} from '../repositories/temples.repository.js';

type Tx = Parameters<Parameters<DbService['client']['transaction']>[0]>[0];

const { location: _location, ...templeColumns } = getTableColumns(temples);
void _location;
/** `location` is write-only in Drizzle (a geography); it is read back as plain latitude / longitude. */
const templeSelect = {
  ...templeColumns,
  latitude: sql<number | null>`ST_Y(${temples.location}::geometry)`.mapWith((v: unknown) =>
    v === null || v === undefined ? null : Number(v),
  ),
  longitude: sql<number | null>`ST_X(${temples.location}::geometry)`.mapWith((v: unknown) =>
    v === null || v === undefined ? null : Number(v),
  ),
};

const toOnboarding = (r: TempleOnboardingRow): TempleOnboardingRecord => ({ ...r });
const toLinked = (r: TempleLinkedAccountRow): LinkedAccountRecord => ({ ...r });

const point = (lat: number | null | undefined, lng: number | null | undefined) =>
  lat === null || lat === undefined || lng === null || lng === undefined
    ? null
    : sql`ST_SetSRID(ST_MakePoint(${lng}, ${lat}), 4326)::geography`;

const escapeLike = (v: string) => v.replace(/[\\%_]/g, (c) => `\\${c}`);

const nameKeyset = (after?: { name: string; id: string }): SQL | undefined =>
  after
    ? or(gt(temples.name, after.name), and(eq(temples.name, after.name), gt(temples.id, after.id)))
    : undefined;

@Injectable()
export class DrizzleTemplesRepository implements TemplesRepository {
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

  async writeAudit(actorId: string, audit: TxAudit): Promise<void> {
    await this.db.transaction((tx) => this.insertAudit(tx, actorId, audit));
  }

  // ------------------------------------------------------------------ public (the `bookable_temples` view)
  private readonly bookableIds = () =>
    this.db.select({ id: bookableTemples.id }).from(bookableTemples);

  async listBookable(q: PublicTempleQuery): Promise<TempleRecord[]> {
    const needle = q.q?.trim();
    const rows = await this.db
      .select(templeSelect)
      .from(temples)
      .where(
        and(
          inArray(temples.id, this.bookableIds()),
          q.city ? sql`lower(${temples.city}) = lower(${q.city})` : undefined,
          q.deity ? sql`${q.deity} = any(${temples.deitySlugs})` : undefined,
          needle
            ? or(
                ilike(temples.name, `%${escapeLike(needle)}%`),
                ilike(temples.city, `%${escapeLike(needle)}%`),
                ilike(temples.nameHi, `%${escapeLike(needle)}%`),
              )
            : undefined,
          nameKeyset(q.after),
        ),
      )
      .orderBy(asc(temples.name), asc(temples.id))
      .limit(q.limit);
    return rows;
  }

  private async bookableWhere(where: SQL): Promise<BookableTempleRecord | null> {
    const [row] = await this.db
      .select({ ...templeSelect, linkedAccountId: templeLinkedAccounts.providerAccountId })
      .from(temples)
      .innerJoin(bookableTemples, eq(bookableTemples.id, temples.id))
      .innerJoin(templeLinkedAccounts, eq(templeLinkedAccounts.templeId, temples.id))
      .where(where);
    return row ?? null;
  }

  findBookableBySlug(slug: string) {
    return this.bookableWhere(eq(temples.slug, slug));
  }

  findBookableById(id: string) {
    return this.bookableWhere(eq(temples.id, id));
  }

  // ------------------------------------------------------------------ admin
  async listTemples(q: AdminTempleQuery): Promise<TempleRecord[]> {
    const needle = q.q?.trim();
    return this.db
      .select(templeSelect)
      .from(temples)
      .where(
        and(
          q.status ? eq(temples.status, q.status) : undefined,
          needle
            ? or(
                ilike(temples.name, `%${escapeLike(needle)}%`),
                ilike(temples.city, `%${escapeLike(needle)}%`),
              )
            : undefined,
          nameKeyset(q.after),
        ),
      )
      .orderBy(asc(temples.name), asc(temples.id))
      .limit(q.limit);
  }

  async findTemple(id: string): Promise<TempleRecord | null> {
    const [row] = await this.db.select(templeSelect).from(temples).where(eq(temples.id, id));
    return row ?? null;
  }

  private async findIn(tx: Tx, id: string, lock = false): Promise<TempleRecord | null> {
    const q = tx.select(templeSelect).from(temples).where(eq(temples.id, id));
    const [row] = await (lock ? q.for('update') : q);
    return row ?? null;
  }

  async createTemple(input: NewTemple, actorId: string, audit: AuditBuilder<TempleRecord>) {
    try {
      return await this.db.transaction(async (tx) => {
        const [inserted] = await tx
          .insert(temples)
          .values({
            slug: input.slug,
            name: input.name,
            nameHi: input.nameHi,
            legalName: input.legalName,
            registrationNo: input.registrationNo,
            city: input.city,
            state: input.state,
            deitySlugs: input.deitySlugs,
            description: input.description,
            descriptionHi: input.descriptionHi,
            images: input.images,
            commissionBps: input.commissionBps,
          })
          .returning({ id: temples.id });
        const id = inserted!.id;
        const loc = point(input.latitude, input.longitude);
        if (loc) await tx.update(temples).set({ location: loc }).where(eq(temples.id, id));
        await tx.insert(templeOnboarding).values({ templeId: id });
        const row = (await this.findIn(tx, id))!;
        await this.insertAudit(tx, actorId, audit(null, row));
        return row;
      });
    } catch (err) {
      if (pgErrorCode(err) === '23505') throw new TempleSlugTakenError();
      throw err;
    }
  }

  async updateTemple(
    id: string,
    patch: TemplePatch,
    actorId: string,
    audit: AuditBuilder<TempleRecord>,
  ) {
    const { latitude, longitude, ...rest } = patch;
    try {
      return await this.db.transaction(async (tx) => {
        const before = await this.findIn(tx, id, true);
        if (!before) return null;
        const set: Record<string, unknown> = { ...rest, updatedAt: sql`now()` };
        if (latitude !== undefined || longitude !== undefined) {
          set['location'] = point(latitude, longitude);
        }
        await tx.update(temples).set(set).where(eq(temples.id, id));
        const after = (await this.findIn(tx, id))!;
        await this.insertAudit(tx, actorId, audit(before, after));
        return after;
      });
    } catch (err) {
      if (pgErrorCode(err) === '23505') throw new TempleSlugTakenError();
      throw err;
    }
  }

  async setTempleStatus(
    id: string,
    status: TempleStatus,
    actorId: string,
    audit: AuditBuilder<TempleRecord>,
  ) {
    return this.db.transaction(async (tx) => {
      const before = await this.findIn(tx, id, true);
      if (!before) return null;
      await tx.update(temples).set({ status }).where(eq(temples.id, id));
      if (status === 'active') {
        await tx
          .update(templeOnboarding)
          .set({ activatedAt: sql`now()`, activatedBy: actorId })
          .where(eq(templeOnboarding.templeId, id));
      }
      const after = (await this.findIn(tx, id))!;
      await this.insertAudit(tx, actorId, audit(before, after));
      return after;
    });
  }

  async getOnboarding(templeId: string): Promise<TempleOnboardingRecord | null> {
    const [row] = await this.db
      .select()
      .from(templeOnboarding)
      .where(eq(templeOnboarding.templeId, templeId));
    return row ? toOnboarding(row) : null;
  }

  async patchOnboarding(
    templeId: string,
    patch: OnboardingPatch,
    actorId: string,
    audit: AuditBuilder<TempleOnboardingRecord>,
  ) {
    return this.db.transaction(async (tx) => {
      const [before] = await tx
        .select()
        .from(templeOnboarding)
        .where(eq(templeOnboarding.templeId, templeId))
        .for('update');
      if (!before) return null;
      const [after] = await tx
        .update(templeOnboarding)
        .set(patch)
        .where(eq(templeOnboarding.templeId, templeId))
        .returning();
      await this.insertAudit(tx, actorId, audit(toOnboarding(before), toOnboarding(after!)));
      return toOnboarding(after!);
    });
  }

  async getLinkedAccount(templeId: string): Promise<LinkedAccountRecord | null> {
    const [row] = await this.db
      .select()
      .from(templeLinkedAccounts)
      .where(eq(templeLinkedAccounts.templeId, templeId));
    return row ? toLinked(row) : null;
  }

  async findLinkedAccountByProviderId(accountId: string): Promise<LinkedAccountRecord | null> {
    const [row] = await this.db
      .select()
      .from(templeLinkedAccounts)
      .where(eq(templeLinkedAccounts.providerAccountId, accountId));
    return row ? toLinked(row) : null;
  }

  async findLinkedAccountByProductId(productId: string): Promise<LinkedAccountRecord | null> {
    const [row] = await this.db
      .select()
      .from(templeLinkedAccounts)
      .where(eq(templeLinkedAccounts.providerProductId, productId));
    return row ? toLinked(row) : null;
  }

  async saveLinkedAccount(
    templeId: string,
    patch: LinkedAccountPatch,
    actorId: string | null,
    audit: AuditBuilder<LinkedAccountRecord> | null,
  ): Promise<LinkedAccountRecord> {
    return this.db.transaction(async (tx) => {
      const [before] = await tx
        .select()
        .from(templeLinkedAccounts)
        .where(eq(templeLinkedAccounts.templeId, templeId))
        .for('update');
      let after: TempleLinkedAccountRow;
      if (!before) {
        if (!patch.providerAccountId) throw new Error('providerAccountId is required to create');
        [after] = (await tx
          .insert(templeLinkedAccounts)
          .values({ templeId, ...patch, providerAccountId: patch.providerAccountId })
          .returning()) as [TempleLinkedAccountRow];
      } else {
        [after] = (await tx
          .update(templeLinkedAccounts)
          .set(patch)
          .where(eq(templeLinkedAccounts.templeId, templeId))
          .returning()) as [TempleLinkedAccountRow];
      }
      if (actorId && audit) {
        await this.insertAudit(
          tx,
          actorId,
          audit(before ? toLinked(before) : null, toLinked(after)),
        );
      }
      return toLinked(after);
    });
  }
}
