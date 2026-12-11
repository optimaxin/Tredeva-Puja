import { randomUUID } from 'node:crypto';
import { ROLES, type Locale, type Role } from '../../../db/schema/enums.js';
import type { Permission } from '../../../db/schema/permissions.js';
import { effectivePermissions } from '../../staff/permissions.js';
import type { AuthUser } from '../../auth/auth.types.js';
import type { AddressesRepository, AddressesTx } from '../repositories/addresses.repository.js';
import type { AuditRepository } from '../repositories/audit.repository.js';
import type {
  FamilyMembersRepository,
  FamilyMembersTx,
} from '../repositories/family-members.repository.js';
import type {
  AddressPatch,
  AddressRecord,
  AuditEntry,
  FamilyMemberPatch,
  FamilyMemberRecord,
  NewAddress,
  NewFamilyMember,
  UserRecord,
} from '../repositories/records.js';
import { redactPii } from '../../admin/pii-mask.js';
import type {
  ChangeRoleAuditedInput,
  SessionUpsert,
  UserListQuery,
  UserListRow,
  UsersRepository,
} from '../repositories/users.repository.js';

/**
 * In-memory implementations of the identity repositories for unit and e2e tests (no Postgres).
 * They mimic the real constraints that matter to the services: one default address per user,
 * ownership scoping, and transactions that roll back when the callback throws.
 */
export class InMemoryIdentityStore {
  users: UserRecord[] = [];
  roles: Array<{ userId: string; role: Role; grantedBy: string | null; createdAt?: Date }> = [];
  permissions: Array<{
    userId: string;
    permission: Permission;
    grantedBy: string | null;
    createdAt: Date;
  }> = [];
  addresses: AddressRecord[] = [];
  familyMembers: FamilyMemberRecord[] = [];
  audit: AuditEntry[] = [];
  /** Test hook: while set, every audit insert (standalone or inside a transaction) rejects with it. */
  auditFault: Error | null = null;
  private tick = 0;

  /** Strictly increasing clock so ordering is deterministic. */
  now(): Date {
    this.tick += 1;
    return new Date(Date.UTC(2026, 0, 1) + this.tick * 1000);
  }
}

const sortRoles = (roles: Role[]): Role[] =>
  [...roles].sort((a, b) => ROLES.indexOf(a) - ROLES.indexOf(b));

export class InMemoryUsersRepository implements UsersRepository {
  constructor(private readonly store: InMemoryIdentityStore) {}

  /** Test helper: create a user directly with the given roles. */
  seedUser(
    firebaseUid: string,
    roles: Role[] = ['customer'],
    extra: Partial<UserRecord> = {},
  ): UserRecord {
    const user: UserRecord = {
      id: randomUUID(),
      firebaseUid,
      displayName: null,
      emailEnc: null,
      emailHash: null,
      phoneEnc: null,
      phoneHash: null,
      photoUrl: null,
      locale: 'en',
      phoneVerifiedAt: null,
      mustChangePassword: false,
      passwordBaselineAt: null,
      createdAt: this.store.now(),
      ...extra,
    };
    this.store.users.push(user);
    for (const role of roles) this.store.roles.push({ userId: user.id, role, grantedBy: null });
    return user;
  }

  upsertFromSession(input: SessionUpsert): Promise<{ user: UserRecord; created: boolean }> {
    const existing = this.store.users.find((u) => u.firebaseUid === input.firebaseUid);
    if (existing) {
      if (input.emailEnc !== undefined) existing.emailEnc = input.emailEnc;
      if (input.emailHash !== undefined) existing.emailHash = input.emailHash;
      if (input.phoneEnc !== undefined) existing.phoneEnc = input.phoneEnc;
      if (input.phoneHash !== undefined) existing.phoneHash = input.phoneHash;
      if (input.photoUrl !== undefined) existing.photoUrl = input.photoUrl;
      if (input.phoneVerified) existing.phoneVerifiedAt ??= this.store.now();
      this.ensureCustomer(existing.id);
      return Promise.resolve({ user: { ...existing }, created: false });
    }
    const user = this.seedUser(input.firebaseUid, [], {
      displayName: input.displayName,
      emailEnc: input.emailEnc ?? null,
      emailHash: input.emailHash ?? null,
      phoneEnc: input.phoneEnc ?? null,
      phoneHash: input.phoneHash ?? null,
      photoUrl: input.photoUrl ?? null,
      phoneVerifiedAt: input.phoneVerified ? this.store.now() : null,
    });
    this.ensureCustomer(user.id);
    return Promise.resolve({ user: { ...user }, created: true });
  }

