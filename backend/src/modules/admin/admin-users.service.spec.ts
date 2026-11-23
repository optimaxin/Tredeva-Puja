import { randomUUID } from 'node:crypto';
import { PII_FIELDS } from '../../common/crypto/pii-crypto.js';
import type { AuthUser } from '../auth/auth.types.js';
import { ClaimsService } from '../auth/claims.service.js';
import { FakeTokenVerifier } from '../auth/testing/fake-token-verifier.js';
import { createInMemoryIdentity } from '../users/testing/in-memory.js';
import { createTestCrypto } from '../users/testing/test-crypto.js';
import { AdminUsersService } from './admin-users.service.js';

const meta = { requestId: 'req-1', ip: '203.0.113.9' };

function setup() {
  const mem = createInMemoryIdentity();
  const crypto = createTestCrypto();
  const writer = new FakeTokenVerifier();
  const service = new AdminUsersService(mem.users, crypto, new ClaimsService(writer));
  const seed = (uid: string, roles: Parameters<typeof mem.users.seedUser>[1] = ['customer']) =>
    mem.users.seedUser(uid, roles);
  const asActor = (
    u: ReturnType<typeof seed>,
    roles = ['customer'] as AuthUser['roles'],
  ): AuthUser => ({
    id: u.id,
    firebaseUid: u.firebaseUid,
    roles,
    permissions: [],
    phoneVerified: false,
    mustChangePassword: false,
  });
  return { mem, crypto, writer, service, seed, asActor };
}

const failure = async (p: Promise<unknown>) => {
  try {
    await p;
  } catch (e) {
    const ex = e as { getStatus(): number; getResponse(): { code: string; message: string } };
    return {
      status: ex.getStatus(),
      code: ex.getResponse().code,
      message: ex.getResponse().message,
    };
  }
  throw new Error('expected rejection');
};

