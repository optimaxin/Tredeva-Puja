import type { HttpException } from '@nestjs/common';
import { lastValueFrom, of, throwError } from 'rxjs';
import { httpContext } from '../../auth/testing/http-context.js';
import { createInMemoryIdentity } from '../../users/testing/in-memory.js';
import type { AuditRepository } from '../../users/repositories/audit.repository.js';
import { AdminAuditInterceptor } from './admin-audit.interceptor.js';
import type { AuditableRequest } from './audit-context.js';

const baseReq = (over: Partial<AuditableRequest> & { method: string }) =>
  ({
    id: 'req-1',
    ip: '203.0.113.9',
    path: '/api/v1/admin/users/abc/roles/pandit',
    route: { path: '/api/v1/admin/users/:id/roles/:role' },
    user: { id: 'actor-1', firebaseUid: 'fb', roles: ['admin'] },
    ...over,
  }) as unknown as AuditableRequest;

const run = (
  interceptor: AdminAuditInterceptor,
  req: AuditableRequest,
  body: unknown = { ok: 1 },
) =>
  lastValueFrom(
    interceptor.intercept(httpContext(req as never), { handle: () => of(body) }) as ReturnType<
      typeof of
    >,
  );

describe('AdminAuditInterceptor', () => {
  it.each(['GET', 'HEAD', 'OPTIONS'])('does not audit %s', async (method) => {
    const mem = createInMemoryIdentity();
    const interceptor = new AdminAuditInterceptor(mem.audit);
    expect(await run(interceptor, baseReq({ method }))).toEqual({ ok: 1 });
    expect(mem.store.audit).toHaveLength(0);
  });

  it.each(['POST', 'PUT', 'PATCH', 'DELETE'])(
    'audits every %s with actor, request id and ip',
    async (method) => {
      const mem = createInMemoryIdentity();
      const interceptor = new AdminAuditInterceptor(mem.audit);
      const req = baseReq({ method });
      req.auditRecord = {
        action: 'user.role.grant',
        targetType: 'user',
        targetId: 'abc',
        before: { roles: ['customer'] },
        after: { roles: ['customer', 'pandit'] },
      };
      expect(await run(interceptor, req, { roles: ['customer', 'pandit'] })).toEqual({
        roles: ['customer', 'pandit'],
      });
      expect(mem.store.audit).toEqual([
        {
          actorUserId: 'actor-1',
          action: 'user.role.grant',
          targetType: 'user',
          targetId: 'abc',
          before: { roles: ['customer'] },
          after: { roles: ['customer', 'pandit'] },
          requestId: 'req-1',
          ip: '203.0.113.9',
        },
      ]);
    },
  );

  it('writes nothing when the handler already committed its audit row transactionally', async () => {
    const mem = createInMemoryIdentity();
    const req = baseReq({ method: 'PUT' });
    req.auditCommitted = true;
    expect(await run(new AdminAuditInterceptor(mem.audit), req, { roles: ['customer'] })).toEqual({
      roles: ['customer'],
    });
    expect(mem.store.audit).toHaveLength(0);
  });

  it('a committed audit never hits the repository, so a broken audit store cannot fail the request', async () => {
    const broken: AuditRepository = { insert: () => Promise.reject(new Error('db down')) };
    const req = baseReq({ method: 'DELETE' });
    req.auditCommitted = true;
    expect(await run(new AdminAuditInterceptor(broken), req)).toEqual({ ok: 1 });
  });

  it('redacts PII in before/after', async () => {
    const mem = createInMemoryIdentity();
    const req = baseReq({ method: 'PATCH' });
    req.auditRecord = {
      action: 'user.update',
      targetType: 'user',
      before: { email: 'a@b.in', phone: '+919876543210', roles: ['customer'] },
      after: { email: 'c@d.in', line1: '12 MG Road' },
    };
    await run(new AdminAuditInterceptor(mem.audit), req);
    const row = mem.store.audit[0]!;
    expect(JSON.stringify(row)).not.toMatch(/a@b\.in|c@d\.in|9876543210|MG Road/);
    expect(row.before).toMatchObject({ roles: ['customer'] });
  });

  it('writes a generic row when a handler forgot @Audit(), never silence', async () => {
    const mem = createInMemoryIdentity();
    await run(new AdminAuditInterceptor(mem.audit), baseReq({ method: 'DELETE' }));
    expect(mem.store.audit[0]).toMatchObject({
      action: 'DELETE /api/v1/admin/users/:id/roles/:role',
      targetType: 'unknown',
      before: null,
      after: null,
    });
  });

  it('does not audit failed handlers', async () => {
    const mem = createInMemoryIdentity();
    const interceptor = new AdminAuditInterceptor(mem.audit);
    const failing = interceptor.intercept(httpContext(baseReq({ method: 'PUT' }) as never), {
      handle: () => throwError(() => new Error('handler failed')),
    });
    await expect(lastValueFrom(failing as ReturnType<typeof of>)).rejects.toThrow('handler failed');
    expect(mem.store.audit).toHaveLength(0);
  });

  it('fails the request with 500 AUDIT_WRITE_FAILED if the audit row cannot be written', async () => {
    const broken: AuditRepository = { insert: () => Promise.reject(new Error('db down')) };
    const interceptor = new AdminAuditInterceptor(broken);
    try {
      await run(interceptor, baseReq({ method: 'PUT' }));
      expect.unreachable();
    } catch (e) {
      expect((e as HttpException).getStatus()).toBe(500);
      expect(((e as HttpException).getResponse() as { code: string }).code).toBe(
        'AUDIT_WRITE_FAILED',
      );
    }
  });
});
