import { Inject, Injectable, Optional } from '@nestjs/common';
import { buildPage, parsePageQuery, type Page } from '../../common/pagination/cursor.js';
import { BOOKING_CLOCK, systemClock, type Clock } from '../bookings/clock.js';
import { INVOICE_STORAGE, type InvoiceStorage } from '../bookings/invoices/invoice-storage.js';
import {
  CHADAWA_REPOSITORY,
  type ChadawaRepository,
} from '../chadawa/repositories/chadawa.repository.js';
import {
  SETTLEMENTS_REPOSITORY,
  type SettlementsRepository,
} from '../settlements/repositories/settlements.repository.js';
import {
  chadawaNotFound,
  offeringNotFound,
  receiptNotAvailable,
  templeNotFound,
} from '../temples/errors.js';
import {
  TEMPLES_REPOSITORY,
  type TemplesRepository,
} from '../temples/repositories/temples.repository.js';
import { settlementTooLarge, templeSlotNotFound } from '../temple-pujas/errors.js';
import {
  MAX_RANGE_DAYS,
  MAX_SETTLEMENT_DAYS,
  ROSTER_MAX_ITEMS,
  SETTLEMENT_MAX_ROWS,
  SLOTS_DEFAULT_DAYS,
  SLOTS_MAX_ITEMS,
} from './constants.js';
import type { BookingsListQuery, ChadawaListQuery, RangeQuery, SlotsQuery } from './dto/schemas.js';
import { addDays, istDay, resolveRange, type ResolvedRange } from './range.js';
import {
  TEMPLE_PORTAL_REPOSITORY,
  type BookingFilter,
  type ChadawaFilter,
  type Keyset,
  type TemplePortalRepository,
} from './repositories/temple-portal.repository.js';
import type { TempleScope } from './temple-scope.guard.js';
import {
  groupPending,
  toBookingItem,
  toChadawaDetail,
  toChadawaItem,
  toOfferingItem,
  toPujaItem,
  toSlotItem,
  type ChadawaItem,
} from './views.js';

const isKeyset = (v: Record<string, unknown>): v is Keyset & Record<string, unknown> =>
  typeof v['at'] === 'string' && typeof v['id'] === 'string' && !Number.isNaN(Date.parse(v['at']));

/**
 * The read side of the portal: identity, the transaction / booking / slot lists, rosters, offerings, pujas and the
 * settlement statement. Every query takes the temple id from the caller's scope (never from the request), so two temples can
 * never see each other's rows; a row of another temple answers 404 exactly like a missing one.
 */
@Injectable()
export class TemplePortalReadService {
  private readonly clock: Clock;

  constructor(
    @Inject(TEMPLE_PORTAL_REPOSITORY) private readonly repo: TemplePortalRepository,
    @Inject(TEMPLES_REPOSITORY) private readonly temples: TemplesRepository,
    @Inject(CHADAWA_REPOSITORY) private readonly chadawa: ChadawaRepository,
    @Inject(SETTLEMENTS_REPOSITORY) private readonly settlements: SettlementsRepository,
    @Inject(INVOICE_STORAGE) private readonly storage: InvoiceStorage,
    @Optional() @Inject(BOOKING_CLOCK) clock?: Clock,
  ) {
    this.clock = clock ?? systemClock;
  }

  /** `from` / `to` on a list: neither = all time; either one = the usual inclusive IST range (default 30 days, max 366). */
  private listRange(q: {
    from?: string | undefined;
    to?: string | undefined;
  }): ResolvedRange | undefined {
    if (q.from === undefined && q.to === undefined) return undefined;
    return resolveRange(q, this.clock(), MAX_RANGE_DAYS);
  }

  // ------------------------------------------------------------------------------------------ identity
  async me(scope: TempleScope) {
    const [temple, linked, bookable, member] = await Promise.all([
      this.temples.findTemple(scope.templeId),
      this.temples.getLinkedAccount(scope.templeId),
      this.temples.findBookableById(scope.templeId),
      this.repo.findScope(scope.userId),
    ]);
    if (!temple || !member) throw templeNotFound();
    return {
      user: { id: member.userId, displayName: member.displayName, portalRole: member.portalRole },
      temple: {
        id: temple.id,
        slug: temple.slug,
        name: temple.name,
        nameHi: temple.nameHi,
        city: temple.city,
        state: temple.state,
        status: temple.status,
        bookable: bookable !== null,
        // The temple's OWN settlement term; no other money configuration is ever shown.
        commissionBps: temple.commissionBps,
      },
      linkedAccountStatus: linked?.status ?? 'not_started',
    };
  }

