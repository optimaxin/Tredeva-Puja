import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { ENV } from '../../../config/config.module.js';
import type { Env } from '../../../config/env.schema.js';
import type { AuditMeta } from '../../admin/audit/audit-context.js';
import type { AuthUser } from '../../auth/auth.types.js';
import { BOOKING_CLOCK, systemClock, type Clock } from '../clock.js';
import { SELLER_WARN_INTERVAL_MINUTES } from '../constants.js';
import {
  BOOKINGS_REPOSITORY,
  type AuditBuilder,
  type BookingsRepository,
} from '../repositories/bookings.repository.js';
import type { SellerProfileRecord, SellerSnapshot, TxAudit } from '../repositories/records.js';
import { resolveSeller, type ResolvedSeller } from './seller.js';
import type { PutSellerBody, SellerSettingsView } from './seller.dto.js';

// Audit rows go through redactPii, which blanks keys that START with "name" (or contain address/email/phone...):
// these keys survive on purpose.
const summary = (r: SellerProfileRecord | null) =>
  r && { legalName: r.legalName, gstin: r.gstin, registeredAddress: r.address, state: r.state };

/**
 * The seller of record, managed in the admin panel (`settings.manage`) instead of the environment. Invoices and credit
 * notes read it through `resolve()`: the DB profile first, then the optional SELLER_* env fallback. While neither is
 * complete nothing may be issued (`isConfigured()` is false and booking creation answers 503 in prod).
 */
@Injectable()
export class SellerProfileService {
  private readonly logger = new Logger('SellerProfile');
  private readonly clock: Clock;
  private lastWarnAt = 0;

  constructor(
    @Inject(BOOKINGS_REPOSITORY) private readonly repo: BookingsRepository,
    @Inject(ENV) private readonly env: Env,
    @Optional() @Inject(BOOKING_CLOCK) clock?: Clock,
  ) {
    this.clock = clock ?? systemClock;
  }

  /** The seller documents are issued with right now, and where it comes from. */
  async resolve(): Promise<ResolvedSeller> {
    return resolveSeller(await this.repo.getSellerProfile(), this.env);
  }

  async isConfigured(): Promise<boolean> {
    return (await this.resolve()).seller !== null;
  }

  /**
   * The seller, or null after a clear warning (at most one per SELLER_WARN_INTERVAL_MINUTES, however many jobs retry):
   * the caller must then leave its work retryable and consume no document number.
   */
  async sellerForIssuing(what: string): Promise<SellerSnapshot | null> {
    const { seller } = await this.resolve();
    if (seller) return seller;
    const now = this.clock().getTime();
    if (now - this.lastWarnAt >= SELLER_WARN_INTERVAL_MINUTES * 60_000) {
      this.lastWarnAt = now;
      this.logger.warn(
        `${what} is waiting: the seller details are not configured. Set them in the admin panel (Settings, Seller). ` +
          'Nothing is issued and no number is used until then; the sweep retries.',
      );
    }
    return null;
  }

  async getSettings(): Promise<SellerSettingsView> {
    const [profile, resolved] = await Promise.all([this.repo.getSellerProfile(), this.resolve()]);
    return this.view(profile, resolved);
  }

  async putSettings(
    actor: AuthUser,
    body: PutSellerBody,
    m: AuditMeta,
  ): Promise<SellerSettingsView> {
    const audit: AuditBuilder<SellerProfileRecord> = (before, after): TxAudit => ({
      action: 'settings.seller.update',
      targetType: 'seller_profile',
      targetId: '1',
      requestId: m.requestId,
      ip: m.ip,
      before: summary(before),
      after: summary(after),
    });
    const saved = await this.repo.saveSellerProfileAudited(body, actor.id, audit);
    return this.view(saved, resolveSeller(saved, this.env));
  }

  private view(profile: SellerProfileRecord | null, resolved: ResolvedSeller): SellerSettingsView {
    return {
      seller: profile && {
        legalName: profile.legalName,
        gstin: profile.gstin,
        address: profile.address,
        state: profile.state,
      },
      updatedAt: profile?.updatedAt.toISOString() ?? null,
      updatedBy: profile?.updatedBy ?? null,
      sellerConfigured: resolved.seller !== null,
      source: resolved.source,
    };
  }
}
