import { Inject, Injectable } from '@nestjs/common';
import type { z } from 'zod';
import type { AuditMeta } from '../admin/audit/audit-context.js';
import type { AuthUser } from '../auth/auth.types.js';
import type {
  PutPricingConfigBody,
  PutRefundPolicyBody,
  UpdateCityBandBody,
  UpdateFestivalSurgeBody,
  UpdateShubhMuhuratBody,
  shubhMuhuratSchema,
  cityBandSchema,
  festivalSurgeSchema,
  pricingConfigResponseSchema,
  refundPolicyResponseSchema,
} from './dto/schemas.js';
import {
  badReference,
  cityBandExists,
  cityBandNotFound,
  surgeNotFound,
  validationError,
  muhuratNotFound,
} from './errors.js';
import type { CityBandInput, FestivalSurgeInput, ShubhMuhuratInput } from './pricing/config.js';
import {
  BOOKINGS_REPOSITORY,
  type AuditBuilder,
  type BookingsRepository,
} from './repositories/bookings.repository.js';
import type {
  CityBandRecord,
  FestivalSurgeRecord,
  ShubhMuhuratRecord,
  PricingConfigRecord,
  RefundPolicyRecord,
  TxAudit,
} from './repositories/records.js';

export type PricingConfigResponse = z.infer<typeof pricingConfigResponseSchema>;
export type RefundPolicyResponse = z.infer<typeof refundPolicyResponseSchema>;
export type CityBandView = z.infer<typeof cityBandSchema>;
export type FestivalSurgeView = z.infer<typeof festivalSurgeSchema>;
export type ShubhMuhuratView = z.infer<typeof shubhMuhuratSchema>;

const HISTORY_LIMIT = 20;

type Versioned = PricingConfigRecord | RefundPolicyRecord;
const meta = (v: Versioned) => ({
  version: v.version,
  isActive: v.isActive,
  isPlaceholder: v.isPlaceholder,
  createdAt: v.createdAt.toISOString(),
  note: v.note,
});

// Audit rows go through redactPii, which blanks any key that starts with "name": surges use "title".
const surgeSummary = (s: FestivalSurgeRecord | null) =>
  s && {
    title: s.name,
    startsOn: s.startsOn,
    endsOn: s.endsOn,
    multiplierBps: s.multiplierBps,
    pujaTypeId: s.pujaTypeId,
    categoryId: s.categoryId,
    active: s.active,
  };

/**
 * Admin editing of pricing configuration (permission pricing.manage on the controller). Every save of the pricing
 * config or the refund policy is a NEW version (old ones stay, bookings point at the version that priced them).
 * A saved version is a placeholder unless the admin ticks "confirmed by business".
 */
@Injectable()
export class PricingAdminService {
  constructor(@Inject(BOOKINGS_REPOSITORY) private readonly repo: BookingsRepository) {}

  private audit<T>(
    m: AuditMeta,
    action: string,
    targetType: string,
    targetId: (v: T | null) => string,
    summary: (v: T | null) => unknown,
  ): AuditBuilder<T> {
    return (before, after): TxAudit => ({
      action,
      targetType,
      targetId: targetId(after ?? before),
      requestId: m.requestId,
      ip: m.ip,
      before: summary(before),
      after: summary(after),
    });
  }

  // ------------------------------------------------------------------ pricing config
  async getConfig(): Promise<PricingConfigResponse> {
    const [active, history] = await Promise.all([
      this.repo.getActivePricingRecord(),
      this.repo.listPricingVersions(HISTORY_LIMIT),
    ]);
    return {
      active: { ...meta(active), data: active.data },
      history: history.map(meta),
    };
  }

