/* eslint-disable @typescript-eslint/require-await -- in-memory fake: async only to satisfy the repository interface */
import { randomUUID } from 'node:crypto';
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
import type { TempleStatus } from '../../../db/schema/temples.js';

const emptyOnboarding = (templeId: string): TempleOnboardingRecord => ({
  templeId,
  documentKind: null,
  documentKey: null,
  documentMime: null,
  documentUploadedAt: null,
  documentUploadedBy: null,
  bankHolderName: null,
  bankIfsc: null,
  bankAccountEnc: null,
  bankLast4: null,
  bankUpdatedAt: null,
  bankVerifiedAt: null,
  bankVerifiedBy: null,
  videoNotes: null,
  videoVerifiedAt: null,
  videoVerifiedBy: null,
  activatedAt: null,
  activatedBy: null,
});

const byNameId = (a: TempleRecord, b: TempleRecord) =>
  a.name.localeCompare(b.name) || a.id.localeCompare(b.id);
const afterKey = (t: TempleRecord, after?: { name: string; id: string }) =>
  !after || t.name.localeCompare(after.name) > 0 || (t.name === after.name && t.id > after.id);

/** In-memory temples for unit and e2e tests (the Drizzle repository mirrors it). `now` is the kit's fake clock. */
export class InMemoryTemplesRepository implements TemplesRepository {
  readonly temples = new Map<string, TempleRecord>();
  readonly onboarding = new Map<string, TempleOnboardingRecord>();
  readonly linked = new Map<string, LinkedAccountRecord>();
  readonly audits: ({ actorId: string | null } & TxAudit)[] = [];
  now: () => Date = () => new Date();

  private isBookable(t: TempleRecord): boolean {
    return t.status === 'active' && this.linked.get(t.id)?.status === 'activated';
  }

  private bookable(t: TempleRecord): BookableTempleRecord {
    return { ...structuredClone(t), linkedAccountId: this.linked.get(t.id)!.providerAccountId };
  }

  async listBookable(q: PublicTempleQuery): Promise<TempleRecord[]> {
    const needle = q.q?.trim().toLowerCase();
    return [...this.temples.values()]
      .filter((t) => this.isBookable(t))
      .filter((t) => !q.city || t.city.toLowerCase() === q.city.toLowerCase())
      .filter((t) => !q.deity || t.deitySlugs.includes(q.deity))
      .filter(
        (t) =>
          !needle ||
          t.name.toLowerCase().includes(needle) ||
          t.city.toLowerCase().includes(needle) ||
          (t.nameHi ?? '').toLowerCase().includes(needle),
      )
      .sort(byNameId)
      .filter((t) => afterKey(t, q.after))
      .slice(0, q.limit)
      .map((t) => structuredClone(t));
  }

  async findBookableBySlug(slug: string) {
    const t = [...this.temples.values()].find((x) => x.slug === slug);
    return t && this.isBookable(t) ? this.bookable(t) : null;
  }

  async findBookableById(id: string) {
    const t = this.temples.get(id);
    return t && this.isBookable(t) ? this.bookable(t) : null;
  }

  async listTemples(q: AdminTempleQuery): Promise<TempleRecord[]> {
    const needle = q.q?.trim().toLowerCase();
    return [...this.temples.values()]
      .filter((t) => !q.status || t.status === q.status)
      .filter(
        (t) =>
          !needle || t.name.toLowerCase().includes(needle) || t.city.toLowerCase().includes(needle),
      )
      .sort(byNameId)
      .filter((t) => afterKey(t, q.after))
      .slice(0, q.limit)
      .map((t) => structuredClone(t));
  }

  async findTemple(id: string) {
    const t = this.temples.get(id);
    return t ? structuredClone(t) : null;
  }

  private writeAudit1(actorId: string | null, audit: TxAudit) {
    this.audits.push({ actorId, ...structuredClone(audit) });
  }

  async createTemple(input: NewTemple, actorId: string, audit: AuditBuilder<TempleRecord>) {
    if ([...this.temples.values()].some((t) => t.slug === input.slug)) {
      throw new TempleSlugTakenError();
    }
    const now = this.now();
    const row: TempleRecord = {
      id: randomUUID(),
      ...structuredClone(input),
      status: 'draft',
      createdAt: now,
      updatedAt: now,
    };
    this.temples.set(row.id, row);
    this.onboarding.set(row.id, emptyOnboarding(row.id));
    this.writeAudit1(actorId, audit(null, structuredClone(row)));
    return structuredClone(row);
  }

