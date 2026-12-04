import { Inject, Injectable, Optional } from '@nestjs/common';
import type { z } from 'zod';
import { PII_CRYPTO, PII_FIELDS, type PiiCrypto } from '../../common/crypto/pii-crypto.js';
import type { BookingStatus } from '../../db/schema/bookings.js';
import {
  CATALOG_REPOSITORY,
  type CatalogRepository,
} from '../catalog/repositories/catalog.repository.js';
import { IMAGE_STORAGE, type ImageStorage } from '../catalog/storage/image-storage.js';
import {
  FAMILY_MEMBERS_REPOSITORY,
  type FamilyMembersRepository,
} from '../users/repositories/family-members.repository.js';
import type {
  adminBookingDetailSchema,
  adminBookingSummarySchema,
  bookingDetailSchema,
  bookingSummarySchema,
} from './dto/schemas.js';
import {
  BOOKINGS_REPOSITORY,
  type BookingsRepository,
} from './repositories/bookings.repository.js';
import type { BookingRecord, PaymentRecord } from './repositories/records.js';
import { isCancellable } from './state-machine.js';
import {
  BOOKING_DETAIL_EXTRAS,
  BOOKING_SAMAGRI_VIEW,
  NO_DETAIL_EXTRAS,
  type BookingDetailExtras,
  type BookingSamagriView,
} from './booking-detail-extras.js';
import { OTP_VISIBLE_STATUSES } from '../dispatch/constants.js';
import {
  DISPATCH_REPOSITORY,
  type DispatchRepository,
} from '../dispatch/repositories/dispatch.repository.js';

export type BookingSummary = z.infer<typeof bookingSummarySchema>;
export type BookingDetail = z.infer<typeof bookingDetailSchema>;
export type AdminBookingSummary = z.infer<typeof adminBookingSummarySchema>;
export type AdminBookingDetail = z.infer<typeof adminBookingDetailSchema>;

/** The customer sees the pandit's first name only, and only once one is assigned (docs/PHASE5_CONTRACT.md). */
const PANDIT_VISIBLE: readonly BookingStatus[] = [
  'pandit_assigned',
  'pandit_en_route',
  'pandit_arrived',
  'in_progress',
  'completed',
  'reviewed',
];

const HIDDEN = '[hidden]';

interface AddressSnapshot {
  label: string;
  line1: string;
  line2: string | null;
  landmark: string | null;
  city: string;
  state: string;
  pincode: string;
}

/** Turns stored bookings into the API shapes of the contract's Types section. */
@Injectable()
export class BookingViewService {
  constructor(
    @Inject(BOOKINGS_REPOSITORY) private readonly repo: BookingsRepository,
    @Inject(CATALOG_REPOSITORY) private readonly catalog: CatalogRepository,
    @Inject(IMAGE_STORAGE) private readonly storage: ImageStorage,
    @Inject(FAMILY_MEMBERS_REPOSITORY) private readonly family: FamilyMembersRepository,
    @Inject(PII_CRYPTO) private readonly crypto: PiiCrypto,
    /** Phase 6a: the door OTP lives in the dispatch tables (optional so older wiring and unit kits still build). */
    @Optional() @Inject(DISPATCH_REPOSITORY) private readonly dispatch: DispatchRepository | null = null,
    /** Phase 6b: chat window, call window and live tracking (optional so unit kits still build). */
    @Optional() @Inject(BOOKING_DETAIL_EXTRAS) private readonly realtime: BookingDetailExtras | null = null,
    /** Phase 9e: the samagri kit of the puja type (optional so unit kits still build). */
    @Optional() @Inject(BOOKING_SAMAGRI_VIEW) private readonly samagri: BookingSamagriView | null = null,
  ) {}

  private async pujaCards(ids: string[]) {
    const unique = [...new Set(ids)];
    const found = await Promise.all(unique.map((id) => this.catalog.findPujaById(id)));
    return new Map(
      found.flatMap((p) =>
        p
          ? [
              [
                p.id,
                {
                  slug: p.slug,
                  nameEn: p.nameEn,
                  nameHi: p.nameHi,
                  imageUrl: p.imageKey ? this.storage.publicUrl(p.imageKey) : null,
                },
              ] as const,
            ]
          : [],
      ),
    );
  }

  private summaryOf(b: BookingRecord, puja: BookingSummary['pujaType']): BookingSummary {
    return {
      id: b.id,
      code: b.code,
      status: b.status,
      pujaType: puja,
      mode: b.mode,
      scheduledFor: b.scheduledFor.toISOString(),
      durationMinutes: b.durationMinutes,
      city: b.city ?? '',
      totalPaise: b.totalPaise,
      createdAt: b.createdAt.toISOString(),
    };
  }

  async summaries(records: BookingRecord[]): Promise<BookingSummary[]> {
    const cards = await this.pujaCards(records.map((r) => r.pujaTypeId));
    return records.map((r) =>
      this.summaryOf(
        r,
        cards.get(r.pujaTypeId) ?? { slug: '', nameEn: 'Puja', nameHi: 'पूजा', imageUrl: null },
      ),
    );
  }

  async adminSummaries(records: BookingRecord[]): Promise<AdminBookingSummary[]> {
    const base = await this.summaries(records);
    return base.map((s, i) => ({
      ...s,
      customerId: records[i]!.customerId,
      panditId: records[i]!.panditId,
      cancelledBy: records[i]!.cancelledBy,
      cancelReason: records[i]!.cancelReason,
    }));
  }

