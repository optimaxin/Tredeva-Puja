import { randomUUID } from 'node:crypto';
import type { CreateAddressInput } from './dto/schemas.js';
import { createAddressSchema } from './dto/schemas.js';
import { AddressesService } from './addresses.service.js';
import { createInMemoryIdentity } from './testing/in-memory.js';
import { createTestCrypto } from './testing/test-crypto.js';

function setup() {
  const mem = createInMemoryIdentity();
  const service = new AddressesService(mem.addresses, createTestCrypto());
  const alice = mem.users.seedUser('alice').id;
  const bob = mem.users.seedUser('bob').id;
  return { mem, service, alice, bob };
}

const addr = (over: Partial<CreateAddressInput> = {}): CreateAddressInput =>
  createAddressSchema.parse({
    label: 'Home',
    line1: '12 MG Road',
    city: 'Pune',
    state: 'Maharashtra',
    pincode: '411001',
    ...over,
  });

const codeOf = async (p: Promise<unknown>) => {
  try {
    await p;
  } catch (e) {
    const ex = e as { getStatus(): number; getResponse(): { code: string } };
    return { status: ex.getStatus(), code: ex.getResponse().code };
  }
  throw new Error('expected rejection');
};

describe('AddressesService', () => {
  it('encrypts line1/line2/landmark at rest and returns plaintext to the owner', async () => {
    const { mem, service, alice } = setup();
    const created = await service.create(
      alice,
      addr({ line2: 'Flat 4', landmark: 'Near temple', latitude: 18.5, longitude: 73.8 }),
    );
    expect(created).toMatchObject({
      line1: '12 MG Road',
      line2: 'Flat 4',
      landmark: 'Near temple',
      latitude: 18.5,
      longitude: 73.8,
      isDefault: true,
    });
    const stored = mem.store.addresses[0]!;
    for (const value of [stored.line1Enc, stored.line2Enc, stored.landmarkEnc]) {
      expect(value).toMatch(/^v1:/);
    }
    expect(JSON.stringify(stored)).not.toContain('MG Road');
    expect(JSON.stringify(stored)).not.toContain('Near temple');
  });

  it('makes the first address the default even if isDefault is false', async () => {
    const { service, alice } = setup();
    expect((await service.create(alice, addr({ isDefault: false }))).isDefault).toBe(true);
    expect((await service.create(alice, addr({ label: 'Office' }))).isDefault).toBe(false);
  });

  it('creating with isDefault: true moves the default', async () => {
    const { service, alice } = setup();
    const first = await service.create(alice, addr());
    const second = await service.create(alice, addr({ label: 'Office', isDefault: true }));
    const { items } = await service.list(alice);
    expect(items.find((a) => a.id === first.id)?.isDefault).toBe(false);
    expect(items.find((a) => a.id === second.id)?.isDefault).toBe(true);
    expect(items.filter((a) => a.isDefault)).toHaveLength(1);
  });

  it('enforces the 20 address limit with 409 ADDRESS_LIMIT', async () => {
    const { service, alice, bob } = setup();
    for (let i = 0; i < 20; i++) await service.create(alice, addr({ label: `A${i}` }));
    expect(await codeOf(service.create(alice, addr()))).toEqual({
      status: 409,
      code: 'ADDRESS_LIMIT',
    });
    // Limits are per user.
    await expect(service.create(bob, addr())).resolves.toBeDefined();
  });

  it('PATCH isDefault: true unsets the others', async () => {
    const { service, alice } = setup();
    const a = await service.create(alice, addr());
    const b = await service.create(alice, addr({ label: 'Office' }));
    const updated = await service.update(alice, b.id, { isDefault: true });
    expect(updated.isDefault).toBe(true);
    const { items } = await service.list(alice);
    expect(items.find((x) => x.id === a.id)?.isDefault).toBe(false);
    expect(items.filter((x) => x.isDefault)).toHaveLength(1);
  });

  it('PATCH isDefault: false on the current default is ignored (a default always exists)', async () => {
    const { service, alice } = setup();
    const a = await service.create(alice, addr());
    expect((await service.update(alice, a.id, { isDefault: false })).isDefault).toBe(true);
  });

  it('PATCH updates only the given fields, re-encrypting PII and clearing line2 with null', async () => {
    const { service, alice } = setup();
    const a = await service.create(alice, addr({ line2: 'Flat 4' }));
    const updated = await service.update(alice, a.id, {
      line1: '99 New Street',
      line2: null,
      latitude: 12.9,
      longitude: 77.6,
    });
    expect(updated).toMatchObject({
      label: 'Home',
      line1: '99 New Street',
      line2: null,
      latitude: 12.9,
      longitude: 77.6,
    });
    const cleared = await service.update(alice, a.id, { latitude: null, longitude: null });
    expect(cleared).toMatchObject({ latitude: null, longitude: null });
  });

  it("returns ADDRESS_NOT_FOUND (404) for another user's address, on update and delete", async () => {
    const { mem, service, alice, bob } = setup();
    const a = await service.create(alice, addr());
    expect(await codeOf(service.update(bob, a.id, { label: 'Hacked' }))).toEqual({
      status: 404,
      code: 'ADDRESS_NOT_FOUND',
    });
    expect(await codeOf(service.remove(bob, a.id))).toEqual({
      status: 404,
      code: 'ADDRESS_NOT_FOUND',
    });
    expect(await codeOf(service.update(alice, randomUUID(), { label: 'x' }))).toEqual({
      status: 404,
      code: 'ADDRESS_NOT_FOUND',
    });
    expect(mem.store.addresses[0]?.label).toBe('Home');
    expect(await service.list(bob)).toEqual({ items: [] });
  });

  it('deleting the default promotes the oldest remaining address', async () => {
    const { service, alice } = setup();
    const a = await service.create(alice, addr({ label: 'A' }));
    const b = await service.create(alice, addr({ label: 'B' }));
    const c = await service.create(alice, addr({ label: 'C', isDefault: true }));
    await service.remove(alice, c.id);
    const { items } = await service.list(alice);
    expect(items.map((x) => [x.label, x.isDefault])).toEqual([
      ['A', true],
      ['B', false],
    ]);
    expect(items.find((x) => x.id === a.id)?.isDefault).toBe(true);
    expect(b.isDefault).toBe(false);
  });

  it('deleting a non-default keeps the default; deleting the last address leaves none', async () => {
    const { service, alice } = setup();
    const a = await service.create(alice, addr());
    const b = await service.create(alice, addr({ label: 'B' }));
    await service.remove(alice, b.id);
    expect((await service.list(alice)).items).toMatchObject([{ id: a.id, isDefault: true }]);
    await service.remove(alice, a.id);
    expect((await service.list(alice)).items).toEqual([]);
  });

  it('rolls back the transaction when something fails midway', async () => {
    const { mem, service, alice } = setup();
    const a = await service.create(alice, addr());
    // Simulate a constraint failure after the defaults were cleared.
    vi.spyOn(mem.addresses, 'transaction').mockImplementationOnce(async (userId, fn) => {
      const original = mem.addresses.transaction.bind(mem.addresses);
      vi.restoreAllMocks();
      return original(userId, async (tx) => {
        const wrapped = { ...tx, insert: () => Promise.reject(new Error('boom')) };
        return fn(wrapped);
      });
    });
    await expect(service.create(alice, addr({ label: 'B', isDefault: true }))).rejects.toThrow(
      'boom',
    );
    expect((await service.list(alice)).items).toMatchObject([{ id: a.id, isDefault: true }]);
  });
});