  private ensureCustomer(userId: string): void {
    if (!this.store.roles.some((r) => r.userId === userId && r.role === 'customer')) {
      this.store.roles.push({ userId, role: 'customer', grantedBy: null });
    }
  }

  findById(id: string): Promise<UserRecord | null> {
    const user = this.store.users.find((u) => u.id === id);
    return Promise.resolve(user ? { ...user } : null);
  }

  findByFirebaseUid(firebaseUid: string): Promise<UserRecord | null> {
    const user = this.store.users.find((u) => u.firebaseUid === firebaseUid);
    return Promise.resolve(user ? { ...user } : null);
  }

  findByEmailHash(emailHash: string): Promise<UserRecord | null> {
    const user = this.store.users.find((u) => u.emailHash === emailHash);
    return Promise.resolve(user ? { ...user } : null);
  }

  /** Test helper: make a user staff with the given permissions (no audit). */
  seedStaff(userId: string, permissions: Permission[]): void {
    if (!this.store.roles.some((r) => r.userId === userId && r.role === 'staff')) {
      this.store.roles.push({
        userId,
        role: 'staff',
        grantedBy: null,
        createdAt: this.store.now(),
      });
    }
    this.store.permissions = this.store.permissions.filter((p) => p.userId !== userId);
    for (const permission of permissions) {
      this.store.permissions.push({
        userId,
        permission,
        grantedBy: null,
        createdAt: this.store.now(),
      });
    }
  }

  markPhoneVerified(
    id: string,
    phone: { phoneEnc: string; phoneHash: string },
  ): Promise<UserRecord | null> {
    const user = this.store.users.find((u) => u.id === id);
    if (!user) return Promise.resolve(null);
    user.phoneEnc = phone.phoneEnc;
    user.phoneHash = phone.phoneHash;
    user.phoneVerifiedAt ??= this.store.now();
    return Promise.resolve({ ...user });
  }

  rekeyFirebaseUid(id: string, firebaseUid: string): Promise<UserRecord | null> {
    const user = this.store.users.find((u) => u.id === id);
    if (!user) return Promise.resolve(null);
    user.firebaseUid = firebaseUid;
    return Promise.resolve({ ...user });
  }

  update(id: string, patch: { displayName?: string; locale?: Locale }): Promise<UserRecord | null> {
    const user = this.store.users.find((u) => u.id === id);
    if (!user) return Promise.resolve(null);
    if (patch.displayName !== undefined) user.displayName = patch.displayName;
    if (patch.locale !== undefined) user.locale = patch.locale;
    return Promise.resolve({ ...user });
  }

  clearMustChangePassword(id: string): Promise<UserRecord | null> {
    const user = this.store.users.find((u) => u.id === id);
    if (!user) return Promise.resolve(null);
    user.mustChangePassword = false;
    return Promise.resolve({ ...user });
  }

  list({ after, limit, role }: UserListQuery): Promise<UserListRow[]> {
    const rows = this.store.users
      .map((user) => ({ user: { ...user }, cursorTs: user.createdAt.toISOString() }))
      .filter(({ user }) =>
        role ? this.store.roles.some((r) => r.userId === user.id && r.role === role) : true,
      )
      .sort((a, b) =>
        a.cursorTs === b.cursorTs
          ? b.user.id.localeCompare(a.user.id)
          : b.cursorTs.localeCompare(a.cursorTs),
      )
      .filter(
        ({ user, cursorTs }) =>
          !after ||
          cursorTs < after.ts ||
          (cursorTs === after.ts && user.id.localeCompare(after.id) < 0),
      );
    return Promise.resolve(rows.slice(0, limit));
  }

