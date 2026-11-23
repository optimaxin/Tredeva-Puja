import { HttpException, HttpStatus, Inject, Injectable } from '@nestjs/common';
import {
  type CreateFamilyMemberInput,
  type FamilyMemberResponse,
  MAX_FAMILY_MEMBERS,
  type UpdateFamilyMemberInput,
} from './dto/schemas.js';
import { toFamilyMemberResponse } from './pii-mappers.js';
import {
  FAMILY_MEMBERS_REPOSITORY,
  type FamilyMembersRepository,
} from './repositories/family-members.repository.js';

const notFound = () =>
  new HttpException(
    { code: 'FAMILY_MEMBER_NOT_FOUND', message: 'Family member not found' },
    HttpStatus.NOT_FOUND,
  );

@Injectable()
export class FamilyMembersService {
  constructor(@Inject(FAMILY_MEMBERS_REPOSITORY) private readonly repo: FamilyMembersRepository) {}

  async list(userId: string): Promise<{ items: FamilyMemberResponse[] }> {
    return { items: (await this.repo.list(userId)).map(toFamilyMemberResponse) };
  }

  async create(userId: string, input: CreateFamilyMemberInput): Promise<FamilyMemberResponse> {
    const created = await this.repo.transaction(userId, async (tx) => {
      if ((await tx.list()).length >= MAX_FAMILY_MEMBERS) {
        throw new HttpException(
          {
            code: 'FAMILY_MEMBER_LIMIT',
            message: `You can save at most ${MAX_FAMILY_MEMBERS} family members`,
          },
          HttpStatus.CONFLICT,
        );
      }
      return tx.insert(input);
    });
    return toFamilyMemberResponse(created);
  }

  async update(
    userId: string,
    id: string,
    input: UpdateFamilyMemberInput,
  ): Promise<FamilyMemberResponse> {
    const row = await this.repo.update(userId, id, input);
    if (!row) throw notFound();
    return toFamilyMemberResponse(row);
  }

  async remove(userId: string, id: string): Promise<void> {
    if (!(await this.repo.remove(userId, id))) throw notFound();
  }
}
