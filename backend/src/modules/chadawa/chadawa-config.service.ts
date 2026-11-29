import { Inject, Injectable } from '@nestjs/common';
import { ENV } from '../../config/config.module.js';
import type { Env } from '../../config/env.schema.js';
import type { AuditMeta } from '../admin/audit/audit-context.js';
import type { AuthUser } from '../auth/auth.types.js';
import { configPlaceholder } from '../bookings/errors.js';
import { configInvalid, configMissing } from '../temples/errors.js';
import { chadawaConfigDataSchema, type ChadawaConfigData } from './config.js';
import type { PutConfigBody } from './dto/schemas.js';
import {
  CHADAWA_REPOSITORY,
  type AuditBuilder,
  type ChadawaConfigRecord,
  type ChadawaRepository,
} from './repositories/chadawa.repository.js';

const HISTORY_LIMIT = 20;

export interface ChadawaConfigView {
  active: {
    version: number;
    isActive: boolean;
    isPlaceholder: boolean;
    data: ChadawaConfigData;
    note: string | null;
    createdAt: string;
  };
  history: {
    version: number;
    isActive: boolean;
    isPlaceholder: boolean;
    note: string | null;
    createdAt: string;
  }[];
}

const meta = (v: Omit<ChadawaConfigRecord, 'data'>) => ({
  version: v.version,
  isActive: v.isActive,
  isPlaceholder: v.isPlaceholder,
  note: v.note,
  createdAt: v.createdAt.toISOString(),
});

/**
 * The convenience-fee configuration (decision 6): versioned, one active row, placeholder flag, audited. A save is a NEW
 * version and stays a placeholder unless the admin ticks "confirmed by business" (same rule as pricing_config).
 */
@Injectable()
export class ChadawaConfigService {
  constructor(
    @Inject(CHADAWA_REPOSITORY) private readonly repo: ChadawaRepository,
    @Inject(ENV) private readonly env: Env,
  ) {}

  /** The active row, validated again on read (a hand-edited row must not price an offering silently wrong). */
  async requireActive(): Promise<ChadawaConfigRecord> {
    const row = await this.repo.getActiveConfig();
    if (!row) throw configMissing();
    const parsed = chadawaConfigDataSchema.safeParse(row.data);
    if (!parsed.success) {
      throw configInvalid(
        parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
      );
    }
    return { ...row, data: parsed.data };
  }

  /**
   * In APP_ENV=prod no offering is paid while the fee config is still a placeholder: 503 CONFIG_PLACEHOLDER (the same rule
   * and escape hatch as Phase 5 pricing). Quotes are never refused.
   */
  assertConfirmed(config: ChadawaConfigRecord): void {
    if (this.env.APP_ENV !== 'prod' || this.env.BOOKING_PRICING_ALLOW_PLACEHOLDER === true) return;
    if (config.isPlaceholder) throw configPlaceholder();
  }

  async get(): Promise<ChadawaConfigView> {
    const active = await this.requireActive();
    const history = await this.repo.listConfigHistory(HISTORY_LIMIT);
    return {
      active: { ...meta(active), data: active.data },
      history: history.map(meta),
    };
  }

  async put(actor: AuthUser, body: PutConfigBody, m: AuditMeta): Promise<ChadawaConfigView> {
    const audit: AuditBuilder<ChadawaConfigRecord> = (before, after) => ({
      action: 'chadawa.config.update',
      targetType: 'chadawa_config',
      targetId: String((after ?? before)?.version ?? ''),
      requestId: m.requestId,
      ip: m.ip,
      before: before && { ...meta(before), data: before.data },
      after: after && { ...meta(after), data: after.data },
    });
    await this.repo.putConfig(
      { data: body.data, isPlaceholder: !body.confirmedByBusiness, note: body.note ?? null },
      actor.id,
      audit,
    );
    return this.get();
  }
}
