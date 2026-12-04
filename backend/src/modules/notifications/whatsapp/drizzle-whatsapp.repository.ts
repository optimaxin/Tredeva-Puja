import { Injectable } from '@nestjs/common';
import { and, eq } from 'drizzle-orm';
import { DbService } from '../../../db/db.module.js';
import {
  notificationDeliveries,
  whatsappConsentEvents,
  whatsappConsents,
  type ProviderStatus,
  type WhatsappConsentSource,
  type WhatsappConsentStatus,
} from '../../../db/schema/dispatch.js';
import { users } from '../../../db/schema/users.js';
import {
  PROVIDER_STATUS_RANK,
  type WhatsappConsentRecord,
  type WhatsappRepository,
} from './whatsapp.repository.js';

@Injectable()
export class DrizzleWhatsappRepository implements WhatsappRepository {
  constructor(private readonly dbService: DbService) {}

  private get db() {
    return this.dbService.client;
  }

  async getConsent(userId: string): Promise<WhatsappConsentRecord | null> {
    const [row] = await this.db.select().from(whatsappConsents).where(eq(whatsappConsents.userId, userId));
    return row ? { userId: row.userId, status: row.status, source: row.source, changedAt: row.changedAt } : null;
  }

  async setConsent(
    userId: string,
    status: WhatsappConsentStatus,
    source: WhatsappConsentSource,
    now: Date,
  ): Promise<boolean> {
    return this.db.transaction(async (tx) => {
      const [current] = await tx
        .select()
        .from(whatsappConsents)
        .where(eq(whatsappConsents.userId, userId))
        .for('update');
      if (current?.status === status) return false;
      if (current) {
        await tx
          .update(whatsappConsents)
          .set({ status, source, changedAt: now })
          .where(eq(whatsappConsents.userId, userId));
      } else {
        await tx.insert(whatsappConsents).values({ userId, status, source, changedAt: now, createdAt: now });
      }
      await tx.insert(whatsappConsentEvents).values({ userId, status, source, createdAt: now });
      return true;
    });
  }

  async findUserIdByPhoneHash(phoneHash: string): Promise<string | null> {
    const rows = await this.db.select({ id: users.id }).from(users).where(eq(users.phoneHash, phoneHash)).limit(2);
    // Two accounts on one number is ambiguous: do not guess whose consent to change.
    return rows.length === 1 ? rows[0]!.id : null;
  }

  async recordProviderStatus(
    messageId: string,
    status: ProviderStatus,
    at: Date,
    errorCode: string | null,
  ): Promise<boolean> {
    return this.db.transaction(async (tx) => {
      const [row] = await tx
        .select()
        .from(notificationDeliveries)
        .where(and(eq(notificationDeliveries.providerMessageId, messageId), eq(notificationDeliveries.channel, 'whatsapp')))
        .for('update');
      if (!row) return false;
      const rank = row.providerStatus ? PROVIDER_STATUS_RANK[row.providerStatus] : 0;
      if (PROVIDER_STATUS_RANK[status] <= rank) return true; // older or repeated: already reflected
      await tx
        .update(notificationDeliveries)
        .set({
          providerStatus: status,
          providerStatusAt: at,
          ...(status === 'failed' ? { status: 'failed' as const, error: `whatsapp_${errorCode ?? 'failed'}`.slice(0, 300) } : {}),
        })
        .where(eq(notificationDeliveries.id, row.id));
      return true;
    });
  }
}