  async putConfig(
    actor: AuthUser,
    body: PutPricingConfigBody,
    m: AuditMeta,
  ): Promise<PricingConfigResponse> {
    await this.repo.savePricingConfigAudited(
      { data: body.data, isPlaceholder: !body.confirmedByBusiness, note: body.note ?? null },
      actor.id,
      this.audit<PricingConfigRecord>(
        m,
        'pricing.config.update',
        'pricing_config',
        (v) => String(v?.version ?? ''),
        (v) => v && { version: v.version, isPlaceholder: v.isPlaceholder, data: v.data },
      ),
    );
    return this.getConfig();
  }

  // ------------------------------------------------------------------ refund policy
  async getRefundPolicy(): Promise<RefundPolicyResponse> {
    const [active, history] = await Promise.all([
      this.repo.getActiveRefundPolicy(),
      this.repo.listRefundPolicyVersions(HISTORY_LIMIT),
    ]);
    return {
      active: { ...meta(active), data: active.data },
      history: history.map(meta),
    };
  }

  async putRefundPolicy(
    actor: AuthUser,
    body: PutRefundPolicyBody,
    m: AuditMeta,
  ): Promise<RefundPolicyResponse> {
    await this.repo.saveRefundPolicyAudited(
      { data: body.data, isPlaceholder: !body.confirmedByBusiness, note: body.note ?? null },
      actor.id,
      this.audit<RefundPolicyRecord>(
        m,
        'pricing.refund_policy.update',
        'refund_policy',
        (v) => String(v?.version ?? ''),
        (v) => v && { version: v.version, isPlaceholder: v.isPlaceholder, data: v.data },
      ),
    );
    return this.getRefundPolicy();
  }

  // ------------------------------------------------------------------ city bands
  async listCityBands(): Promise<{ items: CityBandView[] }> {
    return { items: await this.repo.listCityBands() };
  }

  private bandAudit(m: AuditMeta, action: string) {
    return this.audit<CityBandRecord>(
      m,
      action,
      'city_band',
      (v) => v?.id ?? '',
      (v) =>
        v && {
          matchType: v.matchType,
          matchValue: v.matchValue,
          band: v.band,
          multiplierBps: v.multiplierBps,
          active: v.active,
        },
    );
  }

  async createCityBand(actor: AuthUser, input: CityBandInput, m: AuditMeta): Promise<CityBandView> {
    const res = await this.repo.createCityBandAudited(
      input,
      actor.id,
      this.bandAudit(m, 'pricing.city_band.create'),
    );
    if (!res.ok) throw cityBandExists();
    return res.value;
  }

  async updateCityBand(
    actor: AuthUser,
    id: string,
    patch: UpdateCityBandBody,
    m: AuditMeta,
  ): Promise<CityBandView> {
    const res = await this.repo.updateCityBandAudited(
      id,
      patch,
      actor.id,
      this.bandAudit(m, 'pricing.city_band.update'),
    );
    if (!res.ok) throw res.reason === 'not_found' ? cityBandNotFound() : cityBandExists();
    return res.value;
  }

  async deleteCityBand(actor: AuthUser, id: string, m: AuditMeta): Promise<void> {
    const res = await this.repo.deleteCityBandAudited(
      id,
      actor.id,
      this.bandAudit(m, 'pricing.city_band.delete'),
    );
    if (!res.ok) throw cityBandNotFound();
  }

  // ------------------------------------------------------------------ festival surges
  async listSurges(): Promise<{ items: FestivalSurgeView[] }> {
    return { items: await this.repo.listFestivalSurges() };
  }

  private surgeAudit(m: AuditMeta, action: string) {
    return this.audit<FestivalSurgeRecord>(
      m,
      action,
      'festival_surge',
      (v) => v?.id ?? '',
      surgeSummary,
    );
  }

  async createSurge(
    actor: AuthUser,
    input: FestivalSurgeInput,
    m: AuditMeta,
  ): Promise<FestivalSurgeView> {
    const res = await this.repo.createFestivalSurgeAudited(
      input,
      actor.id,
      this.surgeAudit(m, 'pricing.festival_surge.create'),
    );
    if (!res.ok) throw badReference('puja or category');
    return res.value;
  }

