import type { InMemoryIdentityStore } from '../../users/testing/in-memory.js';
import {
  DeletionBlockedError,
  hasBlockers,
  type AccountDeletionRepository,
  type AccountState,
  type AnonymiseResult,
  type DeletionBlockers,
} from '../account-deletion.repository.js';

/**
 * In-memory AccountDeletionRepository over the identity store. Bookings, payouts and subscriptions are not modelled
 * here: tests set `blockers` per user, which is all the service looks at.
 */
export class InMemoryAccountDeletionRepository implements AccountDeletionRepository {
  readonly blockers = new Map<string, Partial<DeletionBlockers>>();
  /** KYC paths returned for a pandit's user id on anonymise. */
  readonly documents = new Map<string, string[]>();
  readonly deletedAt = new Map<string, Date>();
  readonly pushTokenUsers = new Set<string>();
  /** Users with a WhatsApp consent row; anonymise erases it. */
  readonly whatsappConsentUsers = new Set<string>();

  constructor(private readonly store: InMemoryIdentityStore) {}

  findState(userId: string): Promise<AccountState | null> {
    const u = this.store.users.find((x) => x.id === userId);
    if (!u) return Promise.resolve(null);
    return Promise.resolve({
      firebaseUid: u.firebaseUid,
      roles: this.store.roles.filter((r) => r.userId === userId).map((r) => r.role),
      deletedAt: this.deletedAt.get(userId) ?? null,
    });
  }

  findBlockers(userId: string): Promise<DeletionBlockers> {
    return Promise.resolve({
      activeBookings: 0,
      openSubscriptions: 0,
      pendingPayouts: 0,
      ...this.blockers.get(userId),
    });
  }

  async anonymise(userId: string, now: Date): Promise<AnonymiseResult> {
    const blockers = await this.findBlockers(userId);
    if (hasBlockers(blockers)) throw new DeletionBlockedError(blockers);
    const u = this.store.users.find((x) => x.id === userId);
    if (!u) throw new Error('user missing');
    const firebaseUid = u.firebaseUid;
    Object.assign(u, {
      firebaseUid: `deleted:${u.id}`,
      displayName: 'Deleted user',
      emailEnc: null,
      emailHash: null,
      phoneEnc: null,
      phoneHash: null,
      photoUrl: null,
      phoneVerifiedAt: null,
      mustChangePassword: false,
    });
    this.store.roles = this.store.roles.filter((r) => r.userId !== userId);
    this.store.addresses = this.store.addresses.filter((a) => a.userId !== userId);
    this.store.familyMembers = this.store.familyMembers.filter((f) => f.userId !== userId);
    this.pushTokenUsers.delete(userId);
    this.whatsappConsentUsers.delete(userId);
    this.deletedAt.set(userId, now);
    return { firebaseUid, storagePaths: this.documents.get(userId) ?? [] };
  }
}
