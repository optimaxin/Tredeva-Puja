import { Inject, Injectable, Optional } from '@nestjs/common';
import type { AuditMeta } from '../admin/audit/audit-context.js';
import type { AuthUser } from '../auth/auth.types.js';
import { BOOKING_CLOCK, systemClock, type Clock } from '../bookings/clock.js';
import type { TrustRulesBody, TrustRulesView } from './dto/ops-schemas.js';
import { TRUST_OPS_REPOSITORY, type TrustOpsRepository, type TrustRulesRecord } from './trust-ops.repository.js';

export const rulesView = (r: TrustRulesRecord): TrustRulesView => ({
  version: r.version,
  isPlaceholder: r.isPlaceholder,
  rejectWindowDays: r.rejectWindowDays,
  rejectMinOffers: r.rejectMinOffers,
  rejectRatioBps: r.rejectRatioBps,
  repeatMinCompleted: r.repeatMinCompleted,
  repeatWindowDays: r.repeatWindowDays,
  repeatGapDays: r.repeatGapDays,
  penaltyWindowDays: r.penaltyWindowDays,
  penaltyStep1Paise: r.penaltyStep1Paise,
  penaltyStep2Paise: r.penaltyStep2Paise,
  createdBy: r.createdBy,
  createdAt: r.createdAt.toISOString(),
});

/** The versioned `trust_rules` singleton: anomaly thresholds and penalty amounts. Every save is a new audited version. */
@Injectable()
export class TrustRulesService {
  private readonly clock: Clock;

  constructor(
    @Inject(TRUST_OPS_REPOSITORY) private readonly repo: TrustOpsRepository,
    @Optional() @Inject(BOOKING_CLOCK) clock?: Clock,
  ) {
    this.clock = clock ?? systemClock;
  }

  async get(): Promise<TrustRulesView> {
    return rulesView(await this.repo.activeRules());
  }

  async save(actor: AuthUser, body: TrustRulesBody, meta: AuditMeta): Promise<TrustRulesView> {
    const saved = await this.repo.saveRules(body, actor.id, this.clock(), (before, after) => ({
      action: 'trust.rules.save',
      targetType: 'trust_rules',
      targetId: String(after?.version ?? ''),
      requestId: meta.requestId,
      ip: meta.ip,
      before: before && { version: before.version, isPlaceholder: before.isPlaceholder },
      after: after && { ...body, version: after.version },
    }));
    return rulesView(saved);
  }
}