  // ------------------------------------------------------------------------------------------ chadawa
  chadawaFilter(q: {
    status?: ChadawaFilter['status'] | undefined;
    transferStatus?: ChadawaFilter['transferStatus'] | undefined;
    offeringId?: string | undefined;
    from?: string | undefined;
    to?: string | undefined;
    q?: string | undefined;
  }): { filter: ChadawaFilter; range: ResolvedRange | undefined } {
    const range = this.listRange(q);
    return {
      range,
      filter: {
        ...(q.status ? { status: q.status } : {}),
        ...(q.transferStatus ? { transferStatus: q.transferStatus } : {}),
        ...(q.offeringId ? { offeringId: q.offeringId } : {}),
        ...(range ? { range: { start: range.start, end: range.end } } : {}),
        ...(q.q ? { q: q.q } : {}),
      },
    };
  }

  async listChadawa(scope: TempleScope, q: ChadawaListQuery): Promise<Page<ChadawaItem>> {
    const page = parsePageQuery<Keyset & Record<string, unknown>>(q, {
      validate: isKeyset,
      maxLimit: 50,
    });
    const { filter } = this.chadawaFilter(q);
    const rows = await this.repo.listChadawa(scope.templeId, filter, page.after, page.fetchLimit);
    const built = buildPage(rows, page.limit, (r) => ({
      at: r.capturedAt.toISOString(),
      id: r.id,
    }));
    return { items: built.items.map(toChadawaItem), nextCursor: built.nextCursor };
  }

  async getChadawa(scope: TempleScope, id: string) {
    const row = await this.repo.findChadawa(scope.templeId, id);
    if (!row) throw chadawaNotFound();
    return toChadawaDetail(row);
  }

  /** The receipt PDF of a paid / refunded offering of THIS temple (anything else, or no receipt yet, is a 404). */
  async receipt(scope: TempleScope, id: string): Promise<{ pdf: Buffer; filename: string }> {
    const found = await this.repo.findChadawaReceiptKey(scope.templeId, id);
    if (!found) {
      if (!(await this.repo.findChadawa(scope.templeId, id))) throw chadawaNotFound();
      throw receiptNotAvailable();
    }
    const pdf = await this.storage.get(found.storageKey);
    if (!pdf) throw receiptNotAvailable();
    return { pdf, filename: `${found.number.replaceAll('/', '-')}.pdf` };
  }

  // ------------------------------------------------------------------------------------------ bookings
  bookingFilter(q: {
    status?: BookingFilter['status'] | undefined;
    pujaId?: string | undefined;
    slotId?: string | undefined;
    from?: string | undefined;
    to?: string | undefined;
    q?: string | undefined;
  }): { filter: BookingFilter; range: ResolvedRange | undefined } {
    const range = this.listRange(q);
    return {
      range,
      filter: {
        ...(q.status ? { status: q.status } : {}),
        ...(q.pujaId ? { pujaId: q.pujaId } : {}),
        ...(q.slotId ? { slotId: q.slotId } : {}),
        ...(range ? { range: { start: range.start, end: range.end } } : {}),
        ...(q.q ? { q: q.q } : {}),
      },
    };
  }

  async listBookings(scope: TempleScope, q: BookingsListQuery) {
    const page = parsePageQuery<Keyset & Record<string, unknown>>(q, {
      validate: isKeyset,
      maxLimit: 50,
    });
    const { filter } = this.bookingFilter(q);
    const rows = await this.repo.listBookings(scope.templeId, filter, page.after, page.fetchLimit);
    const built = buildPage(rows, page.limit, (r) => ({
      at: r.capturedAt.toISOString(),
      id: r.id,
    }));
    return { items: built.items.map(toBookingItem), nextCursor: built.nextCursor };
  }

  // ------------------------------------------------------------------------------------------ catalogue
  async listPujas(scope: TempleScope) {
    const [pujas, refs] = await Promise.all([
      this.repo.listPujasWithCounts(scope.templeId, this.clock()),
      this.repo.listPendingRefs(scope.templeId),
    ]);
    const pending = groupPending(refs);
    return { items: pujas.map((p) => toPujaItem(p, pending.get(p.id))) };
  }

  async listOfferings(scope: TempleScope) {
    const [offerings, refs] = await Promise.all([
      this.chadawa.listOfferings(scope.templeId),
      this.repo.listPendingRefs(scope.templeId),
    ]);
    const pending = groupPending(refs);
    return { items: offerings.map((o) => toOfferingItem(o, pending.get(o.id))) };
  }

  /** An offering of this temple (404 for another temple's). */
  async ownOffering(scope: TempleScope, id: string) {
    const o = await this.chadawa.findOffering(id);
    if (!o || o.templeId !== scope.templeId) throw offeringNotFound();
    return o;
  }

