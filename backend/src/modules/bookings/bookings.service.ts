import { randomInt } from 'node:crypto';
import { Inject, Injectable, Optional } from '@nestjs/common';
import { PII_CRYPTO, PII_FIELDS, type PiiCrypto } from '../../common/crypto/pii-crypto.js';
import { buildPage, parsePageQuery } from '../../common/pagination/cursor.js';
import type { Page } from '../../common/pagination/cursor.js';
import type { AuthUser } from '../auth/auth.types.js';
import {
  ADDRESSES_REPOSITORY,
  type AddressesRepository,
} from '../users/repositories/addresses.repository.js';
import {
  FAMILY_MEMBERS_REPOSITORY,
  type FamilyMembersRepository,
} from '../users/repositories/family-members.repository.js';
import type { AddressRecord } from '../users/repositories/records.js';
import { BookingCancellationService } from './booking-cancellation.service.js';
import { BookingQuoteService } from './booking-quote.service.js';
import {
  BookingViewService,
  type BookingDetail,
  type BookingSummary,
} from './booking-view.service.js';
import { BOOKING_CLOCK, systemClock, type Clock } from './clock.js';
import {
  BOOKING_CODE_ALPHABET,
  BOOKING_CODE_ATTEMPTS,
  BOOKING_CODE_LENGTH,
  BOOKINGS_DEFAULT_LIMIT,
  BOOKINGS_MAX_LIMIT,
} from './constants.js';
import type {
  BookingListQueryInput,
  CancelBody,
  CreateBookingBody,
  QuoteBody,
  SlotsQuery,
} from './dto/schemas.js';
import {
  addressNotFound,
  addressNotServiceable,
  bookingNotFound,
  familyMemberNotFound,
  slotUnavailable,
} from './errors.js';
import { istParts } from './ist.js';
import type { Quote } from './pricing/price-quote.js';
import type { RefundPreview } from './refund-rules.js';
import {
  BOOKINGS_REPOSITORY,
  type BookingsRepository,
} from './repositories/bookings.repository.js';
import { isCancellable } from './state-machine.js';
import {
  SlotAvailabilityService,
  type SlotSubject,
  type SlotVerdict,
} from './slots/slot-availability.service.js';

export interface RequestContext {
  idempotencyKey?: string;
  requestId?: string | null;
}

interface ResolvedAddress {
  record: AddressRecord | null;
  point: { latitude: number; longitude: number } | null;
}

export const generateBookingCode = (): string =>
  `TP-${Array.from(
    { length: BOOKING_CODE_LENGTH },
    () => BOOKING_CODE_ALPHABET[randomInt(BOOKING_CODE_ALPHABET.length)],
  ).join('')}`;

/** The customer side of bookings: slots, quote, create, list, detail, cancel. */
@Injectable()
export class BookingsService {
  private readonly clock: Clock;

  constructor(
    @Inject(BOOKINGS_REPOSITORY) private readonly repo: BookingsRepository,
    private readonly quotes: BookingQuoteService,
    private readonly slotService: SlotAvailabilityService,
    private readonly view: BookingViewService,
    private readonly cancellation: BookingCancellationService,
    @Inject(ADDRESSES_REPOSITORY) private readonly addresses: AddressesRepository,
    @Inject(FAMILY_MEMBERS_REPOSITORY) private readonly family: FamilyMembersRepository,
    @Inject(PII_CRYPTO) private readonly crypto: PiiCrypto,
    @Optional() @Inject(BOOKING_CLOCK) clock?: Clock,
  ) {
    this.clock = clock ?? systemClock;
  }

  /** Offline needs an owned address WITH coordinates; online may skip it. */
  private async resolveAddress(
    userId: string,
    addressId: string | undefined,
    mode: 'offline' | 'online',
  ): Promise<ResolvedAddress> {
    if (!addressId) return { record: null, point: null };
    const record = await this.addresses.findOwned(userId, addressId);
    if (!record) throw addressNotFound();
    const hasPoint = record.latitude !== null && record.longitude !== null;
    if (mode === 'offline' && !hasPoint) throw addressNotServiceable('no_coordinates');
    return {
      record,
      point: hasPoint ? { latitude: record.latitude!, longitude: record.longitude! } : null,
    };
  }

  private cityKey(a: AddressRecord | null) {
    return a
      ? { city: a.city, state: a.state, pincode: a.pincode }
      : { city: '', state: '', pincode: '' };
  }

  async slots(user: AuthUser, q: SlotsQuery) {
    const { puja, durationMinutes } = await this.quotes.loadBookable(q.pujaTypeId, q.mode);
    const address = await this.resolveAddress(user.id, q.addressId, q.mode);
    const subject: SlotSubject = {
      pujaTypeId: puja.id,
      pujaSlug: puja.slug,
      mode: q.mode,
      durationMinutes,
      point: address.point,
      city: address.record?.city ?? null,
    };
    return this.slotService.listSlots(subject, q.date);
  }

  async quote(user: AuthUser, body: QuoteBody): Promise<Quote> {
    const address = await this.resolveAddress(user.id, body.addressId, body.mode);
    const built = await this.quotes.build({
      pujaTypeId: body.pujaTypeId,
      mode: body.mode,
      scheduledFor: body.scheduledFor,
      tier: body.tier,
      cityKey: this.cityKey(address.record),
    });
    return built.quote;
  }

