import { randomInt, randomUUID } from 'node:crypto';
import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { PII_CRYPTO, PII_FIELDS, type PiiCrypto } from '../../common/crypto/pii-crypto.js';
import { buildPage, parsePageQuery, type Page } from '../../common/pagination/cursor.js';
import type { AuthUser } from '../auth/auth.types.js';
import { BOOKING_CLOCK, systemClock, type Clock } from '../bookings/clock.js';
import { BOOKING_CODE_ALPHABET } from '../bookings/constants.js';
import { paymentNotFound } from '../bookings/errors.js';
import { USERS_REPOSITORY, type UsersRepository } from '../users/repositories/users.repository.js';
import {
  chadawaAlreadyPaid,
  chadawaNotFound,
  chadawaQuoteNotFound,
  offeringAmountInvalid,
  offeringNotFound,
  quoteExpired,
  templeNotBookable,
} from '../temples/errors.js';
import {
  TEMPLES_REPOSITORY,
  type BookableTempleRecord,
  type TemplesRepository,
} from '../temples/repositories/temples.repository.js';
import { SplitPaymentService } from '../temples/split/split-payment.service.js';
import { ChadawaConfigService } from './chadawa-config.service.js';
import { ChadawaPaymentStore } from './chadawa-payment.store.js';
import { toChadawaView, toQuoteView, type ChadawaView } from './chadawa-view.js';
import type { ChadawaConfigData } from './config.js';
import {
  CHADAWA_QUOTE_TTL_MINUTES,
  CHADAWA_REFERENCE_ATTEMPTS,
  CHADAWA_REFERENCE_PREFIX,
} from './constants.js';
import type { CreateQuoteBody, ListQuery, VerifyChadawaBody } from './dto/schemas.js';
import { computeFee } from './fee.js';
import {
  CHADAWA_REPOSITORY,
  type ChadawaConfigRecord,
  type ChadawaRepository,
  type OfferingRecord,
  type QuoteRecord,
  type TransactionRecord,
} from './repositories/chadawa.repository.js';

export interface ChadawaPayOrder {
  orderId: string;
  keyId: string;
  amountPaise: number;
  currency: 'INR';
  reference: string;
  prefill: { name: string | null; email: string | null; contact: string | null };
}

const isCursor = (v: Record<string, unknown>): v is { at: string; id: string } =>
  typeof v['at'] === 'string' && typeof v['id'] === 'string';

/** `TC-` + 6 characters without look-alikes (same alphabet as booking codes). */
export function newReference(): string {
  let code = '';
  for (let i = 0; i < 6; i++)
    code += BOOKING_CODE_ALPHABET[randomInt(BOOKING_CODE_ALPHABET.length)];
  return `${CHADAWA_REFERENCE_PREFIX}${code}`;
}

/**
 * The amount the devotee offers, validated against the offering and the global bounds. A fixed offering takes its own
 * amount only; a custom one needs an integer amount inside [max(offering.min, config.min), min(offering.max, config.max)].
 */
export function resolveOfferingAmount(
  offering: Pick<OfferingRecord, 'amountPaise' | 'minPaise' | 'maxPaise'>,
  requested: number | undefined,
  config: Pick<ChadawaConfigData, 'minOfferingPaise' | 'maxOfferingPaise'>,
): number {
  const min = Math.max(offering.minPaise, config.minOfferingPaise);
  const max = Math.min(offering.maxPaise, config.maxOfferingPaise);
  let amount: number;
  if (offering.amountPaise !== null) {
    if (requested !== undefined && requested !== offering.amountPaise) {
      throw offeringAmountInvalid('fixed_amount');
    }
    amount = offering.amountPaise;
  } else {
    if (requested === undefined) throw offeringAmountInvalid('amount_required', { min, max });
    amount = requested;
  }
  if (!Number.isInteger(amount) || amount < min || amount > max) {
    throw offeringAmountInvalid('out_of_range', { min, max });
  }
  return amount;
}

/**
 * Chadawa for the devotee (docs/PHASE7_CONTRACT.md): quote (offering + convenience fee, shown separately), pay (a Razorpay
 * order whose ONE transfer is exactly the offering, to the temple's linked account), verify (the browser callback; the
 * webhook finalises), My Offerings. The convenience fee is computed once, at quote time. Money is integer paise.
 */
@Injectable()
export class ChadawaService {
  private readonly logger = new Logger('Chadawa');
  private readonly clock: Clock;

