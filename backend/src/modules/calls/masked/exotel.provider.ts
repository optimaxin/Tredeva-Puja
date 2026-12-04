import type { Env } from '../../../config/env.schema.js';
import {
  MaskedCallProviderError,
  type MaskedCallProvider,
  type MaskedCallRequest,
} from './masked-call.provider.js';

/**
 * Exotel "connect two numbers" (`Calls/connect.json`): Exotel calls `From` first, then bridges to `To`; both see
 * `CallerId` (our ExoPhone). The shape follows Exotel's public API documentation and is UNVERIFIED against a real account.
 */
export class ExotelMaskedCallProvider implements MaskedCallProvider {
  readonly id = 'exotel' as const;

  constructor(
    private readonly env: Env,
    private readonly fetchFn: typeof fetch = fetch,
  ) {}

  isConfigured(): boolean {
    const e = this.env;
    return Boolean(
      e.EXOTEL_ENABLED &&
        e.EXOTEL_ACCOUNT_SID &&
        e.EXOTEL_API_KEY &&
        e.EXOTEL_API_TOKEN &&
        e.EXOTEL_CALLER_ID &&
        e.EXOTEL_WEBHOOK_TOKEN &&
        e.EXOTEL_STATUS_CALLBACK_URL,
    );
  }

  async connect(req: MaskedCallRequest): Promise<{ providerCallId: string }> {
    const e = this.env;
    const body = new URLSearchParams({
      From: req.from,
      To: req.to,
      CallerId: e.EXOTEL_CALLER_ID!,
      CallType: 'trans',
      CustomField: req.customField,
      StatusCallback: req.statusCallbackUrl,
      'StatusCallbackEvents[0]': 'terminal',
      StatusCallbackContentType: 'application/json',
      // A bridged call longer than this is cut off: a booking call should be short.
      TimeLimit: '1800',
      TimeOut: '45',
    });
    const auth = Buffer.from(`${e.EXOTEL_API_KEY}:${e.EXOTEL_API_TOKEN}`).toString('base64');
    let res: Response;
    try {
      res = await this.fetchFn(
        `https://${e.EXOTEL_SUBDOMAIN}/v1/Accounts/${encodeURIComponent(e.EXOTEL_ACCOUNT_SID!)}/Calls/connect.json`,
        {
          method: 'POST',
          headers: { authorization: `Basic ${auth}`, 'content-type': 'application/x-www-form-urlencoded' },
          body,
          signal: AbortSignal.timeout(10_000),
        },
      );
    } catch {
      throw new MaskedCallProviderError(null, 'unreachable');
    }
    if (!res.ok) throw new MaskedCallProviderError(res.status, 'rejected');
    const json = (await res.json().catch(() => null)) as { Call?: { Sid?: unknown } } | null;
    const sid = json?.Call?.Sid;
    if (typeof sid !== 'string' || sid.length === 0 || sid.length > 128) {
      throw new MaskedCallProviderError(res.status, 'rejected');
    }
    return { providerCallId: sid };
  }
}
