import type { Role } from '../../../db/schema/enums.js';
import type { Permission } from '../../../db/schema/permissions.js';
import type { UserRecord } from '../../users/repositories/records.js';

export const STAFF_REPOSITORY = Symbol('STAFF_REPOSITORY');

export interface StaffRecord {
  user: UserRecord;
  /** The ticked permissions, in catalogue order. */
  permissions: Permission[];
  /** When the staff role was granted (full-precision ISO string; goes into the page cursor). */
  cursorTs: string;
  createdAt: Date;
  /** Latest of the role grant and the newest permission row. */
  updatedAt: Date;
}

export interface StaffListQuery {
  /** Keyset position: rows strictly after (staff-role created_at desc, user id desc). */
  after?: { ts: string; id: string };
  limit: number;
}

/** What the audit row snapshots; read INSIDE the transaction so `before` is accurate. */
export interface StaffState {
  roles: Role[];
  permissions: Permission[];
}

export interface StaffChangeAudit {
  action: string;
  targetType: string;
  targetId: string;
  requestId: string | null;
  ip: string | null;
  /** Builds the (not yet redacted) before/after snapshots. */
  snapshot(states: { before: StaffState; after: StaffState }): { before: unknown; after: unknown };
}

export interface AddStaffInput {
  targetId: string;
  permissions: Permission[];
  actorId: string;
  audit: StaffChangeAudit;
}

export type AddStaffResult =
  | { ok: true; staff: StaffRecord; roles: Role[] }
  | { ok: false; reason: 'user_not_found' | 'already_staff' | 'already_admin' };

export interface SetPermissionsInput {
  targetId: string;
  permissions: Permission[];
  actorId: string;
  audit: StaffChangeAudit;
}

export type SetPermissionsResult =
  { ok: true; staff: StaffRecord } | { ok: false; reason: 'not_staff' };

export interface RemoveStaffInput {
  targetId: string;
  actorId: string;
  audit: StaffChangeAudit;
}

export type RemoveStaffResult = { ok: true; roles: Role[] } | { ok: false; reason: 'not_staff' };

/**
 * Staff membership and permissions. Every mutation commits its admin_audit_log row in the SAME
 * transaction (both or neither) and locks the target user row so concurrent changes serialise.
 */
export interface StaffRepository {
  /** Newest staff first. Returns up to `limit` rows. */
  list(query: StaffListQuery): Promise<StaffRecord[]>;
  find(userId: string): Promise<StaffRecord | null>;
  /** Grants the `staff` role plus the permission set. Refuses admins / super_admins and existing staff. */
  addAudited(input: AddStaffInput): Promise<AddStaffResult>;
  /** Replaces the whole permission set (diffed, so unchanged rows keep their timestamps). */
  setPermissionsAudited(input: SetPermissionsInput): Promise<SetPermissionsResult>;
  /** Removes the `staff` role and every permission row. */
  removeAudited(input: RemoveStaffInput): Promise<RemoveStaffResult>;
}
