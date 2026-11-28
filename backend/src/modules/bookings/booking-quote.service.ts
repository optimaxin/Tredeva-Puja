import { Inject, Injectable, Optional } from '@nestjs/common';
import type { BookingMode, BookingTier } from '../../db/schema/bookings.js';
import { ENV } from '../../config/config.module.js';
import type { Env } from '../../config/env.schema.js';
import {
  CATALOG_REPOSITORY,
  type CatalogRepository,
} from '../catalog/repositories/catalog.repository.js';
import type { PujaView } from '../catalog/repositories/records.js';
import { BOOKING_CLOCK, systemClock, type Clock } from './clock.js';
import { MAX_ADVANCE_DAYS, MIN_GATEWAY_AMOUNT_PAISE } from './constants.js';
import {
  configPlaceholder,
  leadTimeTooShort,
  pujaNotBookable,
  sellerNotConfigured,
  validationError,
} from './errors.js';
import { resolveSeller } from './seller/seller.js';
import { addMinutes, minutesBetween } from './ist.js';
import {
  priceQuote,
  type CityKey,
  type PricingConfigSnapshot,
  type Quote,
} from './pricing/price-quote.js';
import {
  BOOKINGS_REPOSITORY,
  type BookingsRepository,
} from './repositories/bookings.repository.js';
import type { BookingRecord } from './repositories/records.js';
import type { SlotSubject } from './slots/slot-availability.service.js';

export interface QuoteRequest {
  pujaTypeId: string;
  mode: BookingMode;
  scheduledFor: Date;
  tier: BookingTier;
  cityKey: CityKey;
}

export interface BuiltQuote {
  quote: Quote;
  snapshot: PricingConfigSnapshot;
  puja: PujaView;
  durationMinutes: number;
}

const NO_CITY: CityKey = { city: '', state: '', pincode: '' };

/** Loads what the pricing engine needs (published puja, mode price, config snapshot) and runs it. */
@Injectable()
export class BookingQuoteService {
  private readonly clock: Clock;

  constructor(
    @Inject(BOOKINGS_REPOSITORY) private readonly repo: BookingsRepository,
    @Inject(CATALOG_REPOSITORY) private readonly catalog: CatalogRepository,
    @Inject(ENV) private readonly env: Env,
    @Optional() @Inject(BOOKING_CLOCK) clock?: Clock,
  ) {
    this.clock = clock ?? systemClock;
  }

  /** 409 PUJA_NOT_BOOKABLE unless the puja is published and its mode has a price. */
  async loadBookable(pujaTypeId: string, mode: BookingMode) {
    const puja = await this.catalog.findPujaById(pujaTypeId);
    const row = puja?.modes.find((m) => m.mode === mode);
    if (!puja || puja.status !== 'published' || !row || row.basePricePaise === null) {
      throw pujaNotBookable();
    }
    return { puja, durationMinutes: row.durationMinutes, basePricePaise: row.basePricePaise };
  }

  /** The slot rules and the lead time, shared by quote and booking creation. */
  assertSchedulable(scheduledFor: Date, minLeadMinutes: number, now: Date): void {
    if (minutesBetween(now, scheduledFor) < minLeadMinutes) throw leadTimeTooShort(minLeadMinutes);
    if (scheduledFor > addMinutes(now, MAX_ADVANCE_DAYS * 24 * 60)) {
      throw validationError(`scheduledFor can be at most ${MAX_ADVANCE_DAYS} days ahead`);
    }
  }

  async build(req: QuoteRequest, now = this.clock()): Promise<BuiltQuote> {
    const [bookable, snapshot] = await Promise.all([
      this.loadBookable(req.pujaTypeId, req.mode),
      this.repo.getActivePricing(),
    ]);
    this.assertSchedulable(req.scheduledFor, snapshot.data.minLeadMinutes, now);
    const quote = priceQuote(
      {
        pujaTypeId: req.pujaTypeId,
        categoryId: bookable.puja.categoryId,
        mode: req.mode,
        basePricePaise: bookable.basePricePaise,
        scheduledFor: req.scheduledFor,
        now,
        cityKey: req.cityKey,
        tier: req.mode === 'offline' ? req.tier : 'standard',
        quantity: 1,
      },
      snapshot,
    );
    // The gateway cannot take an order below its minimum (and `payments.amount_paise > 0`): refuse it now, not at checkout.
    if (quote.totalPaise < MIN_GATEWAY_AMOUNT_PAISE) throw pujaNotBookable();
    return { quote, snapshot, puja: bookable.puja, durationMinutes: bookable.durationMinutes };
  }

  /** Re-prices an existing booking (the quote expired) with today's config. */
  rebuildFor(booking: BookingRecord, now = this.clock()): Promise<BuiltQuote> {
    return this.build(
      {
        pujaTypeId: booking.pujaTypeId,
        mode: booking.mode,
        scheduledFor: booking.scheduledFor,
        tier: booking.tier,
        cityKey: booking.city
          ? { city: booking.city, state: booking.state ?? '', pincode: booking.pincode ?? '' }
          : NO_CITY,
      },
      now,
    );
  }

  /** The slot rules' view of a stored booking (used when payment is applied). */
  async subjectFor(booking: BookingRecord): Promise<SlotSubject> {
    const puja = await this.catalog.findPujaById(booking.pujaTypeId);
    if (!puja) throw pujaNotBookable();
    return {
      pujaTypeId: booking.pujaTypeId,
      pujaSlug: puja.slug,
      mode: booking.mode,
      durationMinutes: booking.durationMinutes,
      point:
        booking.latitude !== null && booking.longitude !== null
          ? { latitude: booking.latitude, longitude: booking.longitude }
          : null,
      city: booking.city,
    };
  }

  /**
   * In APP_ENV=prod, paid bookings need pricing AND the refund policy confirmed by the business: 503 CONFIG_PLACEHOLDER
   * while either is a placeholder, and 503 SELLER_NOT_CONFIGURED while neither the admin-managed seller profile nor the env
   * fallback is complete (no invoice could be issued), unless BOOKING_PRICING_ALLOW_PLACEHOLDER=true. Other environments never refuse.
   */
  async assertConfigConfirmed(): Promise<void> {
    if (this.env.APP_ENV !== 'prod' || this.env.BOOKING_PRICING_ALLOW_PLACEHOLDER === true) return;
    const [pricing, policy] = await Promise.all([
      this.repo.getActivePricingRecord(),
      this.repo.getActiveRefundPolicy(),
    ]);
    if (pricing.isPlaceholder || policy.isPlaceholder) throw configPlaceholder();
    const { seller } = resolveSeller(await this.repo.getSellerProfile(), this.env);
    if (!seller) throw sellerNotConfigured();
  }
}
