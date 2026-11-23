import { Injectable } from '@nestjs/common';
import { and, desc, eq, exists, inArray, sql } from 'drizzle-orm';
import { DbService } from '../../../db/db.module.js';
import { ROLES, type Locale, type Role } from '../../../db/schema/enums.js';
import { userRoles, users } from '../../../db/schema/users.js';
import { adminAuditLog } from '../../../db/schema/admin-audit-log.js';
import type { AuthUser } from '../../auth/auth.types.js';
import { redactPii } from '../../admin/pii-mask.js';
import type { UserRecord } from '../repositories/records.js';
import type {
  ChangeRoleAuditedInput,
  SessionUpsert,
  UserListQuery,
  UserListRow,
  UsersRepository,
} from '../repositories/users.repository.js';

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
  createdAt: users.createdAt,
};

const sortRoles = (roles: Role[]): Role[] =>
  [...roles].sort((a, b) => ROLES.indexOf(a) - ROLES.indexOf(b));

@Injectable()
export class DrizzleUsersRepository implements UsersRepository {
  constructor(private readonly dbService: DbService) {}

  private get db() {
    return this.dbService.client;
  }

  async upsertFromSession(input: SessionUpsert): Promise<{ user: UserRecord; created: boolean }> {
    return this.db.transaction(async (tx) => {
      const refreshed = {
        ...(input.emailEnc !== undefined && { emailEnc: input.emailEnc }),
        ...(input.emailHash !== undefined && { emailHash: input.emailHash }),
        ...(input.phoneEnc !== undefined && { phoneEnc: input.phoneEnc }),
        ...(input.phoneHash !== undefined && { phoneHash: input.phoneHash }),
        ...(input.photoUrl !== undefined && { photoUrl: input.photoUrl }),
      };
      const [row] = await tx
        .insert(users)
        .values({
          firebaseUid: input.firebaseUid,
          displayName: input.displayName,
          ...refreshed,
        })
        .onConflictDoUpdate({
          target: users.firebaseUid,
          // An empty SET is invalid SQL; re-assigning the key is a harmless no-op that still RETURNs the row.
          set: Object.keys(refreshed).length > 0 ? refreshed : { firebaseUid: input.firebaseUid },
        })
        // xmax = 0 only for freshly inserted rows (not for the ON CONFLICT update path).
        .returning({ ...userColumns, inserted: sql<boolean>`(xmax = 0)` });
      if (!row) throw new Error('users upsert returned no row');
      await tx.insert(userRoles).values({ userId: row.id, role: 'customer' }).onConflictDoNothing();
      const { inserted, ...user } = row;
      return { user, created: inserted };
    });
  }

  async findById(id: string): Promise<UserRecord | null> {
    const [row] = await this.db.select(userColumns).from(users).where(eq(users.id, id)).limit(1);
    return row ?? null;
  }

  async update(
    id: string,
    patch: { displayName?: string; locale?: Locale },
  ): Promise<UserRecord | null> {
    if (patch.displayName === undefined && patch.locale === undefined) return this.findById(id);
    const [row] = await this.db
      .update(users)
      .set({
        ...(patch.displayName !== undefined && { displayName: patch.displayName }),
        ...(patch.locale !== undefined && { locale: patch.locale }),
      })
      .where(eq(users.id, id))
      .returning(userColumns);
    return row ?? null;
  }

  async list({ after, limit, role }: UserListQuery): Promise<UserListRow[]> {
    const rows = await this.db
      .select({
        ...userColumns,
        cursorTs: sql<string>`to_char(${users.createdAt} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`,
      })
      .from(users)
      .where(
        and(
          role
            ? exists(
                this.db
                  .select({ one: sql`1` })
                  .from(userRoles)
                  .where(and(eq(userRoles.userId, users.id), eq(userRoles.role, role))),
              )
            : undefined,
          after
            ? sql`(${users.createdAt}, ${users.id}) < (${after.ts}::timestamptz, ${after.id}::uuid)`
            : undefined,
        ),
      )
      .orderBy(desc(users.createdAt), desc(users.id))
      .limit(limit);
    return rows.map(({ cursorTs, ...user }) => ({ user, cursorTs }));
  }

  async findAuthUser(firebaseUid: string): Promise<AuthUser | null> {
    const rows = await this.db
      .select({ id: users.id, firebaseUid: users.firebaseUid, role: userRoles.role })
      .from(users)
      .leftJoin(userRoles, eq(userRoles.userId, users.id))
      .where(eq(users.firebaseUid, firebaseUid));
    const first = rows[0];
    if (!first) return null;
    const roles = rows.flatMap((r) => (r.role ? [r.role] : []));
    return { id: first.id, firebaseUid: first.firebaseUid, roles: sortRoles(roles) };
  }

  async getRoles(userId: string): Promise<Role[]> {
    const rows = await this.db
      .select({ role: userRoles.role })
      .from(userRoles)
      .where(eq(userRoles.userId, userId));
    return sortRoles(rows.map((r) => r.role));
  }

  async getRolesForUsers(userIds: string[]): Promise<Map<string, Role[]>> {
    const result = new Map<string, Role[]>(userIds.map((id) => [id, []]));
    if (userIds.length === 0) return result;
    const rows = await this.db
      .select({ userId: userRoles.userId, role: userRoles.role })
      .from(userRoles)
      .where(inArray(userRoles.userId, userIds));
    for (const row of rows) result.get(row.userId)?.push(row.role);
    for (const [id, roles] of result) result.set(id, sortRoles(roles));
    return result;
  }

  async grantRole(userId: string, role: Role, grantedBy: string): Promise<boolean> {
    const rows = await this.db
      .insert(userRoles)
      .values({ userId, role, grantedBy })
      .onConflictDoNothing()
      .returning({ role: userRoles.role });
    return rows.length > 0;
  }

  async revokeRole(userId: string, role: Role): Promise<boolean> {
    const rows = await this.db
      .delete(userRoles)
      .where(and(eq(userRoles.userId, userId), eq(userRoles.role, role)))
      .returning({ role: userRoles.role });
    return rows.length > 0;
  }

  async changeRoleAudited({
    targetId,
    role,
    change,
    actorId,
    audit,
  }: ChangeRoleAuditedInput): Promise<{ before: Role[]; roles: Role[] } | null> {
    return this.db.transaction(async (tx) => {
      const locked = await tx
        .select({ id: users.id })
        .from(users)
        .where(eq(users.id, targetId))
        .for('update');
      if (locked.length === 0) return null;
      const rolesOf = async (): Promise<Role[]> =>
        sortRoles(
          (
            await tx
              .select({ role: userRoles.role })
              .from(userRoles)
              .where(eq(userRoles.userId, targetId))
          ).map((r) => r.role),
        );
      const before = await rolesOf();
      if (change === 'grant') {
        await tx
          .insert(userRoles)
          .values({ userId: targetId, role, grantedBy: actorId })
          .onConflictDoNothing();
      } else {
        await tx
          .delete(userRoles)
          .where(and(eq(userRoles.userId, targetId), eq(userRoles.role, role)));
      }
      const roles = await rolesOf();
      const snapshot = audit.snapshot({ before, after: roles });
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
      return { before, roles };
    });
  }
}