  private paymentView(payments: PaymentRecord[]): BookingDetail['payment'] {
    const best =
      payments.find((p) => ['captured', 'partially_refunded', 'refunded'].includes(p.status)) ??
      [...payments].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())[0];
    return best
      ? {
          status: best.status,
          method: best.method,
          capturedAt: best.capturedAt?.toISOString() ?? null,
        }
      : null;
  }

  private address(b: BookingRecord): BookingDetail['address'] {
    if (!b.addressSnapshotEnc) return null;
    const a = JSON.parse(
      this.crypto.decrypt(PII_FIELDS.bookingAddressSnapshot, b.addressSnapshotEnc),
    ) as AddressSnapshot;
    return {
      label: a.label,
      line1: a.line1,
      line2: a.line2,
      city: a.city,
      state: a.state,
      pincode: a.pincode,
    };
  }

  /** The customer's door OTP, only in the three pre-start states (decision 6). */
  private async doorOtp(b: BookingRecord): Promise<string | null> {
    if (!this.dispatch || !OTP_VISIBLE_STATUSES.includes(b.status)) return null;
    const row = await this.dispatch.findOtp(b.id);
    return row ? this.crypto.decrypt(PII_FIELDS.bookingDoorOtp, row.otpEnc) : null;
  }

  /** Chat / call window and live tracking; a failure here must never break the booking page. */
  private async realtimeExtras(b: BookingRecord) {
    if (!this.realtime) return NO_DETAIL_EXTRAS;
    try {
      return await this.realtime.extras(b);
    } catch {
      return NO_DETAIL_EXTRAS;
    }
  }

  /** The kit card; a failure here must never break the booking page. Omitted entirely when the puja type has no kit. */
  private async samagriKit(b: BookingRecord) {
    if (!this.samagri) return {};
    try {
      const samagriKit = await this.samagri.kitFor(b);
      return samagriKit ? { samagriKit } : {};
    } catch {
      return {};
    }
  }

  async detail(b: BookingRecord, opts: { includeOtp?: boolean } = {}): Promise<BookingDetail> {
    const [cards, events, payments, refunds, invoice, creditNotes, members, panditName] =
      await Promise.all([
        this.pujaCards([b.pujaTypeId]),
        this.repo.listEvents(b.id),
        this.repo.listPayments(b.id),
        this.repo.listRefunds(b.id),
        this.repo.findInvoice(b.id),
        this.repo.listCreditNotes(b.id),
        b.familyMemberId ? this.family.list(b.customerId) : Promise.resolve([]),
        b.panditId && PANDIT_VISIBLE.includes(b.status)
          ? this.repo.findPanditFirstName(b.panditId)
          : Promise.resolve(null),
      ]);
    const card = cards.get(b.pujaTypeId) ?? {
      slug: '',
      nameEn: 'Puja',
      nameHi: 'पूजा',
      imageUrl: null,
    };
    const member = members.find((m) => m.id === b.familyMemberId);
    return {
      ...this.summaryOf(b, card),
      address: this.address(b),
      familyMember: member ? { id: member.id, name: member.name, relation: member.relation } : null,
      sankalpName: b.sankalpName,
      gotra: b.gotra,
      language: b.language,
      tier: b.tier,
      notes: b.notes,
      quote: b.quote,
      payment: this.paymentView(payments),
      refunds: refunds.map((r) => ({
        id: r.id,
        amountPaise: r.amountPaise,
        status: r.status,
        createdAt: r.createdAt.toISOString(),
      })),
      pandit: panditName ? { firstName: panditName } : null,
      events: events.map((e) => ({
        event: e.event,
        fromStatus: e.fromStatus,
        toStatus: e.toStatus,
        at: e.createdAt.toISOString(),
        // Free text typed by staff (cancel / refund-rejected reasons) is for staff only; the customer sees their own
        // words and the system's fixed codes.
        reason: e.actorRole === 'admin' ? null : e.reason,
      })),
      canCancel: isCancellable(b.status),
      invoiceAvailable: invoice !== null,
      invoiceUrl: invoice ? `/bookings/${b.id}/invoice` : null,
      doorOtp: opts.includeOtp === false ? null : await this.doorOtp(b),
      ...(await this.realtimeExtras(b)),
      ...(await this.samagriKit(b)),
      creditNotes: creditNotes.map((c) => ({
        id: c.id,
        number: c.number,
        amountPaise: c.amountPaise,
        issuedAt: c.issuedAt.toISOString(),
        available: true,
      })),
    };
  }

  async adminDetail(b: BookingRecord): Promise<AdminBookingDetail> {
    const [detail, events, payments] = await Promise.all([
      this.detail(b, { includeOtp: false }),
      this.repo.listEvents(b.id),
      this.repo.listPayments(b.id),
    ]);
    return {
      ...detail,
      // Admins route and support bookings; the street lines stay with the customer (and, from Phase 6, the assigned pandit).
      address: detail.address && {
        ...detail.address,
        line1: HIDDEN,
        line2: detail.address.line2 && HIDDEN,
      },
      customerId: b.customerId,
      panditId: b.panditId,
      cancelledBy: b.cancelledBy,
      cancelReason: b.cancelReason,
      payments: payments.map((p) => ({
        id: p.id,
        provider: p.provider,
        status: p.status,
        amountPaise: p.amountPaise,
        providerOrderId: p.providerOrderId,
        providerPaymentId: p.providerPaymentId,
        capturedAt: p.capturedAt?.toISOString() ?? null,
      })),
      adminEvents: events.map((e) => ({
        event: e.event,
        fromStatus: e.fromStatus,
        toStatus: e.toStatus,
        at: e.createdAt.toISOString(),
        reason: e.reason,
        actorRole: e.actorRole,
        actorUserId: e.actorUserId,
        meta: e.meta,
      })),
    };
  }
}
