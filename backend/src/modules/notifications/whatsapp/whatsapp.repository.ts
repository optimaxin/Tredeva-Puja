import type {
  ProviderStatus,
  WhatsappConsentSource,
  WhatsappConsentStatus,
} from '../../../db/schema/dispatch.js';

export const WHATSAPP_REPOSITORY = Symbol('WHATSAPP_REPOSITORY');

export interface WhatsappConsentRecord {
  userId: string;
  status: WhatsappConsentStatus;
  source: WhatsappConsentSource;
  changedAt: Date;
}

/** Consent state, the webhook's delivery-status writes and the one user lookup the inbound STOP needs. */
export interface WhatsappRepository {
  getConsent(userId: string): Promise<WhatsappConsentRecord | null>;
  /**
   * Upserts the current consent and appends an event in ONE transaction. A no-op change (same status) writes nothing
   * and returns false, so a repeated STOP is harmless.
   */
  setConsent(userId: string, status: WhatsappConsentStatus, source: WhatsappConsentSource, now: Date): Promise<boolean>;
  /** The user whose (normalised) phone has this blind index, or null. Deleted/anonymised users have no phone. */
  findUserIdByPhoneHash(phoneHash: string): Promise<string | null>;
  /**
   * Applies a webhook status to the delivery with this provider message id. Monotonic: sent < delivered < read never
   * goes backwards on an out-of-order webhook; `failed` always wins and also marks the delivery row failed.
   * Returns false when no delivery has that message id (unknown / not ours).
   */
  recordProviderStatus(
    messageId: string,
    status: ProviderStatus,
    at: Date,
    errorCode: string | null,
  ): Promise<boolean>;
}

export const PROVIDER_STATUS_RANK: Record<ProviderStatus, number> = { sent: 1, delivered: 2, read: 3, failed: 4 };
