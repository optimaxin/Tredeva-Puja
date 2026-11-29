// Handler references are only used as metadata lookups, never called unbound.
import { HttpException } from '@nestjs/common';
import { httpContext } from '../auth/testing/http-context.js';
import { seedTemple, codeOf } from './testing/fixtures.js';
import { createTemplePortalKit } from './testing/kit.js';
import { MinPortalRole, PortalWrite, type TempleScopedRequest } from './temple-scope.guard.js';

class Routes {
  read() {}
  @MinPortalRole('manager')
  export() {}
  @MinPortalRole('manager')
  @PortalWrite()
  write() {}
  @MinPortalRole('owner')
  ownerOnly() {}
}

const run = async (
  k: ReturnType<typeof createTemplePortalKit>,
  req: Partial<TempleScopedRequest>,
  handler: () => void = Routes.prototype.read,
) => {
  const r = req as TempleScopedRequest;
  const ok = await k.guard.canActivate(
    httpContext(r as unknown as Record<string, unknown>, handler, Routes),
  );
  return { ok, req: r };
};
const fail = async (p: Promise<unknown>) => {
  try {
    await p;
    return undefined;
  } catch (err) {
    const e = err as HttpException;
    return { status: e.getStatus(), code: (e.getResponse() as { code?: string }).code };
  }
};

describe('TempleScopeGuard', () => {
  it("sets the scope from the caller's own membership (never from the request)", async () => {
    const k = createTemplePortalKit();
    const A = await seedTemple(k);
    const { user } = k.portalUser(A.temple.id, 'manager');
    const { req } = await run(k, {
      user,
      params: { templeId: 'someone-elses' },
      query: { templeId: 'x' },
    });
    expect(req.templeScope).toEqual({
      templeId: A.temple.id,
      portalRole: 'manager',
      userId: user.id,
      templeStatus: 'active',
    });
  });

  it('refuses a user without the temple_admin role, without a membership, and a disabled member (403 TEMPLE_ACCESS_DENIED)', async () => {
    const k = createTemplePortalKit();
    const A = await seedTemple(k);
    const customer = k.user();
    expect(await fail(run(k, { user: customer }))).toEqual({
      status: 403,
      code: 'TEMPLE_ACCESS_DENIED',
    });
    expect(await fail(run(k, {}))).toEqual({ status: 403, code: 'TEMPLE_ACCESS_DENIED' });
    // role but no membership
    const orphan = k.portalUser(A.temple.id);
    k.portalRepo.members.delete(orphan.user.id);
    expect(await fail(run(k, { user: orphan.user }))).toEqual({
      status: 403,
      code: 'TEMPLE_ACCESS_DENIED',
    });
    // disabled
    const disabled = k.portalUser(A.temple.id);
    k.portalRepo.members.get(disabled.user.id)!.status = 'disabled';
    expect(await fail(run(k, { user: disabled.user }))).toEqual({
      status: 403,
      code: 'TEMPLE_ACCESS_DENIED',
    });
    // a staff member with every permission still has no portal
    const staff = k.user({ roles: ['customer', 'staff'] });
    expect(await fail(run(k, { user: staff }))).toEqual({
      status: 403,
      code: 'TEMPLE_ACCESS_DENIED',
    });
  });

  it('keeps a user with an unchanged temporary password out (403 PASSWORD_CHANGE_REQUIRED)', async () => {
    const k = createTemplePortalKit();
    const A = await seedTemple(k);
    const { user } = k.portalUser(A.temple.id, 'owner', { mustChangePassword: true });
    expect(await fail(run(k, { user }))).toEqual({ status: 403, code: 'PASSWORD_CHANGE_REQUIRED' });
  });

  it('the role matrix: viewer reads, manager also writes and exports, owner everything', async () => {
    const k = createTemplePortalKit();
    const A = await seedTemple(k);
    const as = (role: 'viewer' | 'manager' | 'owner') => k.portalUser(A.temple.id, role).user;
    const can = async (role: 'viewer' | 'manager' | 'owner', h: () => void) =>
      (await fail(run(k, { user: as(role) }, h))) === undefined;
    expect(await can('viewer', Routes.prototype.read)).toBe(true);
    expect(await can('viewer', Routes.prototype.export)).toBe(false);
    expect(await can('viewer', Routes.prototype.write)).toBe(false);
    expect(await can('manager', Routes.prototype.export)).toBe(true);
    expect(await can('manager', Routes.prototype.write)).toBe(true);
    expect(await can('manager', Routes.prototype.ownerOnly)).toBe(false);
    expect(await can('owner', Routes.prototype.ownerOnly)).toBe(true);
    expect(await fail(run(k, { user: as('viewer') }, Routes.prototype.write))).toEqual({
      status: 403,
      code: 'FORBIDDEN',
    });
  });

  it('a suspended temple can still be read but every write is 409 TEMPLE_SUSPENDED', async () => {
    const k = createTemplePortalKit();
    const A = await seedTemple(k);
    k.templeRepo.temples.get(A.temple.id)!.status = 'suspended';
    const { user } = k.portalUser(A.temple.id, 'owner');
    expect((await run(k, { user }, Routes.prototype.read)).req.templeScope?.templeStatus).toBe(
      'suspended',
    );
    expect((await run(k, { user }, Routes.prototype.export)).ok).toBe(true); // an export is a read
    expect(await fail(run(k, { user }, Routes.prototype.write))).toEqual({
      status: 409,
      code: 'TEMPLE_SUSPENDED',
    });
  });

  it('is read from the database on every call: disabling takes effect on the very next request', async () => {
    const k = createTemplePortalKit();
    const A = await seedTemple(k);
    const { user } = k.portalUser(A.temple.id, 'manager');
    expect((await run(k, { user })).ok).toBe(true);
    k.portalRepo.members.get(user.id)!.status = 'disabled';
    expect(await fail(run(k, { user }))).toEqual({ status: 403, code: 'TEMPLE_ACCESS_DENIED' });
    void codeOf;
  });

  it('stamps last_seen_at at most every 5 minutes', async () => {
    const k = createTemplePortalKit();
    const A = await seedTemple(k);
    const { user } = k.portalUser(A.temple.id);
    await run(k, { user });
    const first = k.portalRepo.members.get(user.id)!.lastSeenAt!;
    expect(first.getTime()).toBe(k.time.now.getTime());
    k.time.now = new Date(k.time.now.getTime() + 60_000);
    await run(k, { user });
    expect(k.portalRepo.members.get(user.id)!.lastSeenAt).toEqual(first);
    k.time.now = new Date(k.time.now.getTime() + 5 * 60_000);
    await run(k, { user });
    expect(k.portalRepo.members.get(user.id)!.lastSeenAt!.getTime()).toBe(k.time.now.getTime());
  });
});
