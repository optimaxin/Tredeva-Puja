import { randomUUID } from 'node:crypto';
import { Reflector } from '@nestjs/core';
import { PII_FIELDS } from '../../../common/crypto/pii-crypto.js';
import type { PortalRole } from '../../../db/schema/temple-portal.js';
import type { AuthUser } from '../../auth/auth.types.js';
import { ClaimsService } from '../../auth/claims.service.js';
import { FakeTokenVerifier } from '../../auth/testing/fake-token-verifier.js';
import type { KitOptions } from '../../bookings/testing/kit.js';
import { FakeFirebaseAccountAdmin } from '../../hiring/testing/fake-firebase-account-admin.js';
import { createTemplePujaKit, ADMIN_USER, META } from '../../temple-pujas/testing/kit.js';
import { TemplePortalAccountService } from '../temple-portal-account.service.js';
import { TemplePortalDecisionsService } from '../temple-portal-decisions.service.js';
import { TemplePortalExportService } from '../temple-portal-export.service.js';
import { TemplePortalJobs } from '../temple-portal-jobs.service.js';
import { TemplePortalReadService } from '../temple-portal-read.service.js';
import { TemplePortalRequestsService } from '../temple-portal-requests.service.js';
import { TemplePortalStatsService } from '../temple-portal-stats.service.js';
import { TemplePortalHandlers } from '../temple-portal.handlers.js';
import { TempleScopeGuard, type TempleScope } from '../temple-scope.guard.js';
import { InMemoryTemplePortalRepository } from './in-memory.js';

export { ADMIN_USER, META };

/** Everything the temple portal needs, wired in memory on top of the temple puja kit (one fake clock, outbox, queue, gateway). */
export function createTemplePortalKit(opts: KitOptions = {}) {
  const base = createTemplePujaKit(opts);
  const repo = new InMemoryTemplePortalRepository(
    base.identity.store,
    base.templeRepo,
    base.chadawaRepo,
    base.pujasRepo,
    base.repo,
  );
  repo.now = base.clock;

  const stats = new TemplePortalStatsService(repo, 0, base.clock);
  const read = new TemplePortalReadService(
    repo,
    base.templeRepo,
    base.chadawaRepo,
    base.settlementsRepo,
    base.invoiceStorage,
    base.clock,
  );
  const decisions = new TemplePortalDecisionsService(
    repo,
    base.chadawaRepo,
    base.pujasRepo,
    base.env,
    base.clock,
  );
  const requests = new TemplePortalRequestsService(
    repo,
    base.chadawaRepo,
    base.pujasRepo,
    base.offeringsAdmin,
    base.admin,
    base.templesAdmin,
    base.clock,
  );
  const exports = new TemplePortalExportService(repo, base.templeRepo, read, base.clock);

  const verifier = new FakeTokenVerifier();
  const claims = new ClaimsService(verifier);
  const firebase = new FakeFirebaseAccountAdmin();
  const accountEnv = { ...base.env, APP_DOMAIN: 'staging.example.com' };
  const accounts = new TemplePortalAccountService(
    repo,
    base.templeRepo,
    base.identity.users,
    base.crypto,
    firebase,
    accountEnv,
    claims,
    base.clock,
  );
  const jobs = new TemplePortalJobs(
    repo,
    base.notifications,
    base.identity.users,
    base.crypto,
    base.emailSender,
    base.refunds,
  );
  new TemplePortalHandlers(jobs).register({
    queue: base.queue,
    counted: <T>(_job: string, handler: T) => handler,
  });
  const guard = new TempleScopeGuard(new Reflector(), repo, base.clock);

  /**
   * A temple user with an active membership (no credential flow): the AuthUser as `AuthGuard` would load it, and the scope
   * `TempleScopeGuard` would set. The user has an e-mail on file so the "request decided" mail can be tested.
   */
  function portalUser(
    templeId: string,
    role: PortalRole = 'manager',
    over: Partial<AuthUser> = {},
  ) {
    const uid = `uid-${randomUUID()}`;
    const email = `${uid}@temple.example`;
    const row = base.identity.users.seedUser(uid, ['customer', 'temple_admin'], {
      displayName: 'Pt. Temple User',
      emailEnc: base.crypto.encrypt(PII_FIELDS.userEmail, email),
      emailHash: base.crypto.emailHash(email),
    });
    repo.seedMember({ userId: row.id, templeId, portalRole: role, displayName: 'Pt. Temple User' });
    const user: AuthUser = {
      id: row.id,
      firebaseUid: uid,
      roles: ['customer', 'temple_admin'],
      permissions: [],
      phoneVerified: false,
      mustChangePassword: false,
      ...over,
    };
    const scope: TempleScope = {
      templeId,
      portalRole: role,
      userId: row.id,
      templeStatus: 'active',
    };
    return { user, scope, email };
  }

  const advance = async (ms: number) => {
    base.time.now = new Date(base.time.now.getTime() + ms);
    await base.pump();
  };

  return {
    ...base,
    portalRepo: repo,
    stats,
    read,
    decisions,
    requests,
    exports,
    verifier,
    claims,
    firebase,
    accounts,
    jobs,
    guard,
    portalUser,
    advance,
  };
}
export type TemplePortalKit = ReturnType<typeof createTemplePortalKit>;
