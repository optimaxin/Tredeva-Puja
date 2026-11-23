import { HttpException, HttpStatus, Inject, Injectable } from '@nestjs/common';
import { buildPage, parsePageQuery, type Page } from '../../common/pagination/index.js';
import { PII_CRYPTO, PII_FIELDS, type PiiCrypto } from '../../common/crypto/pii-crypto.js';
import type { Role } from '../../db/schema/enums.js';
import type { AuthUser } from '../auth/auth.types.js';
import { ClaimsService } from '../auth/claims.service.js';
import { USERS_REPOSITORY, type UsersRepository } from '../users/repositories/users.repository.js';
import type { UserRecord } from '../users/repositories/records.js';
import type { AuditMeta } from './audit/audit-context.js';
import type { AdminUserRow, ListUsersQuery } from './dto.js';
import { maskEmail, maskPhone } from './pii-mask.js';
import { decideRoleChange, type RoleChange } from './role-rules.js';

interface UserCursor extends Record<string, unknown> {
  ts: string;
  id: string;
}

const ISO_TS = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,6})?Z$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isUserCursor = (v: Record<string, unknown>): v is UserCursor =>
  typeof v.ts === 'string' && ISO_TS.test(v.ts) && typeof v.id === 'string' && UUID.test(v.id);

export interface RoleChangeResult {
  before: Role[];
  roles: Role[];
}

@Injectable()
export class AdminUsersService {
  constructor(
    @Inject(USERS_REPOSITORY) private readonly users: UsersRepository,
    @Inject(PII_CRYPTO) private readonly crypto: PiiCrypto,
    private readonly claims: ClaimsService,
  ) {}

  async list(query: ListUsersQuery): Promise<Page<AdminUserRow>> {
    const { after, limit, fetchLimit } = parsePageQuery<UserCursor>(query, {
      validate: isUserCursor,
    });
    const rows = await this.users.list({
      after: after ? { ts: after.ts, id: after.id } : undefined,
      limit: fetchLimit,
      role: query.role,
    });
    const page = buildPage(rows, limit, (last) => ({ ts: last.cursorTs, id: last.user.id }));
    const roles = await this.users.getRolesForUsers(page.items.map((r) => r.user.id));
    return {
      items: page.items.map((r) => this.toRow(r.user, roles.get(r.user.id) ?? [])),
      nextCursor: page.nextCursor,
    };
  }

  grantRole(
    actor: AuthUser,
    targetId: string,
    role: Role,
    meta: AuditMeta,
  ): Promise<RoleChangeResult> {
    return this.changeRole(actor, targetId, role, 'grant', meta);
  }

  revokeRole(
    actor: AuthUser,
    targetId: string,
    role: Role,
    meta: AuditMeta,
  ): Promise<RoleChangeResult> {
    return this.changeRole(actor, targetId, role, 'revoke', meta);
  }

  private async changeRole(
    actor: AuthUser,
    targetId: string,
    role: Role,
    change: RoleChange,
    meta: AuditMeta,
  ): Promise<RoleChangeResult> {
    const decision = decideRoleChange(actor, targetId, role, change);
    if (!decision.allowed) {
      throw new HttpException(
        { code: 'FORBIDDEN', message: decision.reason },
        HttpStatus.FORBIDDEN,
      );
    }
    const target = await this.users.findById(targetId);
    if (!target) {
      throw new HttpException(
        { code: 'USER_NOT_FOUND', message: 'User not found' },
        HttpStatus.NOT_FOUND,
      );
    }
    // The role change and its audit row commit together or not at all.
    const changed = await this.users.changeRoleAudited({
      targetId: target.id,
      role,
      change,
      actorId: actor.id,
      audit: {
        action: change === 'grant' ? 'user.role.grant' : 'user.role.revoke',
        targetType: 'user',
        targetId: target.id,
        requestId: meta.requestId,
        ip: meta.ip,
        snapshot: ({ before, after }) => ({
          before: { roles: before },
          after: { roles: after, [change === 'grant' ? 'granted' : 'revoked']: role },
        }),
      },
    });
    if (!changed) {
      throw new HttpException(
        { code: 'USER_NOT_FOUND', message: 'User not found' },
        HttpStatus.NOT_FOUND,
      );
    }
    // After the commit. The API is the only writer of claims; the database stays the source of truth.
    await this.claims.mirror(target.firebaseUid, changed.roles);
    return changed;
  }

  private toRow(user: UserRecord, roles: Role[]): AdminUserRow {
    return {
      id: user.id,
      displayName: user.displayName,
      email: this.masked(PII_FIELDS.userEmail, user.emailEnc, maskEmail),
      phone: this.masked(PII_FIELDS.userPhone, user.phoneEnc, maskPhone),
      locale: user.locale,
      roles,
      createdAt: user.createdAt.toISOString(),
    };
  }

  /** Decrypts only to mask; the plaintext never leaves this method. */
  private masked(
    field: typeof PII_FIELDS.userEmail | typeof PII_FIELDS.userPhone,
    envelope: string | null,
    mask: (plain: string) => string,
  ): string | null {
    try {
      const plain = this.crypto.decryptNullable(field, envelope);
      return plain === null ? null : mask(plain);
    } catch {
      return null;
    }
  }
}
