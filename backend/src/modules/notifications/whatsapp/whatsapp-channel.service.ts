import { Inject, Injectable } from '@nestjs/common';
import { PII_CRYPTO, PII_FIELDS, type PiiCrypto } from '../../../common/crypto/pii-crypto.js';
import type { Locale } from '../../../db/schema/enums.js';
import type { UserRecord } from '../../users/repositories/records.js';
import { formatWhen, type TemplateName } from '../templates.js';
import type { WhatsappTemplateMap } from './template-map.js';
import { WhatsappSendError, WHATSAPP_SENDER, type WhatsappSender } from './whatsapp.port.js';
import { WHATSAPP_REPOSITORY, type WhatsappRepository } from './whatsapp.repository.js';

export const WHATSAPP_SETTINGS = Symbol('WHATSAPP_SETTINGS');

export interface WhatsappSettings {
  /** WHATSAPP_ENABLED. Off by default: the channel never queues or sends. */
  enabled: boolean;
  templates: WhatsappTemplateMap;
  /** Meta app secret: the HMAC key of `X-Hub-Signature-256`. Webhooks are refused without it. */
  appSecret?: string;
  /** The string Meta echoes during webhook subscription (GET /webhooks/whatsapp). */
  verifyToken?: string;
}

/** What one WhatsApp attempt ended as. `retry` keeps the delivery queued for the job's next try. */
export type WhatsappOutcome =
  | { kind: 'sent'; messageId: string }
  | { kind: 'skipped' | 'failed' | 'retry'; reason: string };

const MIN_DIGITS = 8;
const MAX_DIGITS = 15;

/** Meta rejects newlines, tabs and runs of 4+ spaces in a body parameter, and caps its length. */
const cleanParam = (v: string): string => v.replace(/[\r\n\t]+/g, ' ').replace(/ {2,}/g, ' ').trim().slice(0, 1000);

/** A template param is a key of the notification data; locale picks `...En` / `...Hi`; ISO instants become IST text. */
export function resolveParam(spec: string, data: Record<string, unknown>, locale: Locale): string | null {
  const v = data[`${spec}${locale === 'hi' ? 'Hi' : 'En'}`] ?? data[spec];
  if (typeof v === 'number' && Number.isFinite(v)) return String(v);
  if (typeof v !== 'string') return null;
  const text = /^\d{4}-\d{2}-\d{2}T/.test(v) ? formatWhen(v, locale) : v;
  const out = cleanParam(text);
  return out === '' ? null : out;
}

/**
 * WhatsApp as a `notify()` channel. Two questions: is this notification eligible when it is created (channel on,
 * template mapped, user opted in), and the actual send inside the `notify.deliver` job (consent and number checked
 * again, because the user may have replied STOP in between). Never throws for provider problems; the delivery service
 * turns the outcome into a row state and falls back to push / email.
 */
@Injectable()
export class WhatsappChannel {
  constructor(
    @Inject(WHATSAPP_SENDER) private readonly sender: WhatsappSender,
    @Inject(WHATSAPP_REPOSITORY) private readonly repo: WhatsappRepository,
    @Inject(PII_CRYPTO) private readonly crypto: PiiCrypto,
    @Inject(WHATSAPP_SETTINGS) private readonly settings: WhatsappSettings,
  ) {}

  get enabled(): boolean {
    return this.settings.enabled && this.sender.configured;
  }

  /** True when this notification should be queued on WhatsApp for this user. */
  async eligible(user: UserRecord, template: TemplateName, data: object): Promise<boolean> {
    if (!this.enabled || !this.settings.templates[template]) return false;
    // Customer-facing templates only: a pandit copy of the same notification (audience 'pandit') never goes out here.
    if ((data as { audience?: unknown }).audience === 'pandit') return false;
    if (!user.phoneEnc || !user.phoneVerifiedAt) return false;
    return (await this.repo.getConsent(user.id))?.status === 'opted_in';
  }

  async send(
    user: UserRecord,
    template: string,
    data: Record<string, unknown>,
  ): Promise<WhatsappOutcome> {
    if (!this.enabled) return { kind: 'skipped', reason: 'whatsapp_not_configured' };
    const entry = (this.settings.templates as Record<string, WhatsappTemplateMap[TemplateName]>)[template];
    if (!entry) return { kind: 'skipped', reason: 'no_template' };
    if ((await this.repo.getConsent(user.id))?.status !== 'opted_in') return { kind: 'skipped', reason: 'no_consent' };
    const phone = this.crypto.decryptNullable(PII_FIELDS.userPhone, user.phoneEnc);
    const digits = phone?.replace(/\D/g, '') ?? '';
    if (!user.phoneVerifiedAt || digits.length < MIN_DIGITS || digits.length > MAX_DIGITS) {
      return { kind: 'skipped', reason: 'no_phone' };
    }
    const params: string[] = [];
    for (const spec of entry.params) {
      const value = resolveParam(spec, data, user.locale);
      if (value === null) return { kind: 'skipped', reason: `missing_param:${spec}`.slice(0, 80) };
      params.push(value);
    }
    try {
      const { messageId } = await this.sender.sendTemplate({
        to: digits,
        template: entry.name,
        // Templates are approved in en/hi only: a regional-language user gets the English one.
        language: user.locale === 'hi' ? entry.languages.hi : entry.languages.en,
        params,
      });
      return { kind: 'sent', messageId };
    } catch (err) {
      if (err instanceof WhatsappSendError) {
        return { kind: err.retryable ? 'retry' : 'failed', reason: err.message };
      }
      return { kind: 'retry', reason: 'whatsapp_error' };
    }
  }
}