describe('AdminUsersService role changes', () => {
  it('admin grants pandit, mirrors claims and reports before/after', async () => {
    const { service, seed, asActor, writer } = setup();
    const admin = seed('admin', ['customer', 'admin']);
    const target = seed('target');
    const result = await service.grantRole(
      asActor(admin, ['customer', 'admin']),
      target.id,
      'pandit',
      meta,
    );
    expect(result).toEqual({ before: ['customer'], roles: ['customer', 'pandit'] });
    expect(writer.claimWrites).toEqual([{ firebaseUid: 'target', roles: ['customer', 'pandit'] }]);
  });

  it('granting twice is idempotent', async () => {
    const { service, seed, asActor } = setup();
    const admin = seed('admin', ['customer', 'admin']);
    const target = seed('target');
    const actor = asActor(admin, ['customer', 'admin']);
    await service.grantRole(actor, target.id, 'temple_admin', meta);
    expect((await service.grantRole(actor, target.id, 'temple_admin', meta)).roles).toEqual([
      'customer',
      'temple_admin',
    ]);
  });

  it('an admin cannot grant admin or super_admin; a super_admin can', async () => {
    const { service, seed, asActor } = setup();
    const admin = seed('admin', ['customer', 'admin']);
    const root = seed('root', ['customer', 'super_admin']);
    const target = seed('target');
    for (const role of ['admin', 'super_admin'] as const) {
      expect(
        await failure(service.grantRole(asActor(admin, ['admin']), target.id, role, meta)),
      ).toMatchObject({
        status: 403,
        code: 'FORBIDDEN',
      });
    }
    expect(
      (await service.grantRole(asActor(root, ['super_admin']), target.id, 'admin', meta)).roles,
    ).toContain('admin');
    expect(
      (await service.grantRole(asActor(root, ['super_admin']), target.id, 'super_admin', meta))
        .roles,
    ).toContain('super_admin');
  });

  it('checks privilege before revealing whether the target exists', async () => {
    const { service, seed, asActor } = setup();
    const admin = seed('admin', ['customer', 'admin']);
    expect(
      await failure(service.grantRole(asActor(admin, ['admin']), randomUUID(), 'admin', meta)),
    ).toMatchObject({
      status: 403,
    });
    expect(
      await failure(service.grantRole(asActor(admin, ['admin']), randomUUID(), 'pandit', meta)),
    ).toMatchObject({
      status: 404,
      code: 'USER_NOT_FOUND',
    });
  });

  it('revoke removes the role, is idempotent, and never removes customer', async () => {
    const { service, seed, asActor } = setup();
    const admin = seed('admin', ['customer', 'admin']);
    const target = seed('target', ['customer', 'pandit']);
    const actor = asActor(admin, ['admin']);
    expect(await service.revokeRole(actor, target.id, 'pandit', meta)).toEqual({
      before: ['customer', 'pandit'],
      roles: ['customer'],
    });
    expect((await service.revokeRole(actor, target.id, 'pandit', meta)).roles).toEqual([
      'customer',
    ]);
    expect(await failure(service.revokeRole(actor, target.id, 'customer', meta))).toMatchObject({
      status: 403,
      code: 'FORBIDDEN',
    });
  });

  it('a super_admin cannot remove their own super_admin role', async () => {
    const { service, seed, asActor, mem } = setup();
    const root = seed('root', ['customer', 'super_admin']);
    const err = await failure(
      service.revokeRole(asActor(root, ['super_admin']), root.id, 'super_admin', meta),
    );
    expect(err).toMatchObject({ status: 403, code: 'FORBIDDEN' });
    expect(err.message).toMatch(/own super_admin/);
    expect(await mem.users.getRoles(root.id)).toContain('super_admin');
  });

  it('another super_admin can revoke a super_admin', async () => {
    const { service, seed, asActor } = setup();
    const a = seed('a', ['customer', 'super_admin']);
    const b = seed('b', ['customer', 'super_admin']);
    expect(
      (await service.revokeRole(asActor(a, ['super_admin']), b.id, 'super_admin', meta)).roles,
    ).toEqual(['customer']);
  });
});

describe('AdminUsersService role changes are audited atomically', () => {
  it('writes exactly one audit row per grant/revoke with actor, request id and ip', async () => {
    const { service, seed, asActor, mem } = setup();
    const admin = seed('admin', ['customer', 'admin']);
    const target = seed('target');
    const actor = asActor(admin, ['admin']);
    await service.grantRole(actor, target.id, 'pandit', meta);
    expect(mem.store.audit).toEqual([
      {
        actorUserId: admin.id,
        action: 'user.role.grant',
        targetType: 'user',
        targetId: target.id,
        before: { roles: ['customer'] },
        after: { roles: ['customer', 'pandit'], granted: 'pandit' },
        requestId: 'req-1',
        ip: '203.0.113.9',
      },
    ]);
    await service.revokeRole(actor, target.id, 'pandit', { requestId: 'req-2', ip: null });
    expect(mem.store.audit).toHaveLength(2);
    expect(mem.store.audit[1]).toMatchObject({
      action: 'user.role.revoke',
      before: { roles: ['customer', 'pandit'] },
      after: { roles: ['customer'], revoked: 'pandit' },
      requestId: 'req-2',
      ip: null,
    });
  });

  it('idempotent grant and revoke are no-ops that still write one audit row each', async () => {
    const { service, seed, asActor, mem } = setup();
    const admin = seed('admin', ['customer', 'admin']);
    const target = seed('target', ['customer', 'pandit']);
    const actor = asActor(admin, ['admin']);
    expect((await service.grantRole(actor, target.id, 'pandit', meta)).roles).toEqual([
      'customer',
      'pandit',
    ]);
    await service.revokeRole(actor, target.id, 'temple_admin', meta);
    expect(mem.store.audit.map((a) => a.action)).toEqual(['user.role.grant', 'user.role.revoke']);
  });

  it('rolls the grant back when the audit insert fails, and does not mirror claims', async () => {
    const { service, seed, asActor, mem, writer } = setup();
    const admin = seed('admin', ['customer', 'admin']);
    const target = seed('target');
    mem.store.auditFault = new Error('audit down');
    await expect(
      service.grantRole(asActor(admin, ['admin']), target.id, 'pandit', meta),
    ).rejects.toThrow('audit down');
    expect(await mem.users.getRoles(target.id)).toEqual(['customer']);
    expect(mem.store.audit).toHaveLength(0);
    expect(writer.claimWrites).toEqual([]);
  });

  it('rolls the revoke back when the audit insert fails', async () => {
    const { service, seed, asActor, mem } = setup();
    const admin = seed('admin', ['customer', 'admin']);
    const target = seed('target', ['customer', 'pandit']);
    mem.store.auditFault = new Error('audit down');
    await expect(
      service.revokeRole(asActor(admin, ['admin']), target.id, 'pandit', meta),
    ).rejects.toThrow('audit down');
    expect(await mem.users.getRoles(target.id)).toEqual(['customer', 'pandit']);
    expect(mem.store.audit).toHaveLength(0);
  });

  it('writes no audit row when the target does not exist or the rules deny', async () => {
    const { service, seed, asActor, mem } = setup();
    const admin = seed('admin', ['customer', 'admin']);
    await failure(service.grantRole(asActor(admin, ['admin']), randomUUID(), 'pandit', meta));
    await failure(service.grantRole(asActor(admin, ['admin']), admin.id, 'admin', meta));
    expect(mem.store.audit).toHaveLength(0);
  });
});

