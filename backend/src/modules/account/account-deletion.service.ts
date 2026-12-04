import { HttpException, HttpStatus, Inject, Injectable, Logger, Optional } from '@nestjs/common';
import type { Role } from '../../db/schema/enums.js';
import { BOOKING_CLOCK, systemClock, type Clock } from '../bookings/clock.js';
import { PRIVATE_FILE_STORAGE, type PrivateFileStorage } from '../pandits/storage/private-file-storage.js';
import { AUDIT_REPOSITORY, type AuditRepository } from '../users/repositories/audit.repository.js';
import {
  ACCOUNT_DELETION_REPOSITORY,
  DeletionBlockedError,
  hasBlockers,
  type AccountDeletionRepository,
  type DeletionBlockers,
} from './account-deletion.repository.js';
import { IDENTITY_REVOKER, type IdentityRevoker } from './identity-revoker.js';

/** Staff/admin accounts carry audit and permission history; an administrator removes them, not the self-service flow. */
const STAFF_ROLES: readonly Role[] = ['admin', 'super_admin', 'temple_admin', 'staff'];

const reject = (status: HttpStatus, code: string, message: string) =>
  new HttpException({ code, message }, status);

function blockedError(b: DeletionBlockers): HttpException {
  if (b.activeBookings > 0) {
    return reject(
      HttpStatus.CONFLICT,
      'ACCOUNT_HAS_ACTIVE_BOOKINGS',
      'You have a booking in progress. Complete or cancel it before deleting your account.',
    );
  }
  if (b.openSubscriptions > 0) {
    return reject(
      HttpStatus.CONFLICT,
      'ACCOUNT_HAS_OPEN_SUBSCRIPTION',
      'Cancel your subscription first, otherwise it would keep charging you.',
    );
  }
  return reject(
    HttpStatus.CONFLICT,
    'ACCOUNT_HAS_PENDING_PAYOUTS',
    'Some earnings or payouts are not settled yet. Wait until they are paid out, then delete your account.',
  );
}

export interface DeleteResult {
  status: 'deleted';
  deletedAt: string;
}

/**
 * `DELETE /me`: account deletion required by both app stores. The user row is anonymised in place, never removed, because
 * bookings, invoices, the ledger and payouts reference it and are kept for legal retention. Never logs identifiers.
 */
@Injectable()
export class AccountDeletionService {
  private readonly logger = new Logger('AccountDeletion');
  private readonly clock: Clock;

  constructor(
    @Inject(ACCOUNT_DELETION_REPOSITORY) private readonly repo: AccountDeletionRepository,
    @Inject(IDENTITY_REVOKER) private readonly identity: IdentityRevoker,
    @Inject(AUDIT_REPOSITORY) private readonly audit: AuditRepository,
    @Optional() @Inject(PRIVATE_FILE_STORAGE) private readonly storage?: PrivateFileStorage,
    @Optional() @Inject(BOOKING_CLOCK) clock?: Clock,
  ) {
    this.clock = clock ?? systemClock;
  }

  async deleteAccount(
    userId: string,
    ctx: { requestId: string | null; ip: string | null },
  ): Promise<DeleteResult> {
    const state = await this.repo.findState(userId);
    if (!state || state.deletedAt) throw reject(HttpStatus.NOT_FOUND, 'USER_NOT_FOUND', 'User not found');
    if (state.roles.some((r) => STAFF_ROLES.includes(r))) {
      throw reject(
        HttpStatus.FORBIDDEN,
        'ACCOUNT_DELETION_NOT_ALLOWED',
        'Staff accounts are removed by an administrator.',
      );
    }
    const blockers = await this.repo.findBlockers(userId);
    if (hasBlockers(blockers)) throw blockedError(blockers);

    const now = this.clock();
    let result;
    try {
      result = await this.repo.anonymise(userId, now);
    } catch (err) {
      if (err instanceof DeletionBlockedError) throw blockedError(err.blockers);
      throw err;
    }

    // After the commit: the database is already safe (tombstoned uid), so a failure here never undoes the deletion.
    const identityRevoked = await this.identity.revoke(result.firebaseUid);
    if (!identityRevoked) {
      this.logger.error(`identity of deleted user ${userId} was NOT revoked: delete it in the Firebase console`);
    }
    for (const path of result.storagePaths) {
      await this.storage?.remove(path).catch(() => undefined);
    }
    await this.audit.insert({
      actorUserId: userId,
      action: 'account.delete',
      targetType: 'user',
      targetId: userId,
      before: { roles: state.roles },
      after: { identityRevoked, documentsRemoved: result.storagePaths.length },
      requestId: ctx.requestId,
      ip: ctx.ip,
    });
    return { status: 'deleted', deletedAt: now.toISOString() };
  }
}