  async updateTemple(
    id: string,
    patch: TemplePatch,
    actorId: string,
    audit: AuditBuilder<TempleRecord>,
  ) {
    const cur = this.temples.get(id);
    if (!cur) return null;
    if (
      patch.slug &&
      [...this.temples.values()].some((t) => t.id !== id && t.slug === patch.slug)
    ) {
      throw new TempleSlugTakenError();
    }
    const before = structuredClone(cur);
    Object.assign(cur, structuredClone(patch), { updatedAt: this.now() });
    this.writeAudit1(actorId, audit(before, structuredClone(cur)));
    return structuredClone(cur);
  }

  async setTempleStatus(
    id: string,
    status: TempleStatus,
    actorId: string,
    audit: AuditBuilder<TempleRecord>,
  ) {
    const cur = this.temples.get(id);
    if (!cur) return null;
    const before = structuredClone(cur);
    cur.status = status;
    cur.updatedAt = this.now();
    if (status === 'active') {
      const o = this.onboarding.get(id);
      if (o) {
        o.activatedAt = this.now();
        o.activatedBy = actorId;
      }
    }
    this.writeAudit1(actorId, audit(before, structuredClone(cur)));
    return structuredClone(cur);
  }

  async getOnboarding(templeId: string) {
    const o = this.onboarding.get(templeId);
    return o ? structuredClone(o) : null;
  }

  async patchOnboarding(
    templeId: string,
    patch: OnboardingPatch,
    actorId: string,
    audit: AuditBuilder<TempleOnboardingRecord>,
  ) {
    const cur = this.onboarding.get(templeId);
    if (!cur) return null;
    const before = structuredClone(cur);
    Object.assign(cur, patch);
    this.writeAudit1(actorId, audit(before, structuredClone(cur)));
    return structuredClone(cur);
  }

  async getLinkedAccount(templeId: string) {
    const l = this.linked.get(templeId);
    return l ? structuredClone(l) : null;
  }

  async findLinkedAccountByProviderId(accountId: string) {
    const l = [...this.linked.values()].find((x) => x.providerAccountId === accountId);
    return l ? structuredClone(l) : null;
  }

  async findLinkedAccountByProductId(productId: string) {
    const l = [...this.linked.values()].find((x) => x.providerProductId === productId);
    return l ? structuredClone(l) : null;
  }

  async saveLinkedAccount(
    templeId: string,
    patch: LinkedAccountPatch,
    actorId: string | null,
    audit: AuditBuilder<LinkedAccountRecord> | null,
  ) {
    const now = this.now();
    const cur = this.linked.get(templeId);
    const before = cur ? structuredClone(cur) : null;
    let row: LinkedAccountRecord;
    if (!cur) {
      if (!patch.providerAccountId) throw new Error('providerAccountId is required to create');
      row = {
        id: randomUUID(),
        templeId,
        providerAccountId: patch.providerAccountId,
        providerProductId: patch.providerProductId ?? null,
        status: patch.status ?? 'created',
        statusDetail: patch.statusDetail ?? null,
        settlementSubmittedAt: patch.settlementSubmittedAt ?? null,
        lastSyncedAt: patch.lastSyncedAt ?? null,
        createdAt: now,
        updatedAt: now,
      };
      this.linked.set(templeId, row);
    } else {
      Object.assign(cur, patch, { updatedAt: now });
      row = cur;
    }
    if (actorId && audit) this.writeAudit1(actorId, audit(before, structuredClone(row)));
    return structuredClone(row);
  }

  async writeAudit(actorId: string, audit: TxAudit) {
    this.writeAudit1(actorId, audit);
  }

  /** Test helper: a temple that can take money (active + activated linked account). */
  seedBookable(
    over: Partial<TempleRecord> = {},
    accountId = `acc_test_${randomUUID().slice(0, 8)}`,
  ): TempleRecord {
    const now = this.now();
    const row: TempleRecord = {
      id: randomUUID(),
      slug: `temple-${randomUUID().slice(0, 8)}`,
      name: 'Shri Kashi Vishwanath Temple',
      nameHi: 'श्री काशी विश्वनाथ मंदिर',
      legalName: 'Shri Kashi Vishwanath Temple Trust',
      registrationNo: 'REG/UP/1983/0042',
      city: 'Varanasi',
      state: 'Uttar Pradesh',
      deitySlugs: ['shiva'],
      description: null,
      descriptionHi: null,
      images: [],
      latitude: null,
      longitude: null,
      commissionBps: 0,
      status: 'active',
      createdAt: now,
      updatedAt: now,
      ...over,
    };
    this.temples.set(row.id, row);
    this.onboarding.set(row.id, emptyOnboarding(row.id));
    this.linked.set(row.id, {
      id: randomUUID(),
      templeId: row.id,
      providerAccountId: accountId,
      providerProductId: `acc_prd_${row.id.slice(0, 8)}`,
      status: 'activated',
      statusDetail: null,
      settlementSubmittedAt: now,
      lastSyncedAt: now,
      createdAt: now,
      updatedAt: now,
    });
    return structuredClone(row);
  }
}