describe('AdminUsersService.list', () => {
  it('returns masked PII only, never plaintext or ciphertext', async () => {
    const { service, seed, crypto } = setup();
    seed('u1', ['customer', 'pandit']);
    const user = seed('u2');
    Object.assign(user, {
      displayName: 'Asha',
      emailEnc: crypto.encrypt(PII_FIELDS.userEmail, 'asha@example.com'),
      phoneEnc: crypto.encrypt(PII_FIELDS.userPhone, '+919876543210'),
    });
    const { items } = await service.list({});
    const row = items.find((i) => i.id === user.id)!;
    expect(row).toMatchObject({
      email: 'a***@example.com',
      phone: '+91******3210',
      displayName: 'Asha',
    });
    const json = JSON.stringify(items);
    expect(json).not.toContain('asha@example.com');
    expect(json).not.toContain('9876543210');
    expect(json).not.toContain('v1:');
  });

  it('paginates newest first with a cursor and no duplicates', async () => {
    const { service, seed } = setup();
    const ids = Array.from({ length: 7 }, (_, i) => seed(`u${i}`).id);
    const seen: string[] = [];
    let cursor: string | undefined;
    let pages = 0;
    do {
      const page = await service.list({ limit: '3', cursor });
      seen.push(...page.items.map((i) => i.id));
      cursor = page.nextCursor ?? undefined;
      pages++;
    } while (cursor);
    expect(pages).toBe(3);
    expect(seen).toEqual([...ids].reverse());
  });

  it('filters by role', async () => {
    const { service, seed } = setup();
    seed('a');
    const p = seed('b', ['customer', 'pandit']);
    const { items, nextCursor } = await service.list({ role: 'pandit' });
    expect(items.map((i) => i.id)).toEqual([p.id]);
    expect(nextCursor).toBeNull();
  });

  it('rejects a tampered cursor with 400 INVALID_CURSOR', async () => {
    const { service } = setup();
    for (const cursor of ['garbage!', Buffer.from('{"ts":1}').toString('base64url')]) {
      expect(await failure(service.list({ cursor }))).toMatchObject({
        status: 400,
        code: 'INVALID_CURSOR',
      });
    }
  });
});
