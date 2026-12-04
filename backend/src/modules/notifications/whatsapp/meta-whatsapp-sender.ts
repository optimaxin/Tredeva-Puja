import { Logger } from '@nestjs/common';
import {
  WhatsappSendError,
  type WhatsappSender,
  type WhatsappSendResult,
  type WhatsappTemplateMessage,
} from './whatsapp.port.js';

export interface MetaWhatsappConfig {
  accessToken: string;
  phoneNumberId: string;
  /** Graph API version, e.g. `v21.0`. */
  apiVersion: string;
  /** Test seam; defaults to Meta's Graph host. */
  baseUrl?: string;
  timeoutMs?: number;
}

/** Cloud API error codes that mean "try again later" (throttling), beyond HTTP 429 / 5xx. */
const RETRYABLE_META_CODES = new Set([1, 2, 4, 17, 32, 613, 80007, 130429, 131056]);

/**
 * Meta WhatsApp Cloud API (`POST /{phone-number-id}/messages`, template messages only).
 * UNVERIFIED: written to Meta's documented request/response shapes and never run against a real WhatsApp Business
 * account (needs the account, a phone number and approved templates). Logs carry the HTTP status and Meta error code
 * only, never the recipient number, the parameters or the access token.
 */
export class MetaWhatsappSender implements WhatsappSender {
  private readonly logger = new Logger('WhatsApp');
  readonly configured = true;

  constructor(private readonly cfg: MetaWhatsappConfig) {}

  async sendTemplate(message: WhatsappTemplateMessage): Promise<WhatsappSendResult> {
    const base = this.cfg.baseUrl ?? 'https://graph.facebook.com';
    const url = `${base}/${this.cfg.apiVersion}/${encodeURIComponent(this.cfg.phoneNumberId)}/messages`;
    const body = {
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      to: message.to,
      type: 'template',
      template: {
        name: message.template,
        language: { code: message.language },
        ...(message.params.length > 0
          ? {
              components: [
                { type: 'body', parameters: message.params.map((text) => ({ type: 'text', text })) },
              ],
            }
          : {}),
      },
    };
    let res: Response;
    try {
      res = await fetch(url, {
        method: 'POST',
        headers: { Authorization: `Bearer ${this.cfg.accessToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(this.cfg.timeoutMs ?? 10_000),
      });
    } catch {
      // Timeout or network failure: the message may or may not have left; a retry is the right call.
      throw new WhatsappSendError('network', true);
    }
    const json = (await res.json().catch(() => null)) as {
      messages?: { id?: unknown }[];
      error?: { code?: unknown };
    } | null;
    if (res.ok) {
      const id = json?.messages?.[0]?.id;
      if (typeof id === 'string' && id.length > 0) return { messageId: id };
      throw new WhatsappSendError('no_message_id', false);
    }
    const metaCode = typeof json?.error?.code === 'number' ? json.error.code : null;
    const retryable = res.status === 429 || res.status >= 500 || (metaCode !== null && RETRYABLE_META_CODES.has(metaCode));
    if (res.status === 401 || metaCode === 190) {
      this.logger.error('WhatsApp access token rejected (expired or revoked): rotate WHATSAPP_ACCESS_TOKEN');
      throw new WhatsappSendError('auth', false);
    }
    this.logger.warn(`send failed http=${res.status} meta=${metaCode ?? 'none'} retryable=${retryable}`);
    throw new WhatsappSendError(metaCode !== null ? String(metaCode) : `http_${res.status}`, retryable);
  }
}
