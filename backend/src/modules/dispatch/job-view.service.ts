import { Inject, Injectable, Optional } from '@nestjs/common';
import type { z } from 'zod';
import { PII_CRYPTO, PII_FIELDS, type PiiCrypto } from '../../common/crypto/pii-crypto.js';
import {
  CATALOG_REPOSITORY,
  type CatalogRepository,
} from '../catalog/repositories/catalog.repository.js';
import { BOOKING_CLOCK, systemClock, type Clock } from '../bookings/clock.js';
import type { BookingRecord } from '../bookings/repositories/records.js';
import { callAllowed } from '../calls/call-window.js';
import { chatWindow } from '../chat/chat-window.js';
import { USERS_REPOSITORY, type UsersRepository } from '../users/repositories/users.repository.js';
import { ADDRESS_VISIBLE_STATUSES } from './constants.js';
import { DoorOtpService } from './door-otp.service.js';
import type { jobDetailSchema, jobSummarySchema, offerSchema } from './dto/schemas.js';
import {
  DISPATCH_REPOSITORY,
  type DispatchOfferRecord,
  type DispatchRepository,
} from './repositories/dispatch.repository.js';

export type OfferView = z.infer<typeof offerSchema>;
export type JobSummary = z.infer<typeof jobSummarySchema>;
export type JobDetail = z.infer<typeof jobDetailSchema>;

interface AddressSnapshot {
  line1: string;
  line2: string | null;
  landmark: string | null;
  city: string;
  state: string;
  pincode: string;
}

const NO_PUJA = { slug: '', nameEn: 'Puja', nameHi: 'पूजा' };

/**
 * Pandit-facing shapes (docs/PHASE6_CONTRACT.md, "Types"). Decision 7: the customer's first name, the address (only
 * while the job is live) and the language and notes are shown after assignment; the phone number is never shown; an
 * offer carries only city and pincode, never the street.
 */
@Injectable()
export class JobViewService {
  private readonly clock: Clock;

  constructor(
    @Inject(DISPATCH_REPOSITORY) private readonly repo: DispatchRepository,
    @Inject(CATALOG_REPOSITORY) private readonly catalog: CatalogRepository,
    @Inject(USERS_REPOSITORY) private readonly users: UsersRepository,
    @Inject(PII_CRYPTO) private readonly crypto: PiiCrypto,
    private readonly otp: DoorOtpService,
    @Optional() @Inject(BOOKING_CLOCK) clock?: Clock,
  ) {
    this.clock = clock ?? systemClock;
  }

  async puja(booking: BookingRecord) {
    const p = await this.catalog.findPujaById(booking.pujaTypeId);
    return p ? { slug: p.slug, nameEn: p.nameEn, nameHi: p.nameHi } : NO_PUJA;
  }

  async offer(offer: DispatchOfferRecord, booking: BookingRecord): Promise<OfferView> {
    const [puja, run] = await Promise.all([this.puja(booking), this.repo.findRun(offer.runId)]);
    const entry = run?.candidateSnapshot.find((c) => c.panditId === offer.panditId);
    return {
      id: offer.id,
      bookingId: offer.bookingId,
      status: offer.status,
      expiresAt: offer.expiresAt.toISOString(),
      puja,
      mode: booking.mode,
      scheduledFor: booking.scheduledFor.toISOString(),
      durationMinutes: booking.durationMinutes,
      area: { city: booking.city ?? '', pincode: booking.pincode },
      distanceKm: entry?.distanceKm ?? null,
    };
  }

  private async firstName(customerId: string): Promise<string> {
    const user = await this.users.findById(customerId);
    return user?.displayName?.trim().split(/\s+/)[0] || 'Customer';
  }

  async summary(b: BookingRecord): Promise<JobSummary> {
    const [puja, customerFirstName] = await Promise.all([this.puja(b), this.firstName(b.customerId)]);
    return {
      bookingId: b.id,
      code: b.code,
      status: b.status,
      puja,
      mode: b.mode,
      scheduledFor: b.scheduledFor.toISOString(),
      durationMinutes: b.durationMinutes,
      city: b.city ?? '',
      customerFirstName,
    };
  }

  private address(b: BookingRecord): JobDetail['address'] {
    if (!b.addressSnapshotEnc || !ADDRESS_VISIBLE_STATUSES.includes(b.status)) return null;
    const a = JSON.parse(
      this.crypto.decrypt(PII_FIELDS.bookingAddressSnapshot, b.addressSnapshotEnc),
    ) as AddressSnapshot;
    return {
      line1: a.line1,
      line2: a.line2,
      landmark: a.landmark ?? null,
      city: a.city,
      state: a.state,
      pincode: a.pincode,
      latitude: b.latitude,
      longitude: b.longitude,
    };
  }

  async detail(b: BookingRecord): Promise<JobDetail> {
    const now = this.clock();
    const [base, otp] = await Promise.all([
      this.summary(b),
      b.status === 'pandit_arrived' ? this.otp.state(b.id) : Promise.resolve(null),
    ]);
    return {
      ...base,
      address: this.address(b),
      sankalpName: b.sankalpName,
      gotra: b.gotra,
      language: b.language,
      notes: b.notes,
      canDepart: b.status === 'pandit_assigned',
      canArrive: b.status === 'pandit_en_route',
      canStart: b.status === 'pandit_arrived',
      canComplete: b.status === 'in_progress',
      // Same window rules the customer's BookingDetail uses (chat/chat-window.ts, calls/call-window.ts).
      chatOpen: chatWindow(b, now).open,
      callAvailable: callAllowed(b, now),
      otp,
    };
  }
}