  async create(
    user: AuthUser,
    body: CreateBookingBody,
    ctx: RequestContext,
  ): Promise<BookingDetail> {
    await this.quotes.assertConfigConfirmed();
    const address = await this.resolveAddress(user.id, body.addressId, body.mode);
    const member = body.familyMemberId
      ? (await this.family.list(user.id)).find((m) => m.id === body.familyMemberId)
      : undefined;
    if (body.familyMemberId && !member) throw familyMemberNotFound();

    const built = await this.quotes.build({
      pujaTypeId: body.pujaTypeId,
      mode: body.mode,
      scheduledFor: body.scheduledFor,
      tier: body.tier,
      cityKey: this.cityKey(address.record),
    });
    const subject: SlotSubject = {
      pujaTypeId: built.puja.id,
      pujaSlug: built.puja.slug,
      mode: body.mode,
      durationMinutes: built.durationMinutes,
      point: address.point,
      city: address.record?.city ?? null,
    };
    const a = address.record;
    const snapshot = a
      ? this.crypto.encrypt(
          PII_FIELDS.bookingAddressSnapshot,
          JSON.stringify({
            label: a.label,
            line1: this.crypto.decrypt(PII_FIELDS.addressLine1, a.line1Enc),
            line2: this.crypto.decryptNullable(PII_FIELDS.addressLine2, a.line2Enc),
            landmark: this.crypto.decryptNullable(PII_FIELDS.addressLandmark, a.landmarkEnc),
            city: a.city,
            state: a.state,
            pincode: a.pincode,
          }),
        )
      : null;

    const check: { verdict: SlotVerdict } = { verdict: 'unavailable' };
    for (let attempt = 0; attempt < BOOKING_CODE_ATTEMPTS; attempt++) {
      const created = await this.repo.createBooking(
        {
          booking: {
            code: generateBookingCode(),
            customerId: user.id,
            pujaTypeId: built.puja.id,
            mode: body.mode,
            scheduledFor: body.scheduledFor,
            durationMinutes: built.durationMinutes,
            bufferMinutes: built.snapshot.data.travelBufferMinutes,
            addressId: a?.id ?? null,
            addressSnapshotEnc: snapshot,
            city: a?.city ?? null,
            state: a?.state ?? null,
            pincode: a?.pincode ?? null,
            latitude: address.point?.latitude ?? null,
            longitude: address.point?.longitude ?? null,
            familyMemberId: member?.id ?? null,
            sankalpName: body.sankalpName ?? member?.name ?? null,
            gotra: body.gotra ?? member?.gotra ?? null,
            language: body.language,
            tier: body.mode === 'offline' ? body.tier : 'standard',
            notes: body.notes ?? null,
            quote: built.quote,
            totalPaise: built.quote.totalPaise,
            configVersion: built.quote.configVersion,
            quoteExpiresAt: new Date(built.quote.expiresAt),
          },
          actor: { userId: user.id, role: 'customer' },
          requestId: ctx.requestId ?? null,
          idempotencyKey: ctx.idempotencyKey ?? null,
          lockKey: istParts(body.scheduledFor).date,
        },
        async (reads) => {
          // Only through `reads` (the repository's own transaction): see SlotReads.
          check.verdict = await this.slotService.verdict(subject, body.scheduledFor, { reads });
          return check.verdict === 'available';
        },
      );
      if (created.ok) return this.view.detail(created.booking);
      if (created.reason === 'slot_unavailable') {
        throw check.verdict === 'not_serviceable'
          ? addressNotServiceable('no_pandit_in_area')
          : slotUnavailable();
      }
    }
    throw new Error('could not allocate a unique booking code');
  }

  async list(user: AuthUser, q: BookingListQueryInput): Promise<Page<BookingSummary>> {
    const page = parsePageQuery<{ ts: string; id: string }>(q, {
      defaultLimit: BOOKINGS_DEFAULT_LIMIT,
      maxLimit: BOOKINGS_MAX_LIMIT,
      validate: (v): v is { ts: string; id: string } =>
        typeof v.ts === 'string' && typeof v.id === 'string',
    });
    const rows = await this.repo.listForCustomer(user.id, {
      status: q.status,
      after: page.after,
      limit: page.fetchLimit,
    });
    const built = buildPage(rows, page.limit, (r) => ({ ts: r.cursorTs, id: r.record.id }));
    return {
      items: await this.view.summaries(built.items.map((r) => r.record)),
      nextCursor: built.nextCursor,
    };
  }

  /** Someone else's booking is indistinguishable from a missing one (404, never 403). */
  private async owned(user: AuthUser, id: string) {
    const b = await this.repo.findOwned(user.id, id);
    if (!b) throw bookingNotFound();
    return b;
  }

  async get(user: AuthUser, id: string): Promise<BookingDetail> {
    return this.view.detail(await this.owned(user, id));
  }

  async cancelPreview(
    user: AuthUser,
    id: string,
  ): Promise<{ canCancel: boolean; refundPreview: RefundPreview }> {
    const b = await this.owned(user, id);
    return {
      canCancel: isCancellable(b.status),
      refundPreview: await this.cancellation.preview(b),
    };
  }

  async cancel(
    user: AuthUser,
    id: string,
    body: CancelBody,
    ctx: RequestContext,
  ): Promise<{ booking: BookingDetail; refundPreview: RefundPreview }> {
    await this.owned(user, id);
    const result = await this.cancellation.cancel(id, 'customer', user.id, body.reason, {
      idempotencyKey: ctx.idempotencyKey ? `cancel:${ctx.idempotencyKey}` : undefined,
      requestId: ctx.requestId,
    });
    return { booking: await this.view.detail(result.booking), refundPreview: result.refundPreview };
  }
}
