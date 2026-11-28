import { Injectable, Logger } from '@nestjs/common';
import type { ActorRole, BookingStatus } from '../../db/schema/bookings.js';
import type { BookingRecord } from './repositories/records.js';
import type { BookingEvent } from './state-machine.js';

/** What an observer is told AFTER a transition committed. `before` / `after` are the rows as locked / as written. */
export interface TransitionNotice {
  bookingId: string;
  event: BookingEvent;
  from: BookingStatus;
  to: BookingStatus;
  actor: { userId: string | null; role: ActorRole };
  before: BookingRecord;
  after: BookingRecord;
  at: Date;
}

export type TransitionObserver = (notice: TransitionNotice) => void | Promise<void>;

/**
 * Post-commit extension point of `BookingTransitions` (Phase 6): realtime fan-out, chat timers, tracking clean-up.
 * Observers are best effort: they run after the transaction, never delay or fail the transition, and an error is only
 * logged. Anything that MUST happen goes through the outbox instead. `idle()` lets tests wait for in-flight observers.
 */
@Injectable()
export class TransitionObservers {
  private readonly logger = new Logger('TransitionObservers');
  private readonly observers: TransitionObserver[] = [];
  private readonly inFlight = new Set<Promise<void>>();

  register(observer: TransitionObserver): void {
    this.observers.push(observer);
  }

  /** Fire and forget: returns at once; use `idle()` to wait. */
  publish(notice: TransitionNotice): void {
    for (const observer of this.observers) {
      const run: Promise<void> = Promise.resolve()
        .then(() => observer(notice))
        .catch((err: unknown) =>
          this.logger.warn(
            `transition observer failed for ${notice.event}: ${err instanceof Error ? err.message : String(err)}`,
          ),
        )
        .finally(() => this.inFlight.delete(run));
      this.inFlight.add(run);
    }
  }

  async idle(): Promise<void> {
    while (this.inFlight.size > 0) await Promise.allSettled([...this.inFlight]);
  }
}
