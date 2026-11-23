import { Injectable } from '@nestjs/common';
import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import { DbService } from '../../../db/db.module.js';
import { ROLES, type Role } from '../../../db/schema/enums.js';
import type { Permission } from '../../../db/schema/permissions.js';
import { adminAuditLog } from '../../../db/schema/admin-audit-log.js';
import { staffPermissions } from '../../../db/schema/staff.js';
import { userRoles, users } from '../../../db/schema/users.js';
import { redactPii } from '../../admin/pii-mask.js';
import type { UserRecord } from '../../users/repositories/records.js';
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

type Tx = Parameters<Parameters<DbService['client']['transaction']>[0]>[0];

const userColumns = {
  id: users.id,
  firebaseUid: users.firebaseUid,
  displayName: users.displayName,
  emailEnc: users.emailEnc,
  emailHash: users.emailHash,
  phoneEnc: users.phoneEnc,
  phoneHash: users.phoneHash,
  photoUrl: users.photoUrl,
  locale: users.locale,
  phoneVerifiedAt: users.phoneVerifiedAt,
  mustChangePassword: users.mustChangePassword,
  passwordBaselineAt: users.passwordBaselineAt,
  createdAt: users.createdAt,
};

const sortRoles = (roles: Role[]): Role[] =>
  [...roles].sort((a, b) => ROLES.indexOf(a) - ROLES.indexOf(b));

const ISO_US = `YYYY-MM-DD"T"HH24:MI:SS.US"Z"`;

@Injectable()
export class DrizzleStaffRepository implements StaffRepository {
  constructor(private readonly dbService: DbService) {}

  private get db() {
    return this.dbService.client;
  }

  async list({ after, limit }: StaffListQuery): Promise<StaffRecord[]> {
    const rows = await this.db
      .select({
        ...userColumns,
        since: userRoles.createdAt,
        cursorTs: sql<string>`to_char(${userRoles.createdAt} at time zone 'UTC', ${sql.raw(`'${ISO_US}'`)})`,
      })
      .from(userRoles)
      .innerJoin(users, eq(users.id, userRoles.userId))
      .where(
        and(
          eq(userRoles.role, 'staff'),
          after
            ? sql`(${userRoles.createdAt}, ${users.id}) < (${after.ts}::timestamptz, ${after.id}::uuid)`
            : undefined,
        ),
      )
      .orderBy(desc(userRoles.createdAt), desc(users.id))
      .limit(limit);
    if (rows.length === 0) return [];
    const perms = await this.db
      .select({
        userId: staffPermissions.userId,
        permission: staffPermissions.permission,
        createdAt: staffPermissions.createdAt,
      })
      .from(staffPermissions)
      .where(
        inArray(
          staffPermissions.userId,
          rows.map((r) => r.id),
        ),
      );
    return rows.map(({ since, cursorTs, ...user }) => {
      const mine = perms.filter((p) => p.userId === user.id);
      return this.record(user, since, cursorTs, mine);
    });
  }

  async find(userId: string): Promise<StaffRecord | null> {
    return this.readStaff(this.db, userId);
  }

  async addAudited(input: AddStaffInput): Promise<AddStaffResult> {
    return this.db.transaction(async (tx) => {
      if (!(await this.lockUser(tx, input.targetId)))
        return { ok: false, reason: 'user_not_found' };
      const before = await this.stateOf(tx, input.targetId);
      if (before.roles.some((r) => FULL_ACCESS_ROLES.includes(r))) {
        return { ok: false, reason: 'already_admin' };
      }
      if (before.roles.includes('staff')) return { ok: false, reason: 'already_staff' };
      await tx
        .insert(userRoles)
        .values({ userId: input.targetId, role: 'staff', grantedBy: input.actorId });
      if (input.permissions.length > 0) {
        await tx.insert(staffPermissions).values(
          input.permissions.map((permission) => ({
            userId: input.targetId,
            permission,
            grantedBy: input.actorId,
          })),
        );
      }
      const after = await this.stateOf(tx, input.targetId);
      await this.insertAudit(tx, input.actorId, input.audit, before, after);
      const staff = await this.readStaff(tx, input.targetId);
      if (!staff) throw new Error('staff row missing after insert');
      return { ok: true, staff, roles: after.roles };
    });
  }