  findAuthUser(firebaseUid: string): Promise<AuthUser | null> {
    const user = this.store.users.find((u) => u.firebaseUid === firebaseUid);
    if (!user) return Promise.resolve(null);
    const roles = sortRoles(
      this.store.roles.filter((r) => r.userId === user.id).map((r) => r.role),
    );
    return Promise.resolve({
      id: user.id,
      firebaseUid,
      roles,
      permissions: effectivePermissions(
        roles,
        this.store.permissions.filter((p) => p.userId === user.id).map((p) => p.permission),
      ),
      phoneVerified: user.phoneVerifiedAt !== null,
      mustChangePassword: user.mustChangePassword,
    });
  }

  getRoles(userId: string): Promise<Role[]> {
    return Promise.resolve(
      sortRoles(this.store.roles.filter((r) => r.userId === userId).map((r) => r.role)),
    );
  }

  getPermissions(userId: string): Promise<Permission[]> {
    return Promise.resolve(
      this.store.permissions.filter((p) => p.userId === userId).map((p) => p.permission),
    );
  }

  async getRolesForUsers(userIds: string[]): Promise<Map<string, Role[]>> {
    const map = new Map<string, Role[]>();
    for (const id of userIds) map.set(id, await this.getRoles(id));
    return map;
  }

  grantRole(userId: string, role: Role, grantedBy: string): Promise<boolean> {
    if (this.store.roles.some((r) => r.userId === userId && r.role === role)) {
      return Promise.resolve(false);
    }
    this.store.roles.push({ userId, role, grantedBy });
    return Promise.resolve(true);
  }

  revokeRole(userId: string, role: Role): Promise<boolean> {
    const before = this.store.roles.length;
    this.store.roles = this.store.roles.filter((r) => !(r.userId === userId && r.role === role));
    return Promise.resolve(this.store.roles.length < before);
  }

  /** All-or-nothing like the Drizzle version: a failing audit insert restores the roles. */
  changeRoleAudited({
    targetId,
    role,
    change,
    actorId,
    audit,
  }: ChangeRoleAuditedInput): Promise<{ before: Role[]; roles: Role[] } | null> {
    if (!this.store.users.some((u) => u.id === targetId)) return Promise.resolve(null);
    const rolesOf = (): Role[] =>
      sortRoles(this.store.roles.filter((r) => r.userId === targetId).map((r) => r.role));
    const savedRoles = this.store.roles.map((r) => ({ ...r }));
    const savedAudit = this.store.audit.length;
    try {
      const before = rolesOf();
      if (change === 'grant') {
        if (!before.includes(role)) {
          this.store.roles.push({ userId: targetId, role, grantedBy: actorId });
        }
      } else {
        this.store.roles = this.store.roles.filter(
          (r) => !(r.userId === targetId && r.role === role),
        );
      }
      const roles = rolesOf();
      const snapshot = audit.snapshot({ before, after: roles });
      if (this.store.auditFault) throw this.store.auditFault;
      this.store.audit.push(
        structuredClone({
          actorUserId: actorId,
          action: audit.action,
          targetType: audit.targetType,
          targetId: audit.targetId,
          before: redactPii(snapshot.before),
          after: redactPii(snapshot.after),
          requestId: audit.requestId,
          ip: audit.ip,
        }),
      );
      return Promise.resolve({ before, roles });
    } catch (err) {
      this.store.roles = savedRoles;
      this.store.audit.length = savedAudit;
      return Promise.reject(err instanceof Error ? err : new Error(String(err)));
    }
  }
}

/** Runs `fn`, restoring `snapshot`/`restore` if it throws (a poor man's rollback). */
async function withRollback<T>(snapshot: () => () => void, fn: () => Promise<T>): Promise<T> {
  const restore = snapshot();
  try {
    return await fn();
  } catch (err) {
    restore();
    throw err;
  }
}

export class InMemoryAddressesRepository implements AddressesRepository {
  constructor(private readonly store: InMemoryIdentityStore) {}

  list(userId: string): Promise<AddressRecord[]> {
    return Promise.resolve(this.forUser(userId).map((a) => ({ ...a })));
  }

  findOwned(userId: string, id: string): Promise<AddressRecord | null> {
    const found = this.store.addresses.find((a) => a.id === id && a.userId === userId);
    return Promise.resolve(found ? { ...found } : null);
  }

