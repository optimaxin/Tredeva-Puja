import type { FamilyMemberPatch, FamilyMemberRecord, NewFamilyMember } from './records.js';

export const FAMILY_MEMBERS_REPOSITORY = Symbol('FAMILY_MEMBERS_REPOSITORY');

export interface FamilyMembersTx {
  list(): Promise<FamilyMemberRecord[]>;
  insert(data: NewFamilyMember): Promise<FamilyMemberRecord>;
}

export interface FamilyMembersRepository {
  list(userId: string): Promise<FamilyMemberRecord[]>;
  /** Locks the user row so the 30-member limit cannot be raced. */
  transaction<T>(userId: string, fn: (tx: FamilyMembersTx) => Promise<T>): Promise<T>;
  /** Ownership is part of the WHERE clause: null for someone else's id. */
  update(userId: string, id: string, patch: FamilyMemberPatch): Promise<FamilyMemberRecord | null>;
  remove(userId: string, id: string): Promise<boolean>;
}
