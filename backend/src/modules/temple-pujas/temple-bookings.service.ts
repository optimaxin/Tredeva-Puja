import { randomInt, randomUUID } from 'node:crypto';
import { Inject, Injectable, Optional } from '@nestjs/common';
import { PII_CRYPTO, PII_FIELDS, type PiiCrypto } from '../../common/crypto/pii-crypto.js';
import { buildPage, parsePageQuery, type Page } from '../../common/pagination/cursor.js';
import { OUTBOX_TOPIC } from '../../workers/outbox-topics.js';
import type { AuthUser } from '../auth/auth.types.js';
import { BOOKING_CLOCK, systemClock, type Clock } from '../bookings/clock.js';
import { BOOKING_CODE_ALPHABET } from '../bookings/constants.js';
import { alreadyPaid, paymentNotFound } from '../bookings/errors.js';
import { templeNotBookable } from '../temples/errors.js';
import {
  TEMPLES_REPOSITORY,
  type TemplesRepository,
} from '../temples/repositories/temples.repository.js';
import { SplitPaymentService } from '../temples/split/split-payment.service.js';
import { USERS_REPOSITORY, type UsersRepository } from '../users/repositories/users.repository.js';
import {
  HOLD_EXPIRY_GRACE_SECONDS,
  MAX_ACTIVE_HOLDS_PER_USER,
  SEAT_HOLD_MINUTES,
  TEMPLE_BOOKING_PREFIX,
  TEMPLE_BOOKING_REFERENCE_ATTEMPTS,
} from './constants.js';
import type { BookSlotBody, ListQuery, VerifyBookingBody } from './dto/schemas.js';
import {
  holdExpired,
  slotClosed,
  slotFull,
  templeBookingNotFound,
  templeSlotNotFound,
  tooManyHolds,
  viewingModeNotOffered,
} from './errors.js';
import { splitPrice } from './commission.js';
import {
  TEMPLE_PUJAS_REPOSITORY,
  type BookingRecord,
  type TemplePujasRepository,
} from './repositories/temple-pujas.repository.js';
import { toBookingView, type BookingView } from './temple-puja-view.js';
import { TempleBookingPaymentStore, asSplit } from './temple-booking-payment.store.js';

export interface TempleBookingPayOrder {
  orderId: string;
  keyId: string;
  amountPaise: number;
  currency: 'INR';
  reference: string;
  prefill: { name: string | null; email: string | null; contact: string | null };
}

const isCursor = (v: Record<string, unknown>): v is { at: string; id: string } =>
  typeof v['at'] === 'string' && typeof v['id'] === 'string';

/** `TB-` + 6 characters without look-alikes (same alphabet as booking codes). */
export function newTempleBookingReference(): string {
  let code = '';
  for (let i = 0; i < 6; i++) {
    code += BOOKING_CODE_ALPHABET[randomInt(BOOKING_CODE_ALPHABET.length)];
  }
  return `${TEMPLE_BOOKING_PREFIX}${code}`;
}

/** Names as the devotee typed them (a list or one string) -> one string of at most 300 characters, or null. */
export function normaliseSankalp(input: string | string[] | undefined): string | null {
  if (input === undefined) return null;
  const joined = (Array.isArray(input) ? input : [input])
    .map((n) => n.trim().replace(/\s+/g, ' '))
    .filter((n) => n !== '')
    .join(', ')
    .slice(0, 300)
    .trim();
  return joined === '' ? null : joined;
}

/**
 * Temple puja booking for the devotee (docs/PHASE7_CONTRACT.md, decision 9):
 *
 * - `book`: takes a seat with ONE guarded UPDATE (never above capacity) and holds it for 15 minutes (`held`); a delayed
 *   job releases it. The price and the temple's commission are snapshotted here, so the customer pays what they saw;
 * - `pay`: the Razorpay order with ONE transfer of `price - commission` to the temple's linked account (re-checked against
 *   `bookable_temples`); idempotent per booking;
 * - `verify`: the browser callback (signature + the provider's own word); the webhook finalises through the same capture.
 */
@Injectable()
export class TempleBookingsService {
  private readonly clock: Clock;