  transaction<T>(userId: string, fn: (tx: AddressesTx) => Promise<T>): Promise<T> {
    return withRollback(
      () => {
        const saved = this.store.addresses.map((a) => ({ ...a }));
        return () => {
          this.store.addresses = saved;
        };
      },
      () => fn(this.tx(userId)),
    );
  }

  private forUser(userId: string): AddressRecord[] {
    return this.store.addresses
      .filter((a) => a.userId === userId)
      .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
  }

  /** Mirrors the partial unique index `addresses_one_default_per_user_idx`. */
  private assertSingleDefault(userId: string): void {
    if (this.store.addresses.filter((a) => a.userId === userId && a.isDefault).length > 1) {
      throw new Error('unique violation: addresses_one_default_per_user_idx');
    }
  }

  private tx(userId: string): AddressesTx {
    return {
      list: () => this.list(userId),
      insert: (data: NewAddress) => {
        const row: AddressRecord = {
          ...data,
          id: randomUUID(),
          userId,
          createdAt: this.store.now(),
        };
        this.store.addresses.push(row);
        this.assertSingleDefault(userId);
        return Promise.resolve({ ...row });
      },
      update: (id: string, patch: AddressPatch) => {
        const row = this.store.addresses.find((a) => a.id === id && a.userId === userId);
        if (!row) return Promise.resolve(null);
        Object.assign(row, patch);
        this.assertSingleDefault(userId);
        return Promise.resolve({ ...row });
      },
      remove: (id: string) => {
        const before = this.store.addresses.length;
        this.store.addresses = this.store.addresses.filter(
          (a) => !(a.id === id && a.userId === userId),
        );
        return Promise.resolve(this.store.addresses.length < before);
      },
      clearDefaults: (exceptId?: string) => {
        for (const a of this.store.addresses) {
          if (a.userId === userId && a.id !== exceptId) a.isDefault = false;
        }
        return Promise.resolve();
      },
    };
  }
}

export class InMemoryFamilyMembersRepository implements FamilyMembersRepository {
  constructor(private readonly store: InMemoryIdentityStore) {}

  list(userId: string): Promise<FamilyMemberRecord[]> {
    return Promise.resolve(
      this.store.familyMembers
        .filter((m) => m.userId === userId)
        .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())
        .map((m) => ({ ...m })),
    );
  }

  transaction<T>(userId: string, fn: (tx: FamilyMembersTx) => Promise<T>): Promise<T> {
    return withRollback(
      () => {
        const saved = this.store.familyMembers.map((m) => ({ ...m }));
        return () => {
          this.store.familyMembers = saved;
        };
      },
      () =>
        fn({
          list: () => this.list(userId),
          insert: (data: NewFamilyMember) => {
            const row: FamilyMemberRecord = {
              ...data,
              id: randomUUID(),
              userId,
              createdAt: this.store.now(),
            };
            this.store.familyMembers.push(row);
            return Promise.resolve({ ...row });
          },
        }),
    );
  }

  update(userId: string, id: string, patch: FamilyMemberPatch): Promise<FamilyMemberRecord | null> {
    const row = this.store.familyMembers.find((m) => m.id === id && m.userId === userId);
    if (!row) return Promise.resolve(null);
    Object.assign(row, patch);
    return Promise.resolve({ ...row });
  }

  remove(userId: string, id: string): Promise<boolean> {
    const before = this.store.familyMembers.length;
    this.store.familyMembers = this.store.familyMembers.filter(
      (m) => !(m.id === id && m.userId === userId),
    );
    return Promise.resolve(this.store.familyMembers.length < before);
  }
}

export class InMemoryAuditRepository implements AuditRepository {
  constructor(private readonly store: InMemoryIdentityStore) {}

  insert(entry: AuditEntry): Promise<void> {
    if (this.store.auditFault) return Promise.reject(this.store.auditFault);
    this.store.audit.push(structuredClone(entry));
    return Promise.resolve();
  }
}

export function createInMemoryIdentity() {
  const store = new InMemoryIdentityStore();
  return {
    store,
    users: new InMemoryUsersRepository(store),
    addresses: new InMemoryAddressesRepository(store),
    familyMembers: new InMemoryFamilyMembersRepository(store),
    audit: new InMemoryAuditRepository(store),
  };
}
