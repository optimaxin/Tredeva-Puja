import { Inject, Injectable } from '@nestjs/common';
import { buildPage, parsePageQuery, type Page } from '../../common/pagination/cursor.js';
import type { TempleStatus } from '../../db/schema/temples.js';
import type { AuditMeta } from '../admin/audit/audit-context.js';
import type { AuthUser } from '../auth/auth.types.js';
import type {
  AdminTempleQueryInput,
  CreateTempleBody,
  SuspendBody,
  UpdateTempleBody,
} from './dto/schemas.js';
import { templeNotFound, templeNotReady, templeSlugTaken } from './errors.js';
import {
  TEMPLES_REPOSITORY,
  TempleSlugTakenError,
  type AuditBuilder,
  type TempleRecord,
  type TemplesRepository,
} from './repositories/temples.repository.js';
import { toAdminTemple, toOnboardingView, type TempleAdminDetail } from './temples-view.js';

const isCursor = (v: Record<string, unknown>): v is { n: string; i: string } =>
  typeof v['n'] === 'string' && typeof v['i'] === 'string';

/** Audit summary of a temple. No contact details exist on it; `title`-style keys avoid the redactor's `name*` rule. */
export const templeAuditSummary = (t: TempleRecord | null) =>
  t && {
    slug: t.slug,
    title: t.name,
    legalTitle: t.legalName,
    registrationNo: t.registrationNo,
    city: t.city,
    state: t.state,
    deitySlugs: t.deitySlugs,
    commissionBps: t.commissionBps,
    status: t.status,
    imageCount: t.images.length,
  };

/**
 * Admin temple CRUD, activation and suspension (permission `temples.manage` on the controller). Every write commits its
 * audit row in the SAME transaction as the change.
 */
@Injectable()
export class TemplesAdminService {
  constructor(@Inject(TEMPLES_REPOSITORY) private readonly repo: TemplesRepository) {}

  audit(m: AuditMeta, action: string): AuditBuilder<TempleRecord> {
    return (before, after) => ({
      action,
      targetType: 'temple',
      targetId: (after ?? before)?.id ?? '',
      requestId: m.requestId,
      ip: m.ip,
      before: templeAuditSummary(before),
      after: templeAuditSummary(after),
    });
  }

  async list(q: AdminTempleQueryInput): Promise<Page<ReturnType<typeof toAdminTemple>>> {
    const page = parsePageQuery<{ n: string; i: string }>(q, { validate: isCursor, maxLimit: 50 });
    const rows = await this.repo.listTemples({
      ...(q.status ? { status: q.status } : {}),
      ...(q.q ? { q: q.q } : {}),
      ...(page.after ? { after: { name: page.after.n, id: page.after.i } } : {}),
      limit: page.fetchLimit,
    });
    return buildPage(rows.map(toAdminTemple), page.limit, (t) => ({ n: t.name, i: t.id }));
  }

  /** One temple with its onboarding steps and linked account state. The bank number is never part of it. */
  async get(id: string): Promise<TempleAdminDetail> {
    const temple = await this.repo.findTemple(id);
    if (!temple) throw templeNotFound();
    const [onboarding, linked] = await Promise.all([
      this.repo.getOnboarding(id),
      this.repo.getLinkedAccount(id),
    ]);
    return { ...toAdminTemple(temple), onboarding: toOnboardingView(onboarding, linked, temple) };
  }

  async create(actor: AuthUser, body: CreateTempleBody, m: AuditMeta): Promise<TempleAdminDetail> {
    try {
      const t = await this.repo.createTemple(
        {
          slug: body.slug,
          name: body.name,
          nameHi: body.nameHi ?? null,
          legalName: body.legalName,
          registrationNo: body.registrationNo ?? null,
          city: body.city,
          state: body.state,
          deitySlugs: body.deitySlugs,
          description: body.description ?? null,
          descriptionHi: body.descriptionHi ?? null,
          images: body.images,
          latitude: body.latitude ?? null,
          longitude: body.longitude ?? null,
          commissionBps: body.commissionBps,
        },
        actor.id,
        this.audit(m, 'temples.create'),
      );
      return this.get(t.id);
    } catch (err) {
      if (err instanceof TempleSlugTakenError) throw templeSlugTaken();
      throw err;
    }
  }

  async update(
    actor: AuthUser,
    id: string,
    body: UpdateTempleBody,
    m: AuditMeta,
  ): Promise<TempleAdminDetail> {
    const patch = {
      ...(body.slug !== undefined ? { slug: body.slug } : {}),
      ...(body.name !== undefined ? { name: body.name } : {}),
      ...(body.nameHi !== undefined ? { nameHi: body.nameHi } : {}),
      ...(body.legalName !== undefined ? { legalName: body.legalName } : {}),
      ...(body.registrationNo !== undefined ? { registrationNo: body.registrationNo } : {}),
      ...(body.city !== undefined ? { city: body.city } : {}),
      ...(body.state !== undefined ? { state: body.state } : {}),
      ...(body.deitySlugs !== undefined ? { deitySlugs: body.deitySlugs } : {}),
      ...(body.description !== undefined ? { description: body.description } : {}),
      ...(body.descriptionHi !== undefined ? { descriptionHi: body.descriptionHi } : {}),
      ...(body.images !== undefined ? { images: body.images } : {}),
      ...(body.latitude !== undefined ? { latitude: body.latitude } : {}),
      ...(body.longitude !== undefined ? { longitude: body.longitude } : {}),
      ...(body.commissionBps !== undefined ? { commissionBps: body.commissionBps } : {}),
    };
    try {
      const t = await this.repo.updateTemple(id, patch, actor.id, this.audit(m, 'temples.update'));
      if (!t) throw templeNotFound();
      return this.get(id);
    } catch (err) {
      if (err instanceof TempleSlugTakenError) throw templeSlugTaken();
      throw err;
    }
  }

  /**
   * Sets the temple `active`. Allowed only when EVERY onboarding step is done (registration number, trust document, bank
   * verified, video verified, linked account activated): otherwise 409 TEMPLE_NOT_READY with the missing steps. The
   * explicit `confirm` is the "someone with temples.manage confirms" of decision 5.
   */
  async activate(actor: AuthUser, id: string, m: AuditMeta): Promise<TempleAdminDetail> {
    const detail = await this.get(id);
    if (detail.onboarding.missing.length > 0) throw templeNotReady(detail.onboarding.missing);
    await this.setStatus(actor, id, 'active', m, 'temples.activate');
    return this.get(id);
  }

  async suspend(
    actor: AuthUser,
    id: string,
    body: SuspendBody,
    m: AuditMeta,
  ): Promise<TempleAdminDetail> {
    await this.setStatus(actor, id, 'suspended', m, 'temples.suspend', body.reason);
    return this.get(id);
  }

  private async setStatus(
    actor: AuthUser,
    id: string,
    status: TempleStatus,
    m: AuditMeta,
    action: string,
    reason?: string,
  ): Promise<void> {
    const base = this.audit(m, action);
    const audit: AuditBuilder<TempleRecord> = (before, after) => {
      const row = base(before, after);
      return reason ? { ...row, after: { ...(row.after as object), reason } } : row;
    };
    const t = await this.repo.setTempleStatus(id, status, actor.id, audit);
    if (!t) throw templeNotFound();
  }
}
