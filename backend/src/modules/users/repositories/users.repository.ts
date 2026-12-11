import type { Locale, Role } from '../../../db/schema/enums.js';
import type { Permission } from '../../../db/schema/permissions.js';
import type { AuthUser } from '../../auth/auth.types.js';
import type { UserRecord } from './records.js';

export const USERS_REPOSITORY = Symbol('USERS_REPOSITORY');

/** Fields refreshed from the identity token. `undefined` = leave the stored value untouched. */
export interface SessionUpsert {
  firebaseUid: string;
  /** Used only when the row is created. */
  displayName: string | null;
  emailEnc?: string;
  emailHash?: string;
  phoneEnc?: string;
  phoneHash?: string;
  /**
   * True only for an OTP-backed phone claim: sets `phone_verified_at` when it is still null (on
   * insert or on the existing row). Never clears and never overwrites an existing timestamp.
   */
  phoneVerified?: boolean;
  photoUrl?: string;
}

export interface UserListQuery {
  /** Keyset position: return rows strictly after (createdAt desc, id desc). `ts` is a `cursorTs` from a previous page. */
  after?: { ts: string; id: string };
  limit: number;
  role?: Role;
}

export interface UserListRow {
  user: UserRecord;
  /** created_at at full (microsecond) precision as an ISO string; goes into the page cursor. */
  cursorTs: string;
}

export interface RoleChangeAudit {
  action: string;
  targetType: string;
  targetId: string;
  requestId: string | null;
  ip: string | null;
  /** Builds the (not yet redacted) before/after snapshots from the roles read inside the transaction. */
  snapshot(roles: { before: Role[]; after: Role[] }): { before: unknown; after: unknown };
}

export interface ChangeRoleAuditedInput {
  targetId: string;
  role: Role;
  change: 'grant' | 'revoke';
  actorId: string;
  audit: RoleChangeAudit;
}

export interface UsersRepository {
  /** Atomically creates the user and its `customer` role if missing, otherwise refreshes the token fields. */
  upsertFromSession(input: SessionUpsert): Promise<{ user: UserRecord; created: boolean }>;
  findById(id: string): Promise<UserRecord | null>;
  /** Lookup by Firebase uid. Null when no `users` row exists for it (POST /auth/session never ran). */
  findByFirebaseUid(firebaseUid: string): Promise<UserRecord | null>;
  /** Lookup by the HMAC blind index of the (normalised) email. Null when nobody has that email. */
  findByEmailHash(emailHash: string): Promise<UserRecord | null>;
  /**
   * Stores the (OTP-verified) phone and sets `phone_verified_at` if it is still null, keeping the
   * earliest value. Idempotent. Returns null when the user does not exist.
   */
  markPhoneVerified(
    id: string,
    phone: { phoneEnc: string; phoneHash: string },
  ): Promise<UserRecord | null>;
  /** Points the row at another Firebase uid (account merge). Null when the user is missing. */
  rekeyFirebaseUid(id: string, firebaseUid: string): Promise<UserRecord | null>;
  update(id: string, patch: { displayName?: string; locale?: Locale }): Promise<UserRecord | null>;
  /** Clears `must_change_password` (the user replaced the temporary password). Null when the user is missing. */
  clearMustChangePassword(id: string): Promise<UserRecord | null>;
  /** Newest first, stable on (createdAt desc, id desc). Returns up to `limit` rows. */
  list(query: UserListQuery): Promise<UserListRow[]>;

  /** Used by AuthGuard on every request. */
  findAuthUser(firebaseUid: string): Promise<AuthUser | null>;
  getRoles(userId: string): Promise<Role[]>;
  /** The staff permission rows granted to the user (raw: callers apply `effectivePermissions`). */
  getPermissions(userId: string): Promise<Permission[]>;
  getRolesForUsers(userIds: string[]): Promise<Map<string, Role[]>>;
  /** Returns true if the role was newly added. */
  grantRole(userId: string, role: Role, grantedBy: string): Promise<boolean>;
  /** Returns true if the role existed and was removed. */
  revokeRole(userId: string, role: Role): Promise<boolean>;
  /**
   * Grants or revokes a role and writes its admin_audit_log row in ONE transaction: both commit or
   * neither does. Locks the target user row (FOR UPDATE) so concurrent changes serialise and
   * `before` is accurate. Idempotent changes are no-ops that still write the audit row. before/after
   * are PII-redacted. Returns null (nothing written) when the target user does not exist.
   */
  changeRoleAudited(
    input: ChangeRoleAuditedInput,
  ): Promise<{ before: Role[]; roles: Role[] } | null>;
}
