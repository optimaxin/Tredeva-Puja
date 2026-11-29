/* eslint-disable @typescript-eslint/require-await -- in-memory fake: async only to satisfy the repository interface */
import type { InMemoryChadawaRepository } from '../../chadawa/testing/in-memory.js';
import type { InMemoryTemplePujasRepository } from '../../temple-pujas/testing/in-memory.js';
import type { SettlementRow } from '../settlement-totals.js';
import type {
  DriftRow,
  SettlementsRepository,
  TxAudit,
} from '../repositories/settlements.repository.js';

/** Reads the two in-memory transaction stores (the same rows production reads from its two tables). */
export class InMemorySettlementsRepository implements SettlementsRepository {
  readonly audits: ({ actorId: string } & TxAudit)[] = [];

  constructor(
    private readonly chadawa: InMemoryChadawaRepository,
    private readonly pujas: InMemoryTemplePujasRepository,
  ) {}

  async listRows(templeId: string, start: Date, end: Date, limit: number) {
    const rows: SettlementRow[] = [];
    for (const t of this.chadawa.transactions.values()) {
      if (
        t.templeId === templeId &&
        (t.status === 'paid' || t.status === 'refunded') &&
        t.capturedAt &&
        t.capturedAt >= start &&
        t.capturedAt < end
      ) {
        rows.push({
          kind: 'chadawa',
          reference: t.reference,
          status: t.status,
          capturedAt: t.capturedAt,
          grossPaise: t.totalPaise,
          offeringPaise: t.offeringPaise,
          retainedPaise: t.feePaise,
          feeGstPaise: t.feeGstPaise,
          transferPaise: t.transferPaise,
          transferStatus: t.transferStatus,
          reversedPaise: t.transferReversedPaise,
        });
      }
    }
    for (const b of this.pujas.bookings.values()) {
      if (b.templeId === templeId && b.capturedAt && b.capturedAt >= start && b.capturedAt < end) {
        rows.push({
          kind: 'temple_puja',
          reference: b.reference,
          status: b.status,
          capturedAt: b.capturedAt,
          grossPaise: b.pricePaise,
          offeringPaise: 0,
          retainedPaise: b.commissionPaise,
          feeGstPaise: 0,
          transferPaise: b.transferPaise,
          transferStatus: b.transferStatus,
          reversedPaise: b.transferReversedPaise,
        });
      }
    }
    return rows
      .sort(
        (a, b) =>
          a.capturedAt.getTime() - b.capturedAt.getTime() || a.reference.localeCompare(b.reference),
      )
      .slice(0, limit);
  }

  async listDrift(templeId: string, capturedBefore: Date, limit: number) {
    const rows: DriftRow[] = [];
    const open = (s: string) => s !== 'processed' && s !== 'reversed';
    for (const t of this.chadawa.transactions.values()) {
      if (
        t.templeId === templeId &&
        t.status === 'paid' &&
        open(t.transferStatus) &&
        t.capturedAt &&
        t.capturedAt < capturedBefore
      ) {
        rows.push({
          kind: 'chadawa',
          reference: t.reference,
          transferStatus: t.transferStatus,
          capturedAt: t.capturedAt,
        });
      }
    }
    for (const b of this.pujas.bookings.values()) {
      if (
        b.templeId === templeId &&
        b.status === 'confirmed' &&
        open(b.transferStatus) &&
        b.capturedAt &&
        b.capturedAt < capturedBefore
      ) {
        rows.push({
          kind: 'temple_puja',
          reference: b.reference,
          transferStatus: b.transferStatus,
          capturedAt: b.capturedAt,
        });
      }
    }
    return rows.sort((a, b) => a.capturedAt.getTime() - b.capturedAt.getTime()).slice(0, limit);
  }

  async writeAudit(actorId: string, audit: TxAudit) {
    this.audits.push({ actorId, ...structuredClone(audit) });
  }
}
