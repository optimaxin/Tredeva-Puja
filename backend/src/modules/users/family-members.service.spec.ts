import { randomUUID } from 'node:crypto';
import { createFamilyMemberSchema } from './dto/schemas.js';
import { FamilyMembersService } from './family-members.service.js';
import { createInMemoryIdentity } from './testing/in-memory.js';

function setup() {
  const mem = createInMemoryIdentity();
  const service = new FamilyMembersService(mem.familyMembers);
  return {
    mem,
    service,
    alice: mem.users.seedUser('alice').id,
    bob: mem.users.seedUser('bob').id,
  };
}

const member = (name = 'Ram') =>
  createFamilyMemberSchema.parse({ name, relation: 'father', gotra: 'Kashyap' });

describe('FamilyMembersService', () => {
  it('creates, lists, updates and deletes', async () => {
    const { service, alice } = setup();
    const created = await service.create(alice, member());
    expect(created).toMatchObject({
      name: 'Ram',
      relation: 'father',
      gotra: 'Kashyap',
      dateOfBirth: null,
      nakshatra: null,
    });
    const updated = await service.update(alice, created.id, {
      dateOfBirth: '1960-05-01',
      nakshatra: 'Rohini',
    });
    expect(updated).toMatchObject({ name: 'Ram', dateOfBirth: '1960-05-01', nakshatra: 'Rohini' });
    expect((await service.list(alice)).items).toHaveLength(1);
    await service.remove(alice, created.id);
    expect((await service.list(alice)).items).toEqual([]);
  });

  it('enforces the 30 member limit with 409 FAMILY_MEMBER_LIMIT, per user', async () => {
    const { service, alice, bob } = setup();
    for (let i = 0; i < 30; i++) await service.create(alice, member(`M${i}`));
    await expect(service.create(alice, member())).rejects.toMatchObject({ status: 409 });
    await expect(service.create(bob, member())).resolves.toBeDefined();
    expect((await service.list(alice)).items).toHaveLength(30);
  });

  it("returns FAMILY_MEMBER_NOT_FOUND (404) for another user's or unknown ids", async () => {
    const { service, alice, bob } = setup();
    const created = await service.create(alice, member());
    for (const op of [
      () => service.update(bob, created.id, { name: 'x' }),
      () => service.remove(bob, created.id),
      () => service.update(alice, randomUUID(), { name: 'x' }),
      () => service.remove(alice, randomUUID()),
    ]) {
      await op().then(
        () => expect.unreachable(),
        (e: { getStatus(): number; getResponse(): { code: string } }) => {
          expect(e.getStatus()).toBe(404);
          expect(e.getResponse().code).toBe('FAMILY_MEMBER_NOT_FOUND');
        },
      );
    }
    expect((await service.list(alice)).items[0]?.name).toBe('Ram');
  });
});
