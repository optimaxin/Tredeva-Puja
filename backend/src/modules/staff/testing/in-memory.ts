import { ROLES, type Role } from '../../../db/schema/enums.js';
import type { Permission } from '../../../db/schema/permissions.js';
import { redactPii } from '../../admin/pii-mask.js';
import type { InMemoryIdentityStore } from '../../users/testing/in-memory.js';
import { FULL_ACCESS_ROLES, sortPermissions } from '../permissions.js';
import type {
  AddStaffInput,
  AddStaffResult,
  RemoveStaffInput,
  RemoveStaffResult,
  SetPermissionsInput,
  SetPermissionsResult,
  StaffChangeAudit,
  StaffListQuery,
  StaffRecord,
  StaffRepository,
  StaffState,
} from '../repositories/staff.repository.js';

const sortRoles = (roles: Role[]): Role[] =>
  [...roles].sort((a, b) => ROLES.indexOf(a) - ROLES.indexOf(b));

/**
 * In-memory staff repository on top of the identity store (roles, permissions, audit). Mutations
 * are all-or-nothing like the Drizzle version: a failing audit insert restores roles and permissions.
 */
export class InMemoryStaffRepository implements StaffRepository {
  constructor(private readonly store: InMemoryIdentityStore) {}

  private staffRoleRow(userId: string) {
    return this.store.roles.find((r) => r.userId === userId && r.role === 'staff');
  }

  private rolesOf(userId: string): Role[] {
    return sortRoles(this.store.roles.filter((r) => r.userId === userId).map((r) => r.role));
  }

  private stateOf(userId: string): StaffState {
    return {
      roles: this.rolesOf(userId),
      permissions: sortPermissions(
        this.store.permissions.filter((p) => p.userId === userId).map((p) => p.permission),
      ),
    };
  }

  private record(userId: string): StaffRecord | null {
    const user = this.store.users.find((u) => u.id === userId);
    const role = this.staffRoleRow(userId);
    if (!user || !role) return null;
    // The in-memory role rows carry no timestamp: use the user's createdAt as the grant time.
    const since = role.createdAt ?? user.createdAt;
    const mine = this.store.permissions.filter((p) => p.userId === userId);
    const latest = mine.reduce((max, p) => (p.createdAt > max ? p.createdAt : max), since);
    return {
      user: { ...user },
      permissions: sortPermissions(mine.map((p) => p.permission)),
      cursorTs: since.toISOString(),
      createdAt: since,
      updatedAt: latest,
    };
  }

  list({ after, limit }: StaffListQuery): Promise<StaffRecord[]> {
    const rows = this.store.roles
      .filter((r) => r.role === 'staff')
      .map((r) => this.record(r.userId))
      .filter((r): r is StaffRecord => r !== null)
      .sort((a, b) =>
        a.cursorTs === b.cursorTs
          ? b.user.id.localeCompare(a.user.id)
          : b.cursorTs.localeCompare(a.cursorTs),
      )
      .filter(
        (r) =>
          !after ||
          r.cursorTs < after.ts ||
          (r.cursorTs === after.ts && r.user.id.localeCompare(after.id) < 0),
      );
    return Promise.resolve(rows.slice(0, limit));
  }

  find(userId: string): Promise<StaffRecord | null> {
    return Promise.resolve(this.record(userId));
  }

  private transact<T>(fn: () => T): Promise<T> {
    const savedRoles = this.store.roles.map((r) => ({ ...r }));
    const savedPerms = this.store.permissions.map((p) => ({ ...p }));
    const savedAudit = this.store.audit.length;
    try {
      return Promise.resolve(fn());
    } catch (err) {
      this.store.roles = savedRoles;
      this.store.permissions = savedPerms;
      this.store.audit.length = savedAudit;
      return Promise.reject(err instanceof Error ? err : new Error(String(err)));
    }
  }

  private writeAudit(
    actorId: string,
    audit: StaffChangeAudit,
    before: StaffState,
    after: StaffState,
  ): void {
    const snapshot = audit.snapshot({ before, after });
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
  }

  addAudited(input: AddStaffInput): Promise<AddStaffResult> {
    return this.transact<AddStaffResult>(() => {
      if (!this.store.users.some((u) => u.id === input.targetId)) {
        return { ok: false, reason: 'user_not_found' };
      }
      const before = this.stateOf(input.targetId);
      if (before.roles.some((r) => FULL_ACCESS_ROLES.includes(r))) {
        return { ok: false, reason: 'already_admin' };
      }
      if (before.roles.includes('staff')) return { ok: false, reason: 'already_staff' };
      this.store.roles.push({
        userId: input.targetId,
        role: 'staff',
        grantedBy: input.actorId,
        createdAt: this.store.now(),
      });
      for (const permission of input.permissions) {
        this.store.permissions.push({
          userId: input.targetId,
          permission,
          grantedBy: input.actorId,
          createdAt: this.store.now(),
        });
      }
      this.writeAudit(input.actorId, input.audit, before, this.stateOf(input.targetId));
      const staff = this.record(input.targetId);
      if (!staff) throw new Error('staff row missing after insert');
      return { ok: true, staff, roles: this.rolesOf(input.targetId) };
    });
  }

  setPermissionsAudited(input: SetPermissionsInput): Promise<SetPermissionsResult> {
    return this.transact<SetPermissionsResult>(() => {
      const before = this.stateOf(input.targetId);
      if (!before.roles.includes('staff')) return { ok: false, reason: 'not_staff' };
      const wanted = new Set<Permission>(input.permissions);
      this.store.permissions = this.store.permissions.filter(
        (p) => p.userId !== input.targetId || wanted.has(p.permission),
      );
      const have = new Set(before.permissions);
      for (const permission of wanted) {
        if (!have.has(permission)) {
          this.store.permissions.push({
            userId: input.targetId,
            permission,
            grantedBy: input.actorId,
            createdAt: this.store.now(),
          });
        }
      }
      this.writeAudit(input.actorId, input.audit, before, this.stateOf(input.targetId));
      const staff = this.record(input.targetId);
      if (!staff) throw new Error('staff row missing after update');
      return { ok: true, staff };
    });
  }

  removeAudited(input: RemoveStaffInput): Promise<RemoveStaffResult> {
    return this.transact<RemoveStaffResult>(() => {
      const before = this.stateOf(input.targetId);
      if (!before.roles.includes('staff')) return { ok: false, reason: 'not_staff' };
      this.store.permissions = this.store.permissions.filter((p) => p.userId !== input.targetId);
      this.store.roles = this.store.roles.filter(
        (r) => !(r.userId === input.targetId && r.role === 'staff'),
      );
      const after = this.stateOf(input.targetId);
      this.writeAudit(input.actorId, input.audit, before, after);
      return { ok: true, roles: after.roles };
    });
  }
}
