import { Inject, Injectable, Logger } from '@nestjs/common';
import { PII_CRYPTO, PII_FIELDS, type PiiCrypto } from '../../common/crypto/pii-crypto.js';
import { buildPage, parsePageQuery, type Page } from '../../common/pagination/index.js';
import type { Role } from '../../db/schema/enums.js';
import type { Permission } from '../../db/schema/permissions.js';
import type { AuditMeta } from '../admin/audit/audit-context.js';
import { maskEmail } from '../admin/pii-mask.js';
import type { AuthUser } from '../auth/auth.types.js';
import { ClaimsService } from '../auth/claims.service.js';
import { USERS_REPOSITORY, type UsersRepository } from '../users/repositories/users.repository.js';
import type {
  AddStaffBody,
  ListStaffQuery,
  SetPermissionsBody,
  StaffMember,
} from './dto/schemas.js';
import { alreadyAdmin, alreadyStaff, staffNotFound, userNotFound } from './errors.js';
import {
  STAFF_REPOSITORY,
  type StaffChangeAudit,
  type StaffRecord,
  type StaffRepository,
} from './repositories/staff.repository.js';

interface StaffCursor extends Record<string, unknown> {
  ts: string;
  id: string;
}
const ISO_TS = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,6})?Z$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isStaffCursor = (v: Record<string, unknown>): v is StaffCursor =>
  typeof v.ts === 'string' && ISO_TS.test(v.ts) && typeof v.id === 'string' && UUID.test(v.id);

const snapshotOf =
  (extra: Record<string, unknown> = {}): StaffChangeAudit['snapshot'] =>
  ({ before, after }) => ({
    before: { roles: before.roles, permissions: before.permissions },
    after: { roles: after.roles, permissions: after.permissions, ...extra },
  });

/**
 * Staff management for admins. Every change commits its audit row in the same transaction as the
 * change itself. Staff can never reach this service (the controller is admin / super_admin only).
 */
@Injectable()
export class StaffService {
  private readonly logger = new Logger(StaffService.name);

  constructor(
    @Inject(STAFF_REPOSITORY) private readonly staff: StaffRepository,
    @Inject(USERS_REPOSITORY) private readonly users: UsersRepository,
    @Inject(PII_CRYPTO) private readonly crypto: PiiCrypto,
    private readonly claims: ClaimsService,
  ) {}

  async list(query: ListStaffQuery): Promise<Page<StaffMember>> {
    const { after, limit, fetchLimit } = parsePageQuery<StaffCursor>(query, {
      validate: isStaffCursor,
    });
    const rows = await this.staff.list({
      after: after ? { ts: after.ts, id: after.id } : undefined,
      limit: fetchLimit,
    });
    const page = buildPage(rows, limit, (last) => ({ ts: last.cursorTs, id: last.user.id }));
    return { items: page.items.map((r) => this.toMember(r)), nextCursor: page.nextCursor };
  }

  async add(actor: AuthUser, body: AddStaffBody, meta: AuditMeta): Promise<StaffMember> {
    const target = await this.users.findByEmailHash(this.crypto.emailHash(body.email));
    if (!target) throw userNotFound();
    const result = await this.staff.addAudited({
      targetId: target.id,
      permissions: body.permissions,
      actorId: actor.id,
      audit: {
        action: 'staff.add',
        targetType: 'user',
        targetId: target.id,
        requestId: meta.requestId,
        ip: meta.ip,
        snapshot: snapshotOf(),
      },
    });
    if (!result.ok) {
      if (result.reason === 'user_not_found') throw userNotFound();
      if (result.reason === 'already_staff') throw alreadyStaff();
      throw alreadyAdmin();
    }
    await this.mirrorClaims(target.firebaseUid, result.roles);
    return this.toMember(result.staff);
  }

  async setPermissions(
    actor: AuthUser,
    userId: string,
    body: SetPermissionsBody,
    meta: AuditMeta,
  ): Promise<StaffMember> {
    const result = await this.staff.setPermissionsAudited({
      targetId: userId,
      permissions: body.permissions,
      actorId: actor.id,
      audit: {
        action: 'staff.permissions.set',
        targetType: 'user',
        targetId: userId,
        requestId: meta.requestId,
        ip: meta.ip,
        snapshot: snapshotOf(),
      },
    });
    if (!result.ok) throw staffNotFound();
    return this.toMember(result.staff);
  }

  async remove(actor: AuthUser, userId: string, meta: AuditMeta): Promise<void> {
    const target = await this.users.findById(userId);
    if (!target) throw staffNotFound();
    const result = await this.staff.removeAudited({
      targetId: userId,
      actorId: actor.id,
      audit: {
        action: 'staff.remove',
        targetType: 'user',
        targetId: userId,
        requestId: meta.requestId,
        ip: meta.ip,
        snapshot: snapshotOf(),
      },
    });
    if (!result.ok) throw staffNotFound();
    await this.mirrorClaims(target.firebaseUid, result.roles);
  }

  /**
   * After the commit. The database stays the source of truth (authorization never reads claims),
   * so a Firebase hiccup must not turn an already-committed change into an error response.
   */
  private async mirrorClaims(firebaseUid: string, roles: Role[]): Promise<void> {
    try {
      await this.claims.mirror(firebaseUid, roles);
    } catch (err) {
      this.logger.warn({ err }, 'Could not mirror roles into Firebase claims after a staff change');
    }
  }

  private toMember(r: StaffRecord): StaffMember {
    return {
      userId: r.user.id,
      displayName: r.user.displayName,
      email: this.maskedEmail(r.user.emailEnc),
      permissions: r.permissions satisfies Permission[],
      createdAt: r.createdAt.toISOString(),
      updatedAt: r.updatedAt.toISOString(),
    };
  }

  /** Decrypts only to mask; the plaintext never leaves this method. */
  private maskedEmail(envelope: string | null): string | null {
    try {
      const plain = this.crypto.decryptNullable(PII_FIELDS.userEmail, envelope);
      return plain === null ? null : maskEmail(plain);
    } catch {
      return null;
    }
  }
}