  constructor(
    @Inject(CHADAWA_REPOSITORY) private readonly repo: ChadawaRepository,
    @Inject(TEMPLES_REPOSITORY) private readonly temples: TemplesRepository,
    private readonly config: ChadawaConfigService,
    private readonly split: SplitPaymentService,
    private readonly store: ChadawaPaymentStore,
    @Inject(USERS_REPOSITORY) private readonly users: UsersRepository,
    @Inject(PII_CRYPTO) private readonly crypto: PiiCrypto,
    @Optional() @Inject(BOOKING_CLOCK) clock?: Clock,
  ) {
    this.clock = clock ?? systemClock;
  }

  // ------------------------------------------------------------------ quote
  private async buildQuote(
    user: AuthUser,
    body: CreateQuoteBody,
  ): Promise<{ quote: QuoteRecord; config: ChadawaConfigRecord }> {
    // Unknown, draft, suspended or not-yet-activated temples all answer the same: the `bookable_temples` rule.
    const temple = await this.temples.findBookableById(body.templeId);
    if (!temple) throw templeNotBookable();
    const offering = await this.repo.findOffering(body.offeringId);
    if (!offering || offering.templeId !== temple.id || !offering.isActive)
      throw offeringNotFound();
    const config = await this.config.requireActive();
    const offeringPaise = resolveOfferingAmount(offering, body.amountPaise, config.data);
    const fee = computeFee(offeringPaise, config.data);
    const now = this.clock();
    const quote = await this.repo.createQuote({
      userId: user.id,
      templeId: temple.id,
      offeringId: offering.id,
      offeringPaise: fee.offeringPaise,
      feePaise: fee.feePaise,
      feeGstPaise: fee.feeGstPaise,
      totalPaise: fee.totalPaise,
      configVersion: config.version,
      sankalpNames: body.sankalpNames ?? null,
      expiresAt: new Date(now.getTime() + CHADAWA_QUOTE_TTL_MINUTES * 60_000),
    });
    return { quote, config };
  }

  async quote(user: AuthUser, body: CreateQuoteBody) {
    return toQuoteView((await this.buildQuote(user, body)).quote);
  }

  // ------------------------------------------------------------------ pay
  private async prefill(user: AuthUser): Promise<ChadawaPayOrder['prefill']> {
    const row = await this.users.findById(user.id);
    return {
      name: row?.displayName ?? null,
      email: this.crypto.decryptNullable(PII_FIELDS.userEmail, row?.emailEnc),
      contact: this.crypto.decryptNullable(PII_FIELDS.userPhone, row?.phoneEnc),
    };
  }

  private async payOrderOf(user: AuthUser, t: TransactionRecord): Promise<ChadawaPayOrder> {
    return {
      orderId: t.providerOrderId,
      keyId: this.split.keyId,
      amountPaise: t.totalPaise,
      currency: 'INR',
      reference: t.reference,
      prefill: await this.prefill(user),
    };
  }

  /**
   * POST /chadawa/quotes/:id/pay. Idempotent: a retry returns the same order. An expired quote is re-priced into a NEW quote
   * and answered with 409 QUOTE_EXPIRED (`details.quote`): the devotee confirms the new price. The temple is checked
   * against the bookable rule AGAIN here (it may have been suspended since the quote).
   */
  async pay(user: AuthUser, quoteId: string): Promise<ChadawaPayOrder> {
    const quote = await this.repo.findQuote(quoteId);
    if (!quote || quote.userId !== user.id) throw chadawaQuoteNotFound();
    const existing = await this.repo.findTransactionByQuote(quote.id);
    if (existing && (existing.status === 'paid' || existing.status === 'refunded')) {
      throw chadawaAlreadyPaid();
    }
    const now = this.clock();
    if (quote.expiresAt <= now) {
      const fresh = await this.buildQuote(user, {
        templeId: quote.templeId,
        offeringId: quote.offeringId,
        // A custom amount is re-quoted at the same amount; a fixed offering ignores it (and may have been repriced).
        amountPaise: quote.offeringPaise,
        sankalpNames: quote.sankalpNames,
      });
      throw quoteExpired(toQuoteView(fresh.quote));
    }
    this.config.assertConfirmed(await this.config.requireActive());
    const temple = await this.temples.findBookableById(quote.templeId);
    if (!temple) throw templeNotBookable();
    const offering = await this.repo.findOffering(quote.offeringId);
    if (!offering || offering.templeId !== temple.id || !offering.isActive)
      throw offeringNotFound();
    if (existing) return this.payOrderOf(user, existing);
    return this.createTransaction(user, quote, temple, offering);
  }

