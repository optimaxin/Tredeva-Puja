import type { ProviderStatus, WhatsappConsentSource, WhatsappConsentStatus } from '../../../db/schema/dispatch.js';
import type { InMemoryNotificationsRepository } from '../testing/in-memory.js';
import {
  PROVIDER_STATUS_RANK,
  type WhatsappConsentRecord,
  type WhatsappRepository,
} from './whatsapp.repository.js';

/** In-memory WhatsappRepository (tests only). Deliveries live in the notifications fake; phones in a hash -> user map. */
export class InMemoryWhatsappRepository implements WhatsappRepository {
  consents = new Map<string, WhatsappConsentRecord>();
  events: { userId: string; status: WhatsappConsentStatus; source: WhatsappConsentSource; at: Date }[] = [];
  /** phone blind index -> user ids (more than one = ambiguous). */
  phones = new Map<string, string[]>();

  constructor(private readonly notifications: InMemoryNotificationsRepository) {}

  getConsent(userId: string): Promise<WhatsappConsentRecord | null> {
    const c = this.consents.get(userId);
    return Promise.resolve(c ? { ...c } : null);
  }

  setConsent(userId: string, status: WhatsappConsentStatus, source: WhatsappConsentSource, now: Date): Promise<boolean> {
    if (this.consents.get(userId)?.status === status) return Promise.resolve(false);
    this.consents.set(userId, { userId, status, source, changedAt: now });
    this.events.push({ userId, status, source, at: now });
    return Promise.resolve(true);
  }

  findUserIdByPhoneHash(phoneHash: string): Promise<string | null> {
    const ids = this.phones.get(phoneHash) ?? [];
    return Promise.resolve(ids.length === 1 ? ids[0]! : null);
  }

  recordProviderStatus(messageId: string, status: ProviderStatus, at: Date, errorCode: string | null): Promise<boolean> {
    const d = this.notifications.deliveries.find((x) => x.providerMessageId === messageId && x.channel === 'whatsapp');
    if (!d) return Promise.resolve(false);
    const rank = d.providerStatus ? PROVIDER_STATUS_RANK[d.providerStatus] : 0;
    if (PROVIDER_STATUS_RANK[status] <= rank) return Promise.resolve(true);
    d.providerStatus = status;
    d.providerStatusAt = at;
    if (status === 'failed') Object.assign(d, { status: 'failed', error: `whatsapp_${errorCode ?? 'failed'}` });
    return Promise.resolve(true);
  }
}