  // ------------------------------------------------------------------------------------------ slots
  async listSlots(scope: TempleScope, q: SlotsQuery) {
    const now = this.clock();
    // Default window: 60 days from today (IST); a lone `to` looks 60 days back; the usual 366-day ceiling applies.
    const from = q.from ?? (q.to ? addDays(q.to, -(SLOTS_DEFAULT_DAYS - 1)) : istDay(now));
    const range = resolveRange(
      { from, to: q.to ?? addDays(from, SLOTS_DEFAULT_DAYS - 1) },
      now,
      MAX_RANGE_DAYS,
    );
    const [slots, refs] = await Promise.all([
      this.repo.listSlots(scope.templeId, {
        range: { start: range.start, end: range.end },
        ...(q.pujaId ? { pujaId: q.pujaId } : {}),
        ...(q.status ? { status: q.status } : {}),
        limit: SLOTS_MAX_ITEMS + 1,
      }),
      this.repo.listPendingRefs(scope.templeId),
    ]);
    const pending = groupPending(refs);
    // One more row than the cap tells whether the window had more slots than are returned (narrow the dates then).
    const truncated = slots.length > SLOTS_MAX_ITEMS;
    return {
      items: slots.slice(0, SLOTS_MAX_ITEMS).map((s) => toSlotItem(s, pending.get(s.id))),
      truncated,
    };
  }

  /** Confirmed attendees of a slot of this temple: names for the puja, nothing else (decision 4). */
  async roster(scope: TempleScope, slotId: string) {
    const slot = await this.repo.findSlot(scope.templeId, slotId);
    if (!slot) throw templeSlotNotFound();
    const [attendees, total] = await Promise.all([
      this.repo.listRoster(scope.templeId, slotId, ROSTER_MAX_ITEMS),
      this.repo.countRoster(scope.templeId, slotId),
    ]);
    return {
      slot: toSlotItem(slot),
      totalConfirmed: total,
      attendees: attendees.map((a) => ({
        reference: a.reference,
        devoteeName: a.devoteeName,
        sankalpNames: a.sankalpNames,
        viewingMode: a.viewingMode,
        status: a.status,
      })),
    };
  }

  // ------------------------------------------------------------------------------------------ settlements
  /**
   * The temple's settlement statement: chadawa and temple puja, from the transaction tables only (the 7b settlement rows).
   * For the temple, a chadawa's gross IS the offering (the convenience fee is Trideva's and never appears), the commission is
   * the puja commission, net = what was transferred. Totals count `paid` offerings and `confirmed` bookings; `processed` /
   * `pending` / `failed` split the net by the state of its Route transfer; `reversedPaise` is what was taken back.
   * At most 92 days (like the admin report).
   */
  async settlementStatement(scope: TempleScope, q: RangeQuery) {
    const range = resolveRange(q, this.clock(), MAX_SETTLEMENT_DAYS);
    const rows = await this.settlementRows(scope.templeId, range);
    const totals = {
      grossPaise: 0,
      commissionPaise: 0,
      netPaise: 0,
      processedPaise: 0,
      pendingPaise: 0,
      failedPaise: 0,
      reversedPaise: 0,
    };
    for (const l of rows) {
      totals.reversedPaise += l.reversedPaise;
      if (l.status !== 'paid' && l.status !== 'confirmed') continue;
      totals.grossPaise += l.grossPaise;
      totals.commissionPaise += l.commissionPaise;
      totals.netPaise += l.netPaise;
      if (l.transferStatus === 'processed') totals.processedPaise += l.netPaise;
      else if (l.transferStatus === 'pending') totals.pendingPaise += l.netPaise;
      else if (l.transferStatus === 'failed') totals.failedPaise += l.netPaise;
    }
    return { range: { from: range.from, to: range.to }, totals, lines: rows };
  }

  async settlementRows(templeId: string, range: ResolvedRange) {
    const rows = await this.settlements.listRows(
      templeId,
      range.start,
      range.end,
      SETTLEMENT_MAX_ROWS + 1,
    );
    // Totals from a truncated list would be wrong: refuse instead (same rule as the admin report).
    if (rows.length > SETTLEMENT_MAX_ROWS) throw settlementTooLarge();
    return rows.map((r) => ({
      kind: r.kind,
      reference: r.reference,
      at: r.capturedAt.toISOString(),
      status: r.status,
      grossPaise: r.kind === 'chadawa' ? r.offeringPaise : r.grossPaise,
      commissionPaise: r.kind === 'chadawa' ? 0 : r.retainedPaise,
      netPaise: r.transferPaise,
      transferStatus: r.transferStatus,
      reversedPaise: r.reversedPaise,
    }));
  }
}
