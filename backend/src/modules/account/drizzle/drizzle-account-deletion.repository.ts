import { Injectable } from '@nestjs/common';
import { and, count, eq, inArray, sql } from 'drizzle-orm';
import { DbService } from '../../../db/db.module.js';
import { addresses } from '../../../db/schema/addresses.js';
import { bookings, PANDIT_ACTIVE_STATUSES } from '../../../db/schema/bookings.js';
import { notifications, pushTokens, whatsappConsentEvents, whatsappConsents } from '../../../db/schema/dispatch.js';
import { familyMembers } from '../../../db/schema/family-members.js';
import {
  panditBlockedDates,
  panditBankAccounts,
  panditDocuments,
  panditProfiles,
  panditStatusEvents,
  panditWeeklyAvailability,
} from '../../../db/schema/pandits.js';
import { payoutDeductions, payouts, panditEarnings } from '../../../db/schema/payouts.js';
import { OPEN_SUBSCRIPTION_STATUSES, subscriptions } from '../../../db/schema/subscriptions.js';
import { userRoles, users } from '../../../db/schema/users.js';
import {
  DeletionBlockedError,
  hasBlockers,
  type AccountDeletionRepository,
  type AccountState,
  type AnonymiseResult,
  type DeletionBlockers,
} from '../account-deletion.repository.js';

/** Paid, not yet completed: the customer is owed a service. */
const CUSTOMER_ACTIVE = ['confirmed', ...PANDIT_ACTIVE_STATUSES] as const;
const OPEN_EARNINGS = ['held', 'payable', 'batched', 'failed'] as const;
const OPEN_PAYOUTS = ['scheduled', 'sending', 'queued', 'processing'] as const;

type Db = DbService['client'];
type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];

/**
 * UNVERIFIED against a live database (typechecked only): needs migration 0026 (`users.deleted_at`).
 * Counting and scrubbing run in one transaction behind `select ... for update` on the user row.
 */
@Injectable()
export class DrizzleAccountDeletionRepository implements AccountDeletionRepository {
  constructor(private readonly dbService: DbService) {}

  private get db(): Db {
    return this.dbService.client;
  }

  async findState(userId: string): Promise<AccountState | null> {
    const [u] = await this.db
      .select({ firebaseUid: users.firebaseUid, deletedAt: users.deletedAt })
      .from(users)
      .where(eq(users.id, userId))
      .limit(1);
    if (!u) return null;
    const roles = await this.db
      .select({ role: userRoles.role })
      .from(userRoles)
      .where(eq(userRoles.userId, userId));
    return { ...u, roles: roles.map((r) => r.role) };
  }

  findBlockers(userId: string): Promise<DeletionBlockers> {
    return this.countBlockers(this.db, userId);
  }

  private async countBlockers(q: Db | Tx, userId: string): Promise<DeletionBlockers> {
    const [profile] = await q
      .select({ id: panditProfiles.id })
      .from(panditProfiles)
      .where(eq(panditProfiles.userId, userId))
      .limit(1);
    const [asCustomer] = await q
      .select({ n: count() })
      .from(bookings)
      .where(and(eq(bookings.customerId, userId), inArray(bookings.status, [...CUSTOMER_ACTIVE])));
    const [subs] = await q
      .select({ n: count() })
      .from(subscriptions)
      .where(
        and(eq(subscriptions.userId, userId), inArray(subscriptions.status, [...OPEN_SUBSCRIPTION_STATUSES])),
      );
    let activeBookings = asCustomer?.n ?? 0;
    let pendingPayouts = 0;
    if (profile) {
      const pid = profile.id;
      const [asPandit] = await q
        .select({ n: count() })
        .from(bookings)
        .where(and(eq(bookings.panditId, pid), inArray(bookings.status, [...PANDIT_ACTIVE_STATUSES])));
      const [earn] = await q
        .select({ n: count() })
        .from(panditEarnings)
        .where(and(eq(panditEarnings.panditId, pid), inArray(panditEarnings.status, [...OPEN_EARNINGS])));
      const [pay] = await q
        .select({ n: count() })
        .from(payouts)
        .where(and(eq(payouts.panditId, pid), inArray(payouts.status, [...OPEN_PAYOUTS])));
      const [ded] = await q
        .select({ n: count() })
        .from(payoutDeductions)
        .where(and(eq(payoutDeductions.panditId, pid), eq(payoutDeductions.status, 'open')));
      activeBookings += asPandit?.n ?? 0;
      pendingPayouts = (earn?.n ?? 0) + (pay?.n ?? 0) + (ded?.n ?? 0);
    }
    return { activeBookings, openSubscriptions: subs?.n ?? 0, pendingPayouts };
  }