  constructor(
    @Inject(TEMPLE_PUJAS_REPOSITORY) private readonly repo: TemplePujasRepository,
    @Inject(TEMPLES_REPOSITORY) private readonly temples: TemplesRepository,
    private readonly split: SplitPaymentService,
    private readonly store: TempleBookingPaymentStore,
    @Inject(USERS_REPOSITORY) private readonly users: UsersRepository,
    @Inject(PII_CRYPTO) private readonly crypto: PiiCrypto,
    @Optional() @Inject(BOOKING_CLOCK) clock?: Clock,
  ) {
    this.clock = clock ?? systemClock;
  }

  private view(b: BookingRecord): BookingView {
    return toBookingView(b, this.clock());
  }

  // ------------------------------------------------------------------ book
  /** POST /temple-pujas/slots/:id/book. Returns the held booking (a retry returns the same hold). */
  async book(user: AuthUser, slotId: string, body: BookSlotBody): Promise<BookingView> {
    const ctx = await this.repo.findSlotContext(slotId);
    if (!ctx || !ctx.puja.isActive) throw templeSlotNotFound();
    // Unknown, draft, suspended or not-yet-activated temples all answer the same: the `bookable_temples` rule.
    const temple = await this.temples.findBookableById(ctx.puja.templeId);
    if (!temple) throw templeNotBookable();
    if (!ctx.puja.viewingModes.includes(body.viewingMode)) {
      throw viewingModeNotOffered(ctx.puja.viewingModes);
    }
    const now = this.clock();
    const held = await this.repo.findHeldByUserSlot(user.id, slotId);
    if (held && held.holdExpiresAt && held.holdExpiresAt > now) return this.view(held);
    // A hold that ran out but is not released yet would block the unique "one live hold per slot" rule: release it now.
    if (held) await this.repo.expireHold(held.id, now);
    if ((await this.repo.countActiveHolds(user.id, now)) >= MAX_ACTIVE_HOLDS_PER_USER) {
      throw tooManyHolds();
    }
    const { commissionPaise, transferPaise } = splitPrice(
      ctx.puja.pricePaise,
      temple.commissionBps,
    );
    // A commission that would leave the temple nothing is a misconfiguration: refuse rather than take money.
    if (transferPaise <= 0) throw templeNotBookable();
    const devoteeName = (await this.users.findById(user.id))?.displayName ?? null;
    const expiresAt = new Date(now.getTime() + SEAT_HOLD_MINUTES * 60_000);

    for (let attempt = 0; attempt < TEMPLE_BOOKING_REFERENCE_ATTEMPTS; attempt++) {
      const id = randomUUID();
      const res = await this.repo.createHeldBooking(
        {
          id,
          reference: newTempleBookingReference(),
          userId: user.id,
          templeId: temple.id,
          templePujaId: ctx.puja.id,
          slotId,
          viewingMode: body.viewingMode,
          templeSlug: temple.slug,
          templeName: temple.name,
          templeNameHi: temple.nameHi,
          templeCity: temple.city,
          templeLegalName: temple.legalName,
          pujaName: ctx.puja.name,
          pujaNameHi: ctx.puja.nameHi,
          devoteeName,
          sankalpNames: normaliseSankalp(body.sankalpNames),
          pricePaise: ctx.puja.pricePaise,
          commissionBps: temple.commissionBps,
          commissionPaise,
          transferPaise,
        },
        { now, expiresAt },
        [
          {
            // The delayed job that gives the seat back (same pattern as `booking.expire-quote`).
            topic: OUTBOX_TOPIC.templeBookingExpireHold,
            payload: { bookingId: id },
            dedupeKey: `temple-booking-expire:${id}`,
            availableAt: new Date(expiresAt.getTime() + HOLD_EXPIRY_GRACE_SECONDS * 1000),
          },
        ],
      );
      if (res.ok) return this.view(res.booking);
      switch (res.reason) {
        case 'slot_not_found':
          throw templeSlotNotFound();
        case 'slot_closed':
          throw slotClosed();
        case 'slot_full':
          throw slotFull();
        case 'already_held': {
          // A concurrent identical request won the hold: return it.
          const winner = await this.repo.findHeldByUserSlot(user.id, slotId);
          if (winner) return this.view(winner);
          break;
        }
        case 'reference_taken':
          break;
      }
    }
    throw new Error('could not allocate a temple booking reference');
  }

  // ------------------------------------------------------------------ pay
  private async prefill(user: AuthUser): Promise<TempleBookingPayOrder['prefill']> {
    const row = await this.users.findById(user.id);
    return {
      name: row?.displayName ?? null,
      email: this.crypto.decryptNullable(PII_FIELDS.userEmail, row?.emailEnc),
      contact: this.crypto.decryptNullable(PII_FIELDS.userPhone, row?.phoneEnc),
    };
  }

