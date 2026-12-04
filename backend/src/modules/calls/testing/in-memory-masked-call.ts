import { randomUUID } from 'node:crypto';
import {
  TERMINAL_STATUSES,
  type MaskedCallRecord,
  type MaskedCallRepository,
} from '../masked/masked-call.repository.js';
import { type MaskedCallProviderError } from '../masked/masked-call.provider.js';
import type { MaskedCallProvider, MaskedCallRequest } from '../masked/masked-call.provider.js';

export class InMemoryMaskedCallRepository implements MaskedCallRepository {
  readonly rows: MaskedCallRecord[] = [];

  create(input: Parameters<MaskedCallRepository['create']>[0]): Promise<MaskedCallRecord> {
    const row: MaskedCallRecord = {
      id: randomUUID(),
      bookingId: input.bookingId,
      initiatorUserId: input.initiatorUserId,
      initiatorParty: input.initiatorParty,
      provider: input.provider,
      providerCallId: null,
      status: 'requested',
      durationSeconds: null,
      failureReason: null,
      requestedAt: input.now,
      updatedAt: input.now,
      endedAt: null,
    };
    this.rows.push(row);
    return Promise.resolve({ ...row });
  }

  hasInFlight(bookingId: string, since: Date): Promise<boolean> {
    return Promise.resolve(
      this.rows.some(
        (r) =>
          r.bookingId === bookingId &&
          (r.status === 'requested' || r.status === 'in_progress') &&
          r.requestedAt.getTime() >= since.getTime(),
      ),
    );
  }

  setProviderCallId(id: string, providerCallId: string, now: Date): Promise<void> {
    const r = this.rows.find((x) => x.id === id);
    if (r) Object.assign(r, { providerCallId, updatedAt: now });
    return Promise.resolve();
  }

  markFailed(id: string, reason: string, now: Date): Promise<void> {
    const r = this.rows.find((x) => x.id === id);
    if (r && !TERMINAL_STATUSES.includes(r.status)) {
      Object.assign(r, { status: 'failed', failureReason: reason, updatedAt: now, endedAt: now });
    }
    return Promise.resolve();
  }

  applyStatus(input: Parameters<MaskedCallRepository['applyStatus']>[0]): Promise<MaskedCallRecord | null> {
    const r = this.rows.find(
      (x) =>
        (input.id !== null && x.id === input.id) ||
        (input.providerCallId !== null && x.providerCallId === input.providerCallId),
    );
    if (!r) return Promise.resolve(null);
    if (!TERMINAL_STATUSES.includes(r.status)) {
      Object.assign(r, {
        status: input.status,
        updatedAt: input.now,
        ...(TERMINAL_STATUSES.includes(input.status) ? { endedAt: input.now } : {}),
        ...(input.durationSeconds !== null ? { durationSeconds: input.durationSeconds } : {}),
        ...(input.providerCallId ? { providerCallId: input.providerCallId } : {}),
      });
    }
    return Promise.resolve({ ...r });
  }
}

/** Records connect() requests; `failWith` makes the next one throw. */
export class FakeMaskedCallProvider implements MaskedCallProvider {
  readonly id = 'exotel' as const;
  readonly requests: MaskedCallRequest[] = [];
  configured = true;
  failWith: MaskedCallProviderError | null = null;
  private n = 0;

  isConfigured(): boolean {
    return this.configured;
  }

  connect(req: MaskedCallRequest): Promise<{ providerCallId: string }> {
    if (this.failWith) {
      const e = this.failWith;
      this.failWith = null;
      return Promise.reject(e);
    }
    this.requests.push({ ...req });
    return Promise.resolve({ providerCallId: `fake-call-${++this.n}` });
  }
}
