import type { TransferStatus } from '../../../db/schema/temples.js';
import type { TxAudit } from '../../bookings/repositories/records.js';
import type { SettlementRow } from '../settlement-totals.js';

export const SETTLEMENTS_REPOSITORY = Symbol('SETTLEMENTS_REPOSITORY');
export type { TxAudit };

export interface DriftRow {
  kind: 'chadawa' | 'temple_puja';
  reference: string;
  transferStatus: TransferStatus;
  capturedAt: Date;
}

/** Read-only access to the two transaction tables (chadawa and temple puja bookings), plus the export audit row. */
export interface SettlementsRepository {
  /**
   * Captured payments of one temple with `captured_at` in `[start, end)`, oldest first, from BOTH products. Chadawa: paid or
   * refunded. Temple puja: every captured booking (including a payment whose seat was lost). At most `limit` rows.
   */
  listRows(templeId: string, start: Date, end: Date, limit: number): Promise<SettlementRow[]>;
  /** Paid / confirmed bookings of the temple (any date) captured before `capturedBefore` whose transfer is not settled. */
  listDrift(templeId: string, capturedBefore: Date, limit: number): Promise<DriftRow[]>;
  /** The export audit row (a GET, so the admin audit interceptor does not write it). */
  writeAudit(actorId: string, audit: TxAudit): Promise<void>;
}
