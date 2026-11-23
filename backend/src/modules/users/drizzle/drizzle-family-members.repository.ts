import { Injectable } from '@nestjs/common';
import { and, asc, eq } from 'drizzle-orm';
import { DbService } from '../../../db/db.module.js';
import { familyMembers } from '../../../db/schema/family-members.js';
import { users } from '../../../db/schema/users.js';
import type {
  FamilyMembersRepository,
  FamilyMembersTx,
} from '../repositories/family-members.repository.js';
import type {
  FamilyMemberPatch,
  FamilyMemberRecord,
  NewFamilyMember,
} from '../repositories/records.js';

const memberColumns = {
  id: familyMembers.id,
  userId: familyMembers.userId,
  name: familyMembers.name,
  relation: familyMembers.relation,
  gotra: familyMembers.gotra,
  dateOfBirth: familyMembers.dateOfBirth,
  nakshatra: familyMembers.nakshatra,
  createdAt: familyMembers.createdAt,
};

@Injectable()
export class DrizzleFamilyMembersRepository implements FamilyMembersRepository {
  constructor(private readonly dbService: DbService) {}

  private get db() {
    return this.dbService.client;
  }

  list(userId: string): Promise<FamilyMemberRecord[]> {
    return this.db
      .select(memberColumns)
      .from(familyMembers)
      .where(eq(familyMembers.userId, userId))
      .orderBy(asc(familyMembers.createdAt), asc(familyMembers.id));
  }

  transaction<T>(userId: string, fn: (tx: FamilyMembersTx) => Promise<T>): Promise<T> {
    return this.db.transaction(async (tx) => {
      await tx.select({ id: users.id }).from(users).where(eq(users.id, userId)).for('update');
      return fn({
        list: () =>
          tx
            .select(memberColumns)
            .from(familyMembers)
            .where(eq(familyMembers.userId, userId))
            .orderBy(asc(familyMembers.createdAt), asc(familyMembers.id)),
        insert: async (data: NewFamilyMember) => {
          const [row] = await tx
            .insert(familyMembers)
            .values({ userId, ...data })
            .returning(memberColumns);
          if (!row) throw new Error('family member insert returned no row');
          return row;
        },
      });
    });
  }

  async update(
    userId: string,
    id: string,
    patch: FamilyMemberPatch,
  ): Promise<FamilyMemberRecord | null> {
    const where = and(eq(familyMembers.id, id), eq(familyMembers.userId, userId));
    if (Object.keys(patch).length === 0) {
      const [existing] = await this.db.select(memberColumns).from(familyMembers).where(where);
      return existing ?? null;
    }
    const [row] = await this.db
      .update(familyMembers)
      .set(patch)
      .where(where)
      .returning(memberColumns);
    return row ?? null;
  }

  async remove(userId: string, id: string): Promise<boolean> {
    const rows = await this.db
      .delete(familyMembers)
      .where(and(eq(familyMembers.id, id), eq(familyMembers.userId, userId)))
      .returning({ id: familyMembers.id });
    return rows.length > 0;
  }
}
