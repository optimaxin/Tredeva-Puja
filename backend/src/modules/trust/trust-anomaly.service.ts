import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import * as Sentry from '@sentry/node';
import { BOOKING_CLOCK, systemClock, type Clock } from '../bookings/clock.js';
import type { AnomalyRunResult } from './dto/ops-schemas.js';
import { TrustFlagsService } from './trust-flags.service.js';
import { TRUST_OPS_REPOSITORY, type TrustOpsRepository } from './trust-ops.repository.js';
import { TRUST_REPOSITORY, type TrustRepository } from './trust.repository.js';

const DAY_MS = 86_400_000;
const isoDay = (d: Date) => d.toISOString().slice(0, 10);

/**
 * Nightly anomaly jobs (docs/PHASE9_CONTRACT.md 9c.2). Rule-based, no ML. Idempotent: a flag is keyed by
 * (kind 'anomaly', dedupeKey) so re-running the same day (or manually) creates nothing new.
 *  - online_rejecting: key `anomaly:online_rejecting:<panditId>:<UTC day>`, and skipped while an OPEN flag of that rule exists
 *    for the pandit (so a pandit who stays bad is not re-flagged every night).
 *  - repeat_drop: key `anomaly:repeat_drop:<customerId>:<panditId>:<last completed day>` (a pair is flagged again only after
 *    they complete another booking together).
 * Evidence is counts and ids only.
 */
@Injectable()
export class TrustAnomalyService {
  private readonly logger = new Logger('TrustAnomalies');
  private readonly clock: Clock;

  constructor(
    @Inject(TRUST_OPS_REPOSITORY) private readonly ops: TrustOpsRepository,
    @Inject(TRUST_REPOSITORY) private readonly flags: TrustRepository,
    private readonly flagService: TrustFlagsService,
    @Optional() @Inject(BOOKING_CLOCK) clock?: Clock,
  ) {
    this.clock = clock ?? systemClock;
  }

  async run(): Promise<AnomalyRunResult> {
    const now = this.clock();
    const day = isoDay(now);
    const rules = await this.ops.activeRules();
    const result: AnomalyRunResult = {
      day,
      onlineRejecting: { found: 0, created: 0 },
      repeatThenDrop: { found: 0, created: 0 },
    };

    try {
      const since = new Date(now.getTime() - rules.rejectWindowDays * DAY_MS);
      const hits = await this.ops.findRejectingPandits(since, rules);
      result.onlineRejecting.found = hits.length;
      for (const h of hits) {
        const open = await this.flags.list({ kind: 'anomaly', subjectPanditId: h.panditId, status: 'open', limit: 20 });
        if (open.some((f) => f.evidence.rule === 'online_rejecting')) continue;
        const r = await this.flagService.raiseAbout(
          {
            kind: 'anomaly',
            userId: h.userId,
            bookingId: null,
            severity: 'normal',
            evidence: {
              rule: 'online_rejecting',
              panditId: h.panditId,
              offers: h.offers,
              rejectedOrExpired: h.rejectedOrExpired,
              windowDays: rules.rejectWindowDays,
              rulesVersion: rules.version,
            },
            dedupeKey: `anomaly:online_rejecting:${h.panditId}:${day}`,
          },
          h.panditId,
        );
        if (r.created) result.onlineRejecting.created++;
      }
    } catch (err) {
      this.logger.error(`online_rejecting failed: ${(err as Error).message}`);
      Sentry.captureException(err);
      throw err;
    }

    try {
      const hits = await this.ops.findRepeatThenDrop(now, rules);
      result.repeatThenDrop.found = hits.length;
      for (const h of hits) {
        const r = await this.flagService.raiseAbout(
          {
            kind: 'anomaly',
            userId: h.panditUserId,
            bookingId: null,
            severity: 'normal',
            evidence: {
              rule: 'repeat_drop',
              panditId: h.panditId,
              customerId: h.customerId,
              completed: h.completed,
              lastCompletedAt: h.lastCompletedAt.toISOString(),
              rulesVersion: rules.version,
            },
            dedupeKey: `anomaly:repeat_drop:${h.customerId}:${h.panditId}:${isoDay(h.lastCompletedAt)}`,
          },
          h.panditId,
        );
        if (r.created) result.repeatThenDrop.created++;
      }
    } catch (err) {
      this.logger.error(`repeat_drop failed: ${(err as Error).message}`);
      Sentry.captureException(err);
      throw err;
    }
    return result;
  }
}