  async setPermissionsAudited(input: SetPermissionsInput): Promise<SetPermissionsResult> {
    return this.db.transaction(async (tx) => {
      if (!(await this.lockUser(tx, input.targetId))) return { ok: false, reason: 'not_staff' };
      const before = await this.stateOf(tx, input.targetId);
      if (!before.roles.includes('staff')) return { ok: false, reason: 'not_staff' };
      const wanted = new Set<Permission>(input.permissions);
      const have = new Set<Permission>(before.permissions);
      const removed = [...have].filter((p) => !wanted.has(p));
      const added = [...wanted].filter((p) => !have.has(p));
      if (removed.length > 0) {
        await tx
          .delete(staffPermissions)
          .where(
            and(
              eq(staffPermissions.userId, input.targetId),
              inArray(staffPermissions.permission, removed),
            ),
          );
      }
      if (added.length > 0) {
        await tx.insert(staffPermissions).values(
          added.map((permission) => ({
            userId: input.targetId,
            permission,
            grantedBy: input.actorId,
          })),
        );
      }
      const after = await this.stateOf(tx, input.targetId);
      await this.insertAudit(tx, input.actorId, input.audit, before, after);
      const staff = await this.readStaff(tx, input.targetId);
      if (!staff) throw new Error('staff row missing after update');
      return { ok: true, staff };
    });
  }

  async removeAudited(input: RemoveStaffInput): Promise<RemoveStaffResult> {
    return this.db.transaction(async (tx) => {
      if (!(await this.lockUser(tx, input.targetId))) return { ok: false, reason: 'not_staff' };
      const before = await this.stateOf(tx, input.targetId);
      if (!before.roles.includes('staff')) return { ok: false, reason: 'not_staff' };
      await tx.delete(staffPermissions).where(eq(staffPermissions.userId, input.targetId));
      await tx
        .delete(userRoles)
        .where(and(eq(userRoles.userId, input.targetId), eq(userRoles.role, 'staff')));
      const after = await this.stateOf(tx, input.targetId);
      await this.insertAudit(tx, input.actorId, input.audit, before, after);
      return { ok: true, roles: after.roles };
    });
  }

  // ------------------------------------------------------------------ helpers

  /** FOR UPDATE on the user row serialises concurrent changes to the same person. */
  private async lockUser(tx: Tx, userId: string): Promise<boolean> {
    const locked = await tx
      .select({ id: users.id })
      .from(users)
      .where(eq(users.id, userId))
      .for('update');
    return locked.length > 0;
  }

  private async stateOf(tx: Tx, userId: string): Promise<StaffState> {
    const roles = await tx
      .select({ role: userRoles.role })
      .from(userRoles)
      .where(eq(userRoles.userId, userId));
    const perms = await tx
      .select({ permission: staffPermissions.permission })
      .from(staffPermissions)
      .where(eq(staffPermissions.userId, userId));
    return {
      roles: sortRoles(roles.map((r) => r.role)),
      permissions: sortPermissions(perms.map((p) => p.permission)),
    };
  }

  private async readStaff(
    runner: Pick<Tx, 'select'> | DbService['client'],
    userId: string,
  ): Promise<StaffRecord | null> {
    const [row] = await runner
      .select({
        ...userColumns,
        since: userRoles.createdAt,
        cursorTs: sql<string>`to_char(${userRoles.createdAt} at time zone 'UTC', ${sql.raw(`'${ISO_US}'`)})`,
      })
      .from(userRoles)
      .innerJoin(users, eq(users.id, userRoles.userId))
      .where(and(eq(userRoles.userId, userId), eq(userRoles.role, 'staff')));
    if (!row) return null;
    const perms = await runner
      .select({
        userId: staffPermissions.userId,
        permission: staffPermissions.permission,
        createdAt: staffPermissions.createdAt,
      })
      .from(staffPermissions)
      .where(eq(staffPermissions.userId, userId));
    const { since, cursorTs, ...user } = row;
    return this.record(user, since, cursorTs, perms);
  }

  private record(
    user: UserRecord,
    since: Date,
    cursorTs: string,
    perms: Array<{ permission: Permission; createdAt: Date }>,
  ): StaffRecord {
    const latest = perms.reduce((max, p) => (p.createdAt > max ? p.createdAt : max), since);
    return {
      user,
      permissions: sortPermissions(perms.map((p) => p.permission)),
      cursorTs,
      createdAt: since,
      updatedAt: latest,
    };
  }

  private async insertAudit(
    tx: Tx,
    actorId: string,
    audit: StaffChangeAudit,
    before: StaffState,
    after: StaffState,
  ): Promise<void> {
    const snapshot = audit.snapshot({ before, after });
    await tx.insert(adminAuditLog).values({
      actorUserId: actorId,
      action: audit.action,
      targetType: audit.targetType,
      targetId: audit.targetId,
      before: redactPii(snapshot.before),
      after: redactPii(snapshot.after),
      requestId: audit.requestId,
      ip: audit.ip,
    });
  }
}
