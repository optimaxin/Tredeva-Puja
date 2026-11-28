import { Global, Module } from '@nestjs/common';

/**
 * How the dispatch / notification code pushes events to connected sockets (docs/PHASE6_CONTRACT.md, "Socket.IO events").
 * Slice 6b implements the real one inside its gateway; everything here only calls this interface after the database
 * write committed, so a missing or failing socket layer never loses data (the clients also poll).
 */
export const REALTIME_PUBLISHER = Symbol('REALTIME_PUBLISHER');

export interface RealtimePublisher {
  /** To the `user:<userId>` room. */
  emitToUser(userId: string, event: string, payload: unknown): void | Promise<void>;
  /** To the `booking:<bookingId>` room. */
  emitToBooking(bookingId: string, event: string, payload: unknown): void | Promise<void>;
}

export class NoopRealtimePublisher implements RealtimePublisher {
  emitToUser(): void {}
  emitToBooking(): void {}
}

/**
 * The provider behind REALTIME_PUBLISHER: forwards to a target that defaults to a no-op. 6b's gateway calls
 * `use(this)` when it starts (inject REALTIME_PUBLISHER, cast to this class), so no module has to override a token.
 * Errors from the target are swallowed here: an emit must never fail the request or job that triggered it.
 */
export class RealtimePublisherDelegate implements RealtimePublisher {
  private target: RealtimePublisher = new NoopRealtimePublisher();
  /** Last event publish failure message (diagnostics and tests). */
  lastError: string | null = null;

  use(target: RealtimePublisher): void {
    this.target = target;
  }

  emitToUser(userId: string, event: string, payload: unknown): Promise<void> {
    return this.safely(() => this.target.emitToUser(userId, event, payload));
  }

  emitToBooking(bookingId: string, event: string, payload: unknown): Promise<void> {
    return this.safely(() => this.target.emitToBooking(bookingId, event, payload));
  }

  private async safely(fn: () => void | Promise<void>): Promise<void> {
    try {
      await fn();
    } catch (e) {
      this.lastError = e instanceof Error ? e.message : String(e);
    }
  }
}

/** Global so any module (and 6b's gateway) can inject REALTIME_PUBLISHER without importing anything. */
@Global()
@Module({
  providers: [{ provide: REALTIME_PUBLISHER, useClass: RealtimePublisherDelegate }],
  exports: [REALTIME_PUBLISHER],
})
export class RealtimePublisherModule {}
