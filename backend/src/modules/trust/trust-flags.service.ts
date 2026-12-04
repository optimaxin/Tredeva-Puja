import { Inject, Injectable, Optional } from '@nestjs/common';
import { BOOKING_CLOCK, systemClock, type Clock } from '../bookings/clock.js';
import { PANDITS_REPOSITORY, type PanditsRepository } from '../pandits/repositories/pandits.repository.js';
import type { RaiseFlagInput, TrustFlagPort } from './trust-flag.port.js';
import { TRUST_REPOSITORY, type TrustRepository } from './trust.repository.js';

/**
 * `TRUST_FLAG_PORT` (Phase 9). Raises review-call, anomaly and mystery-shop flags, idempotent on (kind, dedupeKey).
 * The flag's `subject_pandit_id` is the pandit profile owning `userId` (null when the user is not a pandit).
 * No staff notification here: `trust_flag_high` is booking-shaped, and these flags live in the queue (`/admin/trust/flags?kind=`).
 */
@Injectable()
export class TrustFlagsService implements TrustFlagPort {
  private readonly clock: Clock;

  constructor(
    @Inject(TRUST_REPOSITORY) private readonly repo: TrustRepository,
    @Inject(PANDITS_REPOSITORY) private readonly pandits: PanditsRepository,
    @Optional() @Inject(BOOKING_CLOCK) clock?: Clock,
  ) {
    this.clock = clock ?? systemClock;
  }

  async raise(input: RaiseFlagInput): Promise<{ created: boolean; flagId: string }> {
    const subject = await this.pandits.findByUserId(input.userId);
    return this.raiseAbout(input, subject?.id ?? null);
  }

  /** Same as `raise` when the caller already knows the pandit profile id. */
  async raiseAbout(input: RaiseFlagInput, subjectPanditId: string | null): Promise<{ created: boolean; flagId: string }> {
    const { flag, created } = await this.repo.createFlag({
      bookingId: input.bookingId,
      userId: input.userId,
      messageId: null,
      kind: input.kind,
      severity: input.severity,
      evidence: input.evidence,
      createdAt: this.clock(),
      subjectPanditId,
      dedupeKey: input.dedupeKey,
    });
    return { created, flagId: flag.id };
  }
}