  async updateSurge(
    actor: AuthUser,
    id: string,
    patch: UpdateFestivalSurgeBody,
    m: AuditMeta,
  ): Promise<FestivalSurgeView> {
    const current = (await this.repo.listFestivalSurges()).find((s) => s.id === id);
    if (!current) throw surgeNotFound();
    const next = { ...current, ...strip(patch) };
    if (next.endsOn < next.startsOn) throw validationError('endsOn is before startsOn');
    if (next.pujaTypeId && next.categoryId) {
      throw validationError('scope by puja OR category, not both');
    }
    const res = await this.repo.updateFestivalSurgeAudited(
      id,
      patch,
      actor.id,
      this.surgeAudit(m, 'pricing.festival_surge.update'),
    );
    if (!res.ok)
      throw res.reason === 'not_found' ? surgeNotFound() : badReference('puja or category');
    return res.value;
  }

  async deleteSurge(actor: AuthUser, id: string, m: AuditMeta): Promise<void> {
    const res = await this.repo.deleteFestivalSurgeAudited(
      id,
      actor.id,
      this.surgeAudit(m, 'pricing.festival_surge.delete'),
    );
    if (!res.ok) throw surgeNotFound();
  }

  // ------------------------------------------------------------------ Shubh Muhurat
  async listMuhurats(pujaTypeId?: string): Promise<{ items: ShubhMuhuratView[] }> {
    return { items: await this.repo.listShubhMuhurats(pujaTypeId) };
  }

  private muhuratAudit(m: AuditMeta, action: string) {
    return this.audit<ShubhMuhuratRecord>(
      m,
      action,
      'shubh_muhurat',
      (v) => v?.id ?? '',
      muhuratSummary,
    );
  }

  async createMuhurat(
    actor: AuthUser,
    input: ShubhMuhuratInput,
    m: AuditMeta,
  ): Promise<ShubhMuhuratView> {
    const res = await this.repo.createShubhMuhuratAudited(
      input,
      actor.id,
      this.muhuratAudit(m, 'pricing.shubh_muhurat.create'),
    );
    if (!res.ok) throw badReference('puja');
    return res.value;
  }

  async updateMuhurat(
    actor: AuthUser,
    id: string,
    patch: UpdateShubhMuhuratBody,
    m: AuditMeta,
  ): Promise<ShubhMuhuratView> {
    const current = (await this.repo.listShubhMuhurats()).find((x) => x.id === id);
    if (!current) throw muhuratNotFound();
    const next = { ...current, ...strip(patch) };
    const ms = new Date(next.endsAt).getTime() - new Date(next.startsAt).getTime();
    if (ms <= 0) throw validationError('endsAt is before startsAt');
    if (ms > 24 * 3_600_000) throw validationError('a muhurat is at most 24 hours');
    const res = await this.repo.updateShubhMuhuratAudited(
      id,
      patch,
      actor.id,
      this.muhuratAudit(m, 'pricing.shubh_muhurat.update'),
    );
    if (!res.ok) throw muhuratNotFound();
    return res.value;
  }

  async deleteMuhurat(actor: AuthUser, id: string, m: AuditMeta): Promise<void> {
    const res = await this.repo.deleteShubhMuhuratAudited(
      id,
      actor.id,
      this.muhuratAudit(m, 'pricing.shubh_muhurat.delete'),
    );
    if (!res.ok) throw muhuratNotFound();
  }
}

const strip = <T extends object>(obj: T): Partial<T> =>
  Object.fromEntries(Object.entries(obj).filter(([, v]) => v !== undefined)) as Partial<T>;

const muhuratSummary = (s: ShubhMuhuratRecord | null) =>
  s && {
    title: s.nameEn,
    pujaTypeId: s.pujaTypeId,
    startsAt: s.startsAt,
    endsAt: s.endsAt,
    premiumBps: s.premiumBps,
    active: s.active,
  };
