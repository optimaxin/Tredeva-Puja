import { Inject, Injectable, Optional } from '@nestjs/common';
import type { WhatsappConsentSource, WhatsappConsentStatus } from '../../../db/schema/dispatch.js';
import { BOOKING_CLOCK, systemClock, type Clock } from '../../bookings/clock.js';
import type { UserRecord } from '../../users/repositories/records.js';
import { WHATSAPP_SETTINGS, type WhatsappSettings } from './whatsapp-channel.service.js';
import { WHATSAPP_REPOSITORY, type WhatsappRepository } from './whatsapp.repository.js';

export interface WhatsappConsentView {
  /** The channel is switched on and has at least one template: the app only shows the toggle when true. */
  available: boolean;
  /** Opting in needs a phone number verified by OTP (it is the number messages go to). */
  hasVerifiedPhone: boolean;
  status: WhatsappConsentStatus | 'none';
  changedAt: string | null;
}

export type ConsentChange = 'changed' | 'unchanged' | 'unavailable' | 'no_verified_phone';

/** Explicit, revocable consent. Opt-in is only ever a user's own act (app toggle, or replying START); STOP always wins. */
@Injectable()
export class WhatsappConsentService {
  private readonly clock: Clock;

  constructor(
    @Inject(WHATSAPP_REPOSITORY) private readonly repo: WhatsappRepository,
    @Inject(WHATSAPP_SETTINGS) private readonly settings: WhatsappSettings,
    @Optional() @Inject(BOOKING_CLOCK) clock?: Clock,
  ) {
    this.clock = clock ?? systemClock;
  }

  private get available(): boolean {
    return this.settings.enabled && Object.keys(this.settings.templates).length > 0;
  }

  async view(user: UserRecord): Promise<WhatsappConsentView> {
    const c = await this.repo.getConsent(user.id);
    return {
      available: this.available,
      hasVerifiedPhone: Boolean(user.phoneEnc && user.phoneVerifiedAt),
      status: c?.status ?? 'none',
      changedAt: c?.changedAt.toISOString() ?? null,
    };
  }

  async optIn(user: UserRecord, source: Extract<WhatsappConsentSource, 'app' | 'whatsapp_reply'>): Promise<ConsentChange> {
    if (!this.available) return 'unavailable';
    if (!user.phoneEnc || !user.phoneVerifiedAt) return 'no_verified_phone';
    return (await this.repo.setConsent(user.id, 'opted_in', source, this.clock())) ? 'changed' : 'unchanged';
  }

  /** Always allowed, even with the channel switched off (a STOP must never be lost). */
  async optOut(userId: string, source: WhatsappConsentSource): Promise<ConsentChange> {
    return (await this.repo.setConsent(userId, 'opted_out', source, this.clock())) ? 'changed' : 'unchanged';
  }
}