  private async payOrderOf(user: AuthUser, b: BookingRecord): Promise<TempleBookingPayOrder> {
    return {
      orderId: b.providerOrderId!,
      keyId: this.split.keyId,
      amountPaise: b.pricePaise,
      currency: 'INR',
      reference: b.reference,
      prefill: await this.prefill(user),
    };
  }

  /**
   * POST /temple-bookings/:id/pay. Idempotent: a retry returns the same order. The temple is checked against the bookable
   * rule AGAIN here (it may have been suspended since the hold). A hold that ran out is released and answered 409
   * HOLD_EXPIRED; the devotee books again.
   */
  async pay(user: AuthUser, bookingId: string): Promise<TempleBookingPayOrder> {
    const b = await this.repo.findOwnedBooking(user.id, bookingId);
    if (!b) throw templeBookingNotFound();
    if (b.status === 'confirmed' || b.status === 'refunded') throw alreadyPaid();
    if (b.status !== 'held') throw holdExpired();
    const now = this.clock();
    if (!b.holdExpiresAt || b.holdExpiresAt <= now) {
      await this.repo.expireHold(b.id, now);
      throw holdExpired();
    }
    const temple = await this.temples.findBookableById(b.templeId);
    if (!temple) throw templeNotBookable();
    if (b.providerOrderId) return this.payOrderOf(user, b);
    // THE split: price paid, `price - commission` transferred (snapshotted at booking time; asserted again in the service).
    const order = await this.split.createOrder({
      owner: 'temple_puja',
      receipt: b.id,
      reference: b.reference,
      totalPaise: b.pricePaise,
      transfer: { accountId: temple.linkedAccountId, amountPaise: b.transferPaise },
    });
    const attached = await this.repo.attachOrder(b.id, {
      provider: order.provider,
      providerOrderId: order.orderId,
      transferAccountId: temple.linkedAccountId,
      transferId: order.transferId,
    });
    // Not `held` any more (released or paid meanwhile): the order we just made is never handed out.
    if (!attached) throw holdExpired();
    // `changed` false: a concurrent `pay` won; ITS order is returned (ours stays an unpaid, harmless order at the gateway).
    return this.payOrderOf(user, attached.booking);
  }

  // ------------------------------------------------------------------ verify
  /**
   * POST /temple-bookings/verify: the browser says it paid. Never trusted: the checkout signature is verified, the order must
   * be this devotee's booking, and the payment is fetched from the gateway for status and amount.
   */
  async verify(user: AuthUser, body: VerifyBookingBody): Promise<BookingView> {
    const b = await this.repo.findOwnedBooking(user.id, body.bookingId);
    if (!b) throw templeBookingNotFound();
    if (b.providerOrderId !== body.razorpayOrderId) throw paymentNotFound();
    if (b.status === 'confirmed' && b.providerPaymentId === body.razorpayPaymentId) {
      return this.view(b);
    }
    const seen = await this.split.verifyCheckout({
      orderId: body.razorpayOrderId,
      paymentId: body.razorpayPaymentId,
      signature: body.razorpaySignature,
    });
    const record = asSplit(b);
    if (record && seen.status === 'captured') {
      await this.split.finaliseCapture(this.store, record, seen, 'verify', this.clock());
    }
    // authorized / created / failed: nothing to finalise yet. The webhook does it (or the devotee retries).
    return this.view((await this.repo.findBooking(b.id)) ?? b);
  }

  // ------------------------------------------------------------------ My bookings
  async list(user: AuthUser, q: ListQuery): Promise<Page<BookingView>> {
    const page = parsePageQuery<{ at: string; id: string }>(q, {
      validate: isCursor,
      maxLimit: 50,
    });
    const rows = await this.repo.listOwned({
      userId: user.id,
      ...(page.after ? { after: page.after } : {}),
      limit: page.fetchLimit,
    });
    const built = buildPage(rows, page.limit, (r) => ({ at: r.createdAt.toISOString(), id: r.id }));
    return { items: built.items.map((r) => this.view(r)), nextCursor: built.nextCursor };
  }

  async get(user: AuthUser, id: string): Promise<BookingView> {
    const b = await this.repo.findOwnedBooking(user.id, id);
    if (!b) throw templeBookingNotFound();
    return this.view(b);
  }
}
