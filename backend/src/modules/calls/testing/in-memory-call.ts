import type { CallIssuance, CallRepository } from '../call.repository.js';

export class InMemoryCallRepository implements CallRepository {
  readonly sessions: CallIssuance[] = [];
  readonly startedEvents: string[] = [];

  recordIssuance(c: CallIssuance): Promise<{ firstCall: boolean }> {
    this.sessions.push({ ...c });
    const first = !this.startedEvents.includes(c.bookingId);
    if (first) this.startedEvents.push(c.bookingId);
    return Promise.resolve({ firstCall: first });
  }
}
