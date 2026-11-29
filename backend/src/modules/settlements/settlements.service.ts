import { Inject, Injectable, Optional } from '@nestjs/common';
import type { AuditMeta } from '../admin/audit/audit-context.js';
import type { AuthUser } from '../auth/auth.types.js';
import { BOOKING_CLOCK, systemClock, type Clock } from '../bookings/clock.js';
import {
  TEMPLES_REPOSITORY,
  type TemplesRepository,
} from '../temples/repositories/temples.repository.js';
import { templeNotFound } from '../temples/errors.js';
import { settlementTooLarge } from '../temple-pujas/errors.js';
import { settlementCsv } from './csv.js';
import type { SettlementQuery } from './dto/schemas.js';
import {
  SETTLEMENTS_REPOSITORY,
  type SettlementsRepository,
} from './repositories/settlements.repository.js';
import {
  computeSettlementTotals,
  istRange,
  toSettlementLine,
  type SettlementLine,
  type SettlementTotals,
} from './settlement-totals.js';

export const SETTLEMENT_MAX_ROWS = 20_000;
export const DRIFT_AFTER_HOURS = 48;
const DRIFT_LIMIT = 200;

export interface SettlementReport {
  temple: { id: string; name: string };
  from: string;
  to: string;
  totals: SettlementTotals;
  lines: SettlementLine[];
  /** Captured, confirmed / paid, but the transfer is not `processed` after 48 h (any date). */
  drift: {
    kind: 'chadawa' | 'temple_puja';
    reference: string;
    transferStatus: string;
    capturedAt: string;
  }[];
}

/**
 * Per-temple settlement report (decision 11): chadawa AND temple puja, for an inclusive IST date range of at most 92 days.
 * The numbers come from the transaction tables only (never recomputed from the provider); the drift list is the separate
 * "transfer not processed after 48 h" check. Read-only; the CSV export is audited.
 */
@Injectable()
export class SettlementsService {
  private readonly clock: Clock;

  constructor(
    @Inject(SETTLEMENTS_REPOSITORY) private readonly repo: SettlementsRepository,
    @Inject(TEMPLES_REPOSITORY) private readonly temples: TemplesRepository,
    @Optional() @Inject(BOOKING_CLOCK) clock?: Clock,
  ) {
    this.clock = clock ?? systemClock;
  }

  async report(q: SettlementQuery): Promise<SettlementReport> {
    const range = istRange(q.from, q.to);
    if (!range) throw new RangeError('range validated by the query schema');
    const temple = await this.temples.findTemple(q.temple);
    if (!temple) throw templeNotFound();
    const rows = await this.repo.listRows(
      temple.id,
      range.start,
      range.end,
      SETTLEMENT_MAX_ROWS + 1,
    );
    // Totals from a truncated list would be wrong: refuse instead.
    if (rows.length > SETTLEMENT_MAX_ROWS) throw settlementTooLarge();
    const before = new Date(this.clock().getTime() - DRIFT_AFTER_HOURS * 3_600_000);
    const drift = await this.repo.listDrift(temple.id, before, DRIFT_LIMIT);
    return {
      temple: { id: temple.id, name: temple.name },
      from: q.from,
      to: q.to,
      totals: computeSettlementTotals(rows),
      lines: rows.map(toSettlementLine),
      drift: drift.map((d) => ({
        kind: d.kind,
        reference: d.reference,
        transferStatus: d.transferStatus,
        capturedAt: d.capturedAt.toISOString(),
      })),
    };
  }

  /** The CSV and its file name. The export is audited (who, which temple, which period, how many rows). */
  async exportCsv(
    actor: AuthUser,
    q: SettlementQuery,
    m: AuditMeta,
  ): Promise<{ csv: string; filename: string }> {
    const report = await this.report(q);
    await this.repo.writeAudit(actor.id, {
      action: 'settlement.export',
      targetType: 'temple',
      targetId: report.temple.id,
      requestId: m.requestId,
      ip: m.ip,
      before: null,
      after: { from: q.from, to: q.to, rows: report.lines.length, totals: report.totals },
    });
    return { csv: settlementCsv(report.lines), filename: `settlement-${q.from}-to-${q.to}.csv` };
  }

  /** `GET /admin/temples-lookup`: id and name only, for the filters of holders who cannot list temples. */
  async lookup(): Promise<{ items: { id: string; name: string }[] }> {
    const items: { id: string; name: string }[] = [];
    let after: { name: string; id: string } | undefined;
    for (let page = 0; page < 20; page++) {
      const rows = await this.temples.listTemples({ ...(after ? { after } : {}), limit: 100 });
      for (const t of rows) items.push({ id: t.id, name: t.name });
      const last = rows.at(-1);
      if (rows.length < 100 || !last) break;
      after = { name: last.name, id: last.id };
    }
    return { items };
  }
}
