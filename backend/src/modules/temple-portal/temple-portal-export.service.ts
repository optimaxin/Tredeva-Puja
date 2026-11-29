import { Inject, Injectable, Optional } from '@nestjs/common';
import { Readable } from 'node:stream';
import type { AuditMeta } from '../admin/audit/audit-context.js';
import { BOOKING_CLOCK, systemClock, type Clock } from '../bookings/clock.js';
import { templeNotFound } from '../temples/errors.js';
import {
  TEMPLES_REPOSITORY,
  type TemplesRepository,
} from '../temples/repositories/temples.repository.js';
import { templeSlotNotFound } from '../temple-pujas/errors.js';
import { csvRow, csvStart, exportFilename } from './csv.js';
import {
  EXPORT_MAX_ROWS,
  EXPORT_PAGE_SIZE,
  MAX_RANGE_DAYS,
  MAX_SETTLEMENT_DAYS,
} from './constants.js';
import type { BookingsExportQuery, ChadawaExportQuery, RangeQuery } from './dto/schemas.js';
import { exportTooLarge } from './errors.js';
import { istDay, istIso, resolveRange } from './range.js';
import {
  TEMPLE_PORTAL_REPOSITORY,
  type Keyset,
  type TemplePortalRepository,
} from './repositories/temple-portal.repository.js';
import { TemplePortalReadService } from './temple-portal-read.service.js';
import type { TempleScope } from './temple-scope.guard.js';

export interface ExportFile {
  filename: string;
  stream: Readable;
}

const CHADAWA_HEADER = [
  'reference',
  'created_at_ist',
  'paid_at_ist',
  'offering',
  'offering_paise',
  'devotee_name',
  'sankalp_names',
  'status',
  'transfer_status',
  'refunded_paise',
  'receipt_number',
] as const;
const BOOKING_HEADER = [
  'reference',
  'created_at_ist',
  'puja',
  'slot_starts_at_ist',
  'viewing_mode',
  'devotee_name',
  'sankalp_names',
  'price_paise',
  'commission_paise',
  'net_paise',
  'status',
  'transfer_status',
] as const;
const SETTLEMENT_HEADER = [
  'kind',
  'reference',
  'captured_at_ist',
  'status',
  'gross_paise',
  'commission_paise',
  'net_paise',
  'transfer_status',
  'reversed_paise',
] as const;
const ROSTER_HEADER = [
  'reference',
  'devotee_name',
  'sankalp_names',
  'viewing_mode',
  'status',
] as const;

/**
 * CSV exports (manager / owner; decision 11): at most 50,000 rows (413 EXPORT_TOO_LARGE is answered BEFORE anything is sent),
 * streamed page by page, UTF-8 with a BOM, CRLF, every text cell through the formula-injection guard
 * (`= + - @ \t \r` are prefixed with `'`), file name `tredeva-<temple-slug>-<what>-<from>_<to>.csv`. The same privacy rules as
 * the lists apply (no contact details, no payment ids, no convenience fee). Each export writes an audit row.
 */
@Injectable()
export class TemplePortalExportService {
  private readonly clock: Clock;

  constructor(
    @Inject(TEMPLE_PORTAL_REPOSITORY) private readonly repo: TemplePortalRepository,
    @Inject(TEMPLES_REPOSITORY) private readonly temples: TemplesRepository,
    private readonly read: TemplePortalReadService,
    @Optional() @Inject(BOOKING_CLOCK) clock?: Clock,
  ) {
    this.clock = clock ?? systemClock;
  }

  private async slugOf(scope: TempleScope): Promise<string> {
    const t = await this.temples.findTemple(scope.templeId);
    if (!t) throw templeNotFound();
    return t.slug;
  }

  private audit(
    scope: TempleScope,
    m: AuditMeta,
    what: string,
    from: string,
    to: string,
    rows: number,
  ) {
    return this.repo.writeAudit(scope.userId, {
      action: 'temple_portal.export',
      targetType: 'temple',
      targetId: scope.templeId,
      requestId: m.requestId,
      ip: m.ip,
      before: null,
      after: { templeId: scope.templeId, what, from, to, rows },
    });
  }

  /** Header, then one chunk per page; the BOM is part of the first chunk. */
  private stream(header: readonly string[], rows: () => AsyncGenerator<string>): Readable {
    async function* chunks(): AsyncGenerator<string> {
      yield csvStart(header);
      yield* rows();
    }
    return Readable.from(chunks(), { objectMode: false, encoding: 'utf8' });
  }