  async anonymise(userId: string, now: Date): Promise<AnonymiseResult> {
    return this.db.transaction(async (tx) => {
      const locked = await tx.execute(
        sql`select firebase_uid from users where id = ${userId} and deleted_at is null for update`,
      );
      const row = (locked as unknown as Array<{ firebase_uid: string }>)[0];
      if (!row) throw new Error('user missing or already deleted');
      const blockers = await this.countBlockers(tx, userId);
      if (hasBlockers(blockers)) throw new DeletionBlockedError(blockers);

      await tx
        .update(users)
        .set({
          firebaseUid: `deleted:${userId}`,
          displayName: 'Deleted user',
          emailEnc: null,
          emailHash: null,
          phoneEnc: null,
          phoneHash: null,
          photoUrl: null,
          phoneVerifiedAt: null,
          mustChangePassword: false,
          deletedAt: now,
        })
        .where(eq(users.id, userId));
      await tx.delete(addresses).where(eq(addresses.userId, userId));
      await tx.delete(familyMembers).where(eq(familyMembers.userId, userId));
      await tx.delete(pushTokens).where(eq(pushTokens.userId, userId));
      await tx.delete(notifications).where(eq(notifications.userId, userId));
      // The row is tombstoned, not deleted, so ON DELETE CASCADE never fires: erase WhatsApp consent explicitly.
      await tx.delete(whatsappConsents).where(eq(whatsappConsents.userId, userId));
      await tx.delete(whatsappConsentEvents).where(eq(whatsappConsentEvents.userId, userId));
      await tx.delete(userRoles).where(eq(userRoles.userId, userId));

      const storagePaths: string[] = [];
      const [profile] = await tx
        .select({ id: panditProfiles.id, status: panditProfiles.status })
        .from(panditProfiles)
        .where(eq(panditProfiles.userId, userId))
        .limit(1);
      if (profile) {
        const docs = await tx
          .delete(panditDocuments)
          .where(eq(panditDocuments.panditId, profile.id))
          .returning({ path: panditDocuments.storagePath });
        storagePaths.push(...docs.map((d) => d.path));
        // payouts.bank_account_id is ON DELETE SET NULL; settled payouts keep their own amounts.
        await tx.delete(panditBankAccounts).where(eq(panditBankAccounts.panditId, profile.id));
        await tx.delete(panditWeeklyAvailability).where(eq(panditWeeklyAvailability.panditId, profile.id));
        await tx.delete(panditBlockedDates).where(eq(panditBlockedDates.panditId, profile.id));
        await tx
          .update(panditProfiles)
          .set({
            status: 'deactivated',
            isOnline: false,
            fullName: null,
            dateOfBirth: null,
            gender: null,
            bio: null,
            education: [],
            serviceLocation: null,
            serviceRadiusKm: null,
            serviceAddressText: null,
            panEnc: null,
            panHash: null,
            panLast4: null,
            aadhaarHash: null,
            reviewNote: null,
          })
          .where(eq(panditProfiles.id, profile.id));
        await tx.insert(panditStatusEvents).values({
          panditId: profile.id,
          fromStatus: profile.status,
          toStatus: 'deactivated',
          action: 'account_deleted',
          actorUserId: userId,
        });
      }
      return { firebaseUid: row.firebase_uid, storagePaths };
    });
  }
}
