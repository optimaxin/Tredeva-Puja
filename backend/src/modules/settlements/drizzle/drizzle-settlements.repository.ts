import { Injectable } from '@nestjs/common';
import { and, asc, eq, gte, inArray, isNotNull, lt, ne } from 'drizzle-orm';
import { DbService } from '../../../db/db.module.js';
import { adminAuditLog } from '../../../db/schema/admin-audit-log.js';
import { templePujaBookings } from '../../../db/schema/temple-pujas.js';
import { chadawaTransactions } from '../../../db/schema/temples.js';
import { redactPii } from '../../admin/pii-mask.js';
import type { SettlementRow } from '../settlement-totals.js';
import type {
  DriftRow,
  SettlementsRepository,
  TxAudit,
} from '../repositories/settlements.repository.js';

@Injectable()
export class DrizzleSettlementsRepository implements SettlementsRepository {
  constructor(private readonly dbService: DbService) {}

  private get db() {
    return this.dbService.client;
  }

  async listRows(
    templeId: string,
    start: Date,
    end: Date,
    limit: number,
  ): Promise<SettlementRow[]> {
    const chadawa = await this.db
      .select({
        reference: chadawaTransactions.reference,
        status: chadawaTransactions.status,
        capturedAt: chadawaTransactions.capturedAt,
        totalPaise: chadawaTransactions.totalPaise,
        offeringPaise: chadawaTransactions.offeringPaise,
        feePaise: chadawaTransactions.feePaise,
        feeGstPaise: chadawaTransactions.feeGstPaise,
        transferPaise: chadawaTransactions.transferPaise,
        transferStatus: chadawaTransactions.transferStatus,
        reversedPaise: chadawaTransactions.transferReversedPaise,
      })
      .from(chadawaTransactions)
      .where(
        and(
          eq(chadawaTransactions.templeId, templeId),
          inArray(chadawaTransactions.status, ['paid', 'refunded']),
          gte(chadawaTransactions.capturedAt, start),
          lt(chadawaTransactions.capturedAt, end),
        ),
      )
      .orderBy(asc(chadawaTransactions.capturedAt), asc(chadawaTransactions.id))
      .limit(limit);
    const pujas = await this.db
      .select({
        reference: templePujaBookings.reference,
        status: templePujaBookings.status,
        capturedAt: templePujaBookings.capturedAt,
        pricePaise: templePujaBookings.pricePaise,
        commissionPaise: templePujaBookings.commissionPaise,
        transferPaise: templePujaBookings.transferPaise,
        transferStatus: templePujaBookings.transferStatus,
        reversedPaise: templePujaBookings.transferReversedPaise,
      })
      .from(templePujaBookings)
      .where(
        and(
          eq(templePujaBookings.templeId, templeId),
          isNotNull(templePujaBookings.capturedAt),
          gte(templePujaBookings.capturedAt, start),
          lt(templePujaBookings.capturedAt, end),
        ),
      )
      .orderBy(asc(templePujaBookings.capturedAt), asc(templePujaBookings.id))
      .limit(limit);
    const rows: SettlementRow[] = [
      ...chadawa.map((r): SettlementRow => ({
        kind: 'chadawa',
        reference: r.reference,
        status: r.status,
        capturedAt: r.capturedAt!,
        grossPaise: r.totalPaise,
        offeringPaise: r.offeringPaise,
        retainedPaise: r.feePaise,
        feeGstPaise: r.feeGstPaise,
        transferPaise: r.transferPaise,
        transferStatus: r.transferStatus,
        reversedPaise: r.reversedPaise,
      })),
      ...pujas.map((r): SettlementRow => ({
        kind: 'temple_puja',
        reference: r.reference,
        status: r.status,
        capturedAt: r.capturedAt!,
        grossPaise: r.pricePaise,
        offeringPaise: 0,
        retainedPaise: r.commissionPaise,
        feeGstPaise: 0,
        transferPaise: r.transferPaise,
        transferStatus: r.transferStatus,
        reversedPaise: r.reversedPaise,
      })),
    ];
    rows.sort(
      (a, b) =>
        a.capturedAt.getTime() - b.capturedAt.getTime() || a.reference.localeCompare(b.reference),
    );
    return rows.slice(0, limit);
  }

  async listDrift(templeId: string, capturedBefore: Date, limit: number): Promise<DriftRow[]> {
    const chadawa = await this.db
      .select({
        reference: chadawaTransactions.reference,
        transferStatus: chadawaTransactions.transferStatus,
        capturedAt: chadawaTransactions.capturedAt,
      })
      .from(chadawaTransactions)
      .where(
        and(
          eq(chadawaTransactions.templeId, templeId),
          eq(chadawaTransactions.status, 'paid'),
          ne(chadawaTransactions.transferStatus, 'processed'),
          ne(chadawaTransactions.transferStatus, 'reversed'),
          lt(chadawaTransactions.capturedAt, capturedBefore),
        ),
      )
      .orderBy(asc(chadawaTransactions.capturedAt))
      .limit(limit);
    const pujas = await this.db
      .select({
        reference: templePujaBookings.reference,
        transferStatus: templePujaBookings.transferStatus,
        capturedAt: templePujaBookings.capturedAt,
      })
      .from(templePujaBookings)
      .where(
        and(
          eq(templePujaBookings.templeId, templeId),
          eq(templePujaBookings.status, 'confirmed'),
          ne(templePujaBookings.transferStatus, 'processed'),
          ne(templePujaBookings.transferStatus, 'reversed'),
          lt(templePujaBookings.capturedAt, capturedBefore),
        ),
      )
      .orderBy(asc(templePujaBookings.capturedAt))
      .limit(limit);
    return [
      ...chadawa.map((r): DriftRow => ({ kind: 'chadawa', ...r, capturedAt: r.capturedAt! })),
      ...pujas.map((r): DriftRow => ({ kind: 'temple_puja', ...r, capturedAt: r.capturedAt! })),
    ]
      .sort((a, b) => a.capturedAt.getTime() - b.capturedAt.getTime())
      .slice(0, limit);
  }

  async writeAudit(actorId: string, a: TxAudit): Promise<void> {
    await this.db.insert(adminAuditLog).values({
      actorUserId: actorId,
      action: a.action,
      targetType: a.targetType,
      targetId: a.targetId,
      before: redactPii(a.before),
      after: redactPii(a.after),
      requestId: a.requestId,
      ip: a.ip,
    });
  }
}
