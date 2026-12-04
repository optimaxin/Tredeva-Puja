import { createHmac, timingSafeEqual } from 'node:crypto';
import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { z } from 'zod';
import { PII_CRYPTO, type PiiCrypto } from '../../../common/crypto/pii-crypto.js';
import type { ProviderStatus } from '../../../db/schema/dispatch.js';
import { USERS_REPOSITORY, type UsersRepository } from '../../users/repositories/users.repository.js';
import { BOOKING_CLOCK, systemClock, type Clock } from '../../bookings/clock.js';
import {
  whatsappVerifyRejected,
  whatsappWebhookPayloadInvalid,
  whatsappWebhookSignatureInvalid,
} from '../errors.js';
import { WhatsappConsentService } from './whatsapp-consent.service.js';
import { WHATSAPP_SETTINGS, type WhatsappSettings } from './whatsapp-channel.service.js';
import { WHATSAPP_REPOSITORY, type WhatsappRepository } from './whatsapp.repository.js';

/** Words (lower-cased, punctuation stripped) that revoke consent. STOP always wins. Hindi forms included. */
const OPT_OUT_WORDS = new Set(['stop', 'stopall', 'stop all', 'unsubscribe', 'optout', 'opt out', 'बंद', 'बंद करें', 'रोकें', 'रुको']);
/** Words that (re-)grant consent. Only ever a user's own reply. */
const OPT_IN_WORDS = new Set(['start', 'subscribe', 'optin', 'opt in', 'शुरू']);

const STATUSES: Record<string, ProviderStatus> = { sent: 'sent', delivered: 'delivered', read: 'read', failed: 'failed' };

const payloadSchema = z.object({
  entry: z
    .array(
      z.object({
        changes: z
          .array(
            z.object({
              value: z
                .object({
                  statuses: z
                    .array(
                      z.object({
                        id: z.string().max(200),
                        status: z.string().max(40),
                        timestamp: z.union([z.string(), z.number()]).optional(),
                        errors: z.array(z.object({ code: z.union([z.number(), z.string()]).optional() }).passthrough()).optional(),
                      }),
                    )
                    .optional(),
                  messages: z
                    .array(
                      z.object({
                        from: z.string().max(40),
                        type: z.string().max(40).optional(),
                        text: z.object({ body: z.string().max(4096) }).optional(),
                        button: z.object({ text: z.string().max(200) }).optional(),
                      }),
                    )
                    .optional(),
                })
                .optional(),
            }),
          )
          .default([]),
      }),
    )
    .default([]),
});

export interface WebhookResult {
  statuses: number;
  optOuts: number;
  optIns: number;
}

const safeEqual = (a: string, b: string): boolean => {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
};

const normaliseWord = (s: string): string =>
  s.toLowerCase().replace(/[^\p{L}\p{M}\p{N}\s]/gu, '').replace(/\s+/g, ' ').trim();

/**
 * Meta's WhatsApp webhook. Signature (HMAC-SHA256 of the exact raw bytes, `X-Hub-Signature-256: sha256=<hex>`) is
 * checked before anything is parsed. Delivery statuses update the matching delivery row; a user replying STOP (or
 * "बंद") has consent revoked at once. Unknown message ids and unrecognised replies are ignored (still 200). A database
 * error propagates (500) so Meta retries the delivery. UNVERIFIED against the live Meta webhook.
 */
@Injectable()
export class WhatsappWebhookService {
  private readonly logger = new Logger('WhatsAppWebhook');
  private readonly clock: Clock;

  constructor(
    @Inject(WHATSAPP_SETTINGS) private readonly settings: WhatsappSettings,
    @Inject(WHATSAPP_REPOSITORY) private readonly repo: WhatsappRepository,
    @Inject(USERS_REPOSITORY) private readonly users: UsersRepository,
    @Inject(PII_CRYPTO) private readonly crypto: PiiCrypto,
    private readonly consent: WhatsappConsentService,
    @Optional() @Inject(BOOKING_CLOCK) clock?: Clock,
  ) {
    this.clock = clock ?? systemClock;
  }

  /** True when webhooks can be served at all (channel on and the app secret set). */
  get active(): boolean {
    return this.settings.enabled && Boolean(this.settings.appSecret);
  }

  /** The GET handshake: echoes `hub.challenge` only for the right token. */
  verifyChallenge(mode: string | undefined, token: string | undefined, challenge: string | undefined): string {
    const expected = this.settings.verifyToken;
    if (!this.active || !expected || mode !== 'subscribe' || !token || !challenge || !safeEqual(token, expected)) {
      throw whatsappVerifyRejected();
    }
    return challenge;
  }

  verifySignature(rawBody: Buffer, header: string | undefined): boolean {
    const secret = this.settings.appSecret;
    if (!secret || !header?.startsWith('sha256=')) return false;
    const expected = createHmac('sha256', secret).update(rawBody).digest('hex');
    return safeEqual(header.slice('sha256='.length), expected);
  }

  async receive(rawBody: unknown, signature: string | undefined): Promise<WebhookResult> {
    if (!Buffer.isBuffer(rawBody) || rawBody.length === 0) throw whatsappWebhookPayloadInvalid();
    if (!this.verifySignature(rawBody, signature)) throw whatsappWebhookSignatureInvalid();
    let json: unknown;
    try {
      json = JSON.parse(rawBody.toString('utf8'));
    } catch {
      throw whatsappWebhookPayloadInvalid();
    }
    const parsed = payloadSchema.safeParse(json);
    if (!parsed.success) throw whatsappWebhookPayloadInvalid();

    const result: WebhookResult = { statuses: 0, optOuts: 0, optIns: 0 };
    for (const entry of parsed.data.entry) {
      for (const change of entry.changes) {
        for (const s of change.value?.statuses ?? []) {
          const status = STATUSES[s.status];
          if (!status) continue;
          const seconds = Number(s.timestamp);
          const at = Number.isFinite(seconds) && seconds > 0 ? new Date(seconds * 1000) : this.clock();
          const code = s.errors?.[0]?.code;
          if (await this.repo.recordProviderStatus(s.id, status, at, code === undefined ? null : String(code))) {
            result.statuses++;
          }
        }
        for (const m of change.value?.messages ?? []) {
          const word = normaliseWord(m.text?.body ?? m.button?.text ?? '');
          if (OPT_OUT_WORDS.has(word)) {
            if (await this.applyReply(m.from, 'out')) result.optOuts++;
          } else if (OPT_IN_WORDS.has(word)) {
            if (await this.applyReply(m.from, 'in')) result.optIns++;
          }
        }
      }
    }
    // Counts only: no phone numbers, no message text.
    this.logger.log(`webhook ok statuses=${result.statuses} optOuts=${result.optOuts} optIns=${result.optIns}`);
    return result;
  }

  /** `from` is the sender's number in E.164 digits without `+`. */
  private async applyReply(from: string, direction: 'in' | 'out'): Promise<boolean> {
    const digits = from.replace(/\D/g, '');
    if (digits.length < 8) return false;
    const userId = await this.repo.findUserIdByPhoneHash(this.crypto.phoneHash(`+${digits}`));
    if (!userId) return false;
    if (direction === 'out') {
      await this.consent.optOut(userId, 'whatsapp_reply');
      return true;
    }
    const user = await this.users.findById(userId);
    if (!user) return false;
    return (await this.consent.optIn(user, 'whatsapp_reply')) === 'changed';
  }
}