  async chadawa(scope: TempleScope, q: ChadawaExportQuery, m: AuditMeta): Promise<ExportFile> {
    const range = resolveRange(q, this.clock(), MAX_RANGE_DAYS);
    const { filter } = this.read.chadawaFilter({ ...q, from: range.from, to: range.to });
    const total = await this.repo.countChadawa(scope.templeId, filter);
    if (total > EXPORT_MAX_ROWS) throw exportTooLarge(EXPORT_MAX_ROWS);
    const slug = await this.slugOf(scope);
    await this.audit(scope, m, 'chadawa', range.from, range.to, total);
    const repo = this.repo;
    return {
      filename: exportFilename(slug, 'chadawa', range.from, range.to),
      stream: this.stream(CHADAWA_HEADER, async function* () {
        let after: Keyset | undefined;
        for (let sent = 0; sent < EXPORT_MAX_ROWS;) {
          const page = await repo.listChadawa(scope.templeId, filter, after, EXPORT_PAGE_SIZE);
          if (page.length === 0) return;
          yield page
            .map((r) =>
              csvRow([
                r.reference,
                istIso(r.createdAt),
                istIso(r.capturedAt),
                r.offeringName,
                r.offeringPaise,
                r.devoteeName,
                r.sankalpNames,
                r.status,
                r.transferStatus,
                r.status === 'refunded' ? r.offeringPaise : 0,
                r.receiptNumber,
              ]),
            )
            .join('');
          sent += page.length;
          const last = page[page.length - 1]!;
          if (page.length < EXPORT_PAGE_SIZE) return;
          after = { at: last.capturedAt.toISOString(), id: last.id };
        }
      }),
    };
  }

  async bookings(scope: TempleScope, q: BookingsExportQuery, m: AuditMeta): Promise<ExportFile> {
    const range = resolveRange(q, this.clock(), MAX_RANGE_DAYS);
    const { filter } = this.read.bookingFilter({ ...q, from: range.from, to: range.to });
    const total = await this.repo.countBookings(scope.templeId, filter);
    if (total > EXPORT_MAX_ROWS) throw exportTooLarge(EXPORT_MAX_ROWS);
    const slug = await this.slugOf(scope);
    await this.audit(scope, m, 'bookings', range.from, range.to, total);
    const repo = this.repo;
    return {
      filename: exportFilename(slug, 'bookings', range.from, range.to),
      stream: this.stream(BOOKING_HEADER, async function* () {
        let after: Keyset | undefined;
        for (let sent = 0; sent < EXPORT_MAX_ROWS;) {
          const page = await repo.listBookings(scope.templeId, filter, after, EXPORT_PAGE_SIZE);
          if (page.length === 0) return;
          yield page
            .map((r) =>
              csvRow([
                r.reference,
                istIso(r.createdAt),
                r.pujaName,
                istIso(r.slotStartsAt),
                r.viewingMode,
                r.devoteeName,
                r.sankalpNames,
                r.pricePaise,
                r.commissionPaise,
                r.netPaise,
                r.status,
                r.transferStatus,
              ]),
            )
            .join('');
          sent += page.length;
          const last = page[page.length - 1]!;
          if (page.length < EXPORT_PAGE_SIZE) return;
          after = { at: last.capturedAt.toISOString(), id: last.id };
        }
      }),
    };
  }

  async settlements(scope: TempleScope, q: RangeQuery, m: AuditMeta): Promise<ExportFile> {
    const range = resolveRange(q, this.clock(), MAX_SETTLEMENT_DAYS);
    const lines = await this.read.settlementRows(scope.templeId, range);
    const slug = await this.slugOf(scope);
    await this.audit(scope, m, 'settlements', range.from, range.to, lines.length);
    return {
      filename: exportFilename(slug, 'settlements', range.from, range.to),
      stream: this.stream(SETTLEMENT_HEADER, async function* () {
        await Promise.resolve();
        yield lines
          .map((l) =>
            csvRow([
              l.kind,
              l.reference,
              istIso(new Date(l.at)),
              l.status,
              l.grossPaise,
              l.commissionPaise,
              l.netPaise,
              l.transferStatus,
              l.reversedPaise,
            ]),
          )
          .join('');
      }),
    };
  }

  async roster(scope: TempleScope, slotId: string, m: AuditMeta): Promise<ExportFile> {
    const slot = await this.repo.findSlot(scope.templeId, slotId);
    if (!slot) throw templeSlotNotFound();
    const total = await this.repo.countRoster(scope.templeId, slotId);
    if (total > EXPORT_MAX_ROWS) throw exportTooLarge(EXPORT_MAX_ROWS);
    const slug = await this.slugOf(scope);
    const day = istDay(slot.startsAt);
    await this.audit(scope, m, 'roster', day, day, total);
    const repo = this.repo;
    return {
      filename: exportFilename(slug, 'roster', day, day),
      stream: this.stream(ROSTER_HEADER, async function* () {
        const rows = await repo.listRoster(scope.templeId, slotId, EXPORT_MAX_ROWS);
        yield rows
          .map((a) => csvRow([a.reference, a.devoteeName, a.sankalpNames, a.viewingMode, a.status]))
          .join('');
      }),
    };
  }
}