  private async createTransaction(
    user: AuthUser,
    quote: QuoteRecord,
    temple: BookableTempleRecord,
    offering: OfferingRecord,
  ): Promise<ChadawaPayOrder> {
    const devoteeName = (await this.users.findById(user.id))?.displayName ?? null;
    for (let attempt = 0; attempt < CHADAWA_REFERENCE_ATTEMPTS; attempt++) {
      const id = randomUUID();
      const reference = newReference();
      // THE split: the transfer is exactly the offering (asserted again in the service, and by a DB check).
      const order = await this.split.createOrder({
        owner: 'chadawa',
        receipt: id,
        reference,
        totalPaise: quote.totalPaise,
        transfer: { accountId: temple.linkedAccountId, amountPaise: quote.offeringPaise },
      });
      const created = await this.repo.createTransaction({
        id,
        reference,
        quoteId: quote.id,
        userId: user.id,
        templeId: temple.id,
        offeringId: offering.id,
        templeSlug: temple.slug,
        templeName: temple.name,
        templeNameHi: temple.nameHi,
        templeLegalName: temple.legalName,
        templeRegistrationNo: temple.registrationNo,
        offeringName: offering.name,
        offeringNameHi: offering.nameHi,
        devoteeName,
        sankalpNames: quote.sankalpNames,
        offeringPaise: quote.offeringPaise,
        feePaise: quote.feePaise,
        feeGstPaise: quote.feeGstPaise,
        totalPaise: quote.totalPaise,
        provider: order.provider,
        providerOrderId: order.orderId,
        transferAccountId: temple.linkedAccountId,
        transferId: order.transferId,
        transferPaise: quote.offeringPaise,
      });
      if (created.ok) return this.payOrderOf(user, created.transaction);
      if (created.reason === 'quote_taken') {
        // A concurrent pay of the same quote won: return ITS order (ours stays an unpaid, harmless order at the gateway).
        const winner = await this.repo.findTransactionByQuote(quote.id);
        if (winner) return this.payOrderOf(user, winner);
      }
    }
    throw new Error('could not allocate a chadawa reference');
  }

  // ------------------------------------------------------------------ verify
  /**
   * POST /chadawa/verify: the browser says it paid. Never trusted: the checkout signature is verified, the order must be
   * this devotee's, and the payment is fetched from the gateway for status and amount. An early, optimistic capture; the
   * webhook (or reconciliation) finalises through the same idempotent `finaliseCapture`.
   */
  async verify(user: AuthUser, body: VerifyChadawaBody): Promise<ChadawaView> {
    const tx = await this.repo.findTransactionByQuote(body.quoteId);
    if (!tx || tx.userId !== user.id) throw chadawaNotFound();
    if (tx.providerOrderId !== body.razorpayOrderId) throw paymentNotFound();
    if (tx.status === 'paid' && tx.providerPaymentId === body.razorpayPaymentId)
      return this.view(tx);
    const seen = await this.split.verifyCheckout({
      orderId: body.razorpayOrderId,
      paymentId: body.razorpayPaymentId,
      signature: body.razorpaySignature,
    });
    let current = tx;
    if (seen.status === 'captured') {
      current = (await this.split.finaliseCapture(this.store, tx, seen, 'verify', this.clock()))
        .record;
    }
    // authorized / created / failed: nothing to finalise yet. The webhook does it (or the devotee retries).
    return this.view((await this.repo.findTransaction(tx.id)) ?? current);
  }

  // ------------------------------------------------------------------ My Offerings
  private async view(t: TransactionRecord): Promise<ChadawaView> {
    return toChadawaView(t, await this.repo.findReceipt(t.id));
  }

  async list(user: AuthUser, q: ListQuery): Promise<Page<ChadawaView>> {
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
    return {
      items: await Promise.all(built.items.map((r) => this.view(r))),
      nextCursor: built.nextCursor,
    };
  }

  async get(user: AuthUser, id: string): Promise<ChadawaView> {
    const t = await this.repo.findOwnedTransaction(user.id, id);
    // A checkout that was never paid is not an "offering": someone else's, or an abandoned one, is the same 404.
    if (!t || t.status === 'created' || t.status === 'failed') throw chadawaNotFound();
    return this.view(t);
  }
}
