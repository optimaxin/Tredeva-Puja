import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { configureApp } from '../src/app.setup.js';
import { ENV } from '../src/config/config.module.js';
import { validateEnv } from '../src/config/env.js';
import { FakeTokenVerifier } from '../src/modules/auth/testing/fake-token-verifier.js';
import { CLAIMS_WRITER, TOKEN_VERIFIER } from '../src/modules/auth/token-verifier.js';
import { InMemoryFileStorage } from '../src/modules/pandits/storage/in-memory-file-storage.js';
import { PRIVATE_FILE_STORAGE } from '../src/modules/pandits/storage/private-file-storage.js';
import { PANDITS_REPOSITORY } from '../src/modules/pandits/repositories/pandits.repository.js';
import { TRAINING_REPOSITORY } from '../src/modules/pandits/repositories/training.repository.js';
import { createInMemoryPandits } from '../src/modules/pandits/testing/in-memory.js';
import { JPEG } from '../src/modules/pandits/testing/kit.js';
import { STAFF_REPOSITORY } from '../src/modules/staff/repositories/staff.repository.js';
import { InMemoryStaffRepository } from '../src/modules/staff/testing/in-memory.js';
import { ADDRESSES_REPOSITORY } from '../src/modules/users/repositories/addresses.repository.js';
import { AUDIT_REPOSITORY } from '../src/modules/users/repositories/audit.repository.js';
import { FAMILY_MEMBERS_REPOSITORY } from '../src/modules/users/repositories/family-members.repository.js';
import { USERS_REPOSITORY } from '../src/modules/users/repositories/users.repository.js';
import { createInMemoryIdentity } from '../src/modules/users/testing/in-memory.js';

// Production wiring (configureApp, global guards incl. PermissionsGuard, filters, throttler) with a
// fake Firebase verifier and in-memory repositories. Covers the staff / feature-permission journeys.

const API = '/api/v1';
const ALL = [
  'pandits.view',
  'pandits.documents',
  'pandits.review',
  'pandits.approve',
  'pandits.manage',
  'training.manage',
  'policies.manage',
  'users.view',
];

interface Harness {
  app: INestApplication;
  server: ReturnType<INestApplication['getHttpServer']>;
  verifier: FakeTokenVerifier;
  identity: ReturnType<typeof createInMemoryIdentity>;
  mem: ReturnType<typeof createInMemoryPandits>;
  storage: InMemoryFileStorage;
}

async function boot(): Promise<Harness> {
  const env = validateEnv({
    APP_ENV: 'dev',
    NODE_ENV: 'test',
    LOG_LEVEL: 'silent',
    RATE_LIMIT_MAX: '100000',
  });
  const verifier = new FakeTokenVerifier();
  const identity = createInMemoryIdentity();
  const mem = createInMemoryPandits(identity.store);
  const storage = new InMemoryFileStorage();
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(ENV)
    .useValue(env)
    .overrideProvider(TOKEN_VERIFIER)
    .useValue(verifier)
    .overrideProvider(CLAIMS_WRITER)
    .useValue(verifier)
    .overrideProvider(USERS_REPOSITORY)
    .useValue(identity.users)
    .overrideProvider(ADDRESSES_REPOSITORY)
    .useValue(identity.addresses)
    .overrideProvider(FAMILY_MEMBERS_REPOSITORY)
    .useValue(identity.familyMembers)
    .overrideProvider(AUDIT_REPOSITORY)
    .useValue(identity.audit)
    .overrideProvider(PANDITS_REPOSITORY)
    .useValue(mem.pandits)
    .overrideProvider(TRAINING_REPOSITORY)
    .useValue(mem.training)
    .overrideProvider(STAFF_REPOSITORY)
    .useValue(new InMemoryStaffRepository(identity.store))
    .overrideProvider(PRIVATE_FILE_STORAGE)
    .useValue(storage)
    .compile();
  const app = moduleRef.createNestApplication({ bufferLogs: true });
  await configureApp(app, env);
  return { app, server: app.getHttpServer(), verifier, identity, mem, storage };
}

let ip = 0;
const freshIp = () => `10.3.${Math.floor(ip / 250)}.${(ip++ % 250) + 1}`;
const bearer = (t: string) => ({ Authorization: `Bearer ${t}` });
const NIL = '00000000-0000-4000-8000-000000000000';

describe('Staff panel: feature-based access (e2e)', () => {
  let h: Harness;
  let seq = 0;

  beforeAll(async () => {
    h = await boot();
  });
  afterAll(() => h.app.close());

  const call = (
    method: 'get' | 'post' | 'put' | 'patch' | 'delete',
    path: string,
    token: string,
    body?: object,
  ) => {
    const req = request(h.server)
      [method](`${API}${path}`)
      .set(bearer(token))
      .set('X-Forwarded-For', freshIp());
    return body ? req.send(body) : req;
  };

  /** A user who signed in through POST /auth/session (so their email is on file and hashed). */
  async function signUp(label: string, phoneVerified = true) {
    const uid = `${label}-${++seq}`;
    const email = `${uid}@example.com`;
    h.verifier.issue(`tok-${uid}`, {
      uid,
      phoneVerified,
      phoneNumber: phoneVerified ? '+919876543210' : undefined,
      email,
    });
    const res = await call('post', '/auth/session', `tok-${uid}`).expect(200);
    return { token: `tok-${uid}`, id: (res.body as { id: string }).id, uid, email };
  }

  function admin(roles: ('admin' | 'super_admin')[] = ['admin']) {
    const uid = `admin-${++seq}`;
    const u = h.identity.users.seedUser(uid, ['customer', ...roles]);
    h.verifier.issue(`tok-${uid}`, { uid });
    return { token: `tok-${uid}`, id: u.id };
  }

  /** An existing user made staff the real way: through POST /admin/staff. */
  async function makeStaff(adm: { token: string }, permissions: string[], label = 'staff') {
    const person = await signUp(label);
    await call('post', '/admin/staff', adm.token, { email: person.email, permissions }).expect(201);
    return person;
  }

  /** A submitted application with one uploaded photo, for the document and transition routes. */
  async function submittedApplicant() {
    const u = await signUp('applicant');
    await call('post', '/pandit/application', u.token).expect(201);
    await request(h.server)
      .put(`${API}/pandit/application/documents/photo`)
      .set(bearer(u.token))
      .set('X-Forwarded-For', freshIp())
      .set('Content-Type', 'image/jpeg')
      .send(JPEG)
      .expect(201);
    const rec = h.mem.store.profiles.find((p) => p.userId === u.id)!;
    rec.status = 'documents_submitted';
    rec.submittedAt = new Date();
    const doc = h.mem.store.documents.find((d) => d.panditId === rec.id)!;
    return { user: u, panditId: rec.id, docId: doc.id };
  }

  describe('a staff member with only pandits.view', () => {
    it('can read the queue but is refused everything else, with the missing feature named', async () => {
      const adm = admin();
      const staff = await makeStaff(adm, ['pandits.view']);
      const { panditId, docId } = await submittedApplicant();

      expect((await call('get', '/admin/pandits', staff.token)).status).toBe(200);
      expect((await call('get', '/admin/pandits/counts', staff.token)).status).toBe(200);
      expect((await call('get', `/admin/pandits/${panditId}`, staff.token)).status).toBe(200);

      const url = await call(
        'get',
        `/admin/pandits/${panditId}/documents/${docId}/url`,
        staff.token,
      );
      expect(url.status).toBe(403);
      expect(url.body.error).toMatchObject({
        code: 'FORBIDDEN',
        details: { required: ['pandits.view', 'pandits.documents'] },
      });
      expect(JSON.stringify(url.body)).not.toContain('http');

      const approve = await call('post', `/admin/pandits/${panditId}/transitions`, staff.token, {
        action: 'approve',
      });
      expect(approve.status).toBe(403);
      expect(approve.body.error).toMatchObject({
        code: 'FORBIDDEN',
        details: { required: ['pandits.approve'] },
      });

      const review = await call(
        'patch',
        `/admin/pandits/${panditId}/documents/${docId}`,
        staff.token,
        { review: 'accepted' },
      );
      expect(review.status).toBe(403);
      const bank = await call('put', `/admin/pandits/${panditId}/bank/status`, staff.token, {
        status: 'verified',
      });
      expect(bank.status).toBe(403);

      expect((await call('get', '/admin/users', staff.token)).status).toBe(403);
      expect((await call('get', '/admin/training/modules', staff.token)).status).toBe(403);
      expect((await call('get', '/admin/policies', staff.token)).status).toBe(403);
      // The application did not move.
      expect(h.mem.store.profiles.find((p) => p.id === panditId)?.status).toBe(
        'documents_submitted',
      );
    });

    it('sees exactly its own features in /admin/permissions and /me', async () => {
      const adm = admin();
      const staff = await makeStaff(adm, ['pandits.view', 'users.view']);
      expect((await call('get', '/admin/permissions', staff.token)).body).toEqual({
        permissions: ['pandits.view', 'users.view'],
      });
      const me = await call('get', '/me', staff.token).expect(200);
      expect(me.body.roles).toEqual(['customer', 'staff']);
      expect(me.body.permissions).toEqual(['pandits.view', 'users.view']);
    });
  });

  describe('staff can never manage staff or roles', () => {
    it('even with EVERY feature ticked: /admin/staff* and role changes are 403', async () => {
      const adm = admin();
      const staff = await makeStaff(adm, ALL);
      const other = await signUp('other');
      for (const [method, path, body] of [
        ['get', '/admin/staff', undefined],
        ['post', '/admin/staff', { email: other.email, permissions: [] }],
        ['put', `/admin/staff/${staff.id}/permissions`, { permissions: ALL }],
        ['delete', `/admin/staff/${staff.id}`, undefined],
        ['put', `/admin/users/${other.id}/roles/pandit`, undefined],
        ['delete', `/admin/users/${other.id}/roles/pandit`, undefined],
        ['put', `/admin/users/${other.id}/roles/admin`, undefined],
      ] as const) {
        const res = await call(method, path, staff.token, body);
        expect(res.status, `${method} ${path}`).toBe(403);
        expect(res.body.error.code).toBe('FORBIDDEN');
      }
      expect(await h.identity.users.getRoles(other.id)).toEqual(['customer']);
      // They also cannot promote themselves.
      expect((await call('put', `/admin/users/${staff.id}/roles/admin`, staff.token)).status).toBe(
        403,
      );
      expect(await h.identity.users.getRoles(staff.id)).toEqual(['customer', 'staff']);
    });

    it('customers and pandits get 403 on /admin/permissions', async () => {
      const u = await signUp('cust');
      expect((await call('get', '/admin/permissions', u.token)).status).toBe(403);
    });

    it('the staff role cannot be granted or revoked through the generic role endpoint', async () => {
      const root = admin(['super_admin']);
      const person = await signUp('target');
      const res = await call('put', `/admin/users/${person.id}/roles/staff`, root.token);
      expect(res.status).toBe(403);
      expect(res.body.error.message).toMatch(/\/admin\/staff/);
      expect(
        (await call('delete', `/admin/users/${person.id}/roles/staff`, root.token)).status,
      ).toBe(403);
    });
  });

  describe('admin manages staff', () => {
    it('add, edit, list, remove: changes apply on the very next request', async () => {
      const adm = admin();
      const person = await signUp('journey');

      const added = await call('post', '/admin/staff', adm.token, {
        email: person.email.toUpperCase(),
        permissions: ['pandits.view'],
      });
      expect(added.status).toBe(201);
      expect(added.body).toMatchObject({ userId: person.id, permissions: ['pandits.view'] });
      expect(added.body.email).toMatch(/\*/);
      expect(added.headers['cache-control']).toBe('no-store');

      expect((await call('get', '/admin/pandits', person.token)).status).toBe(200);
      expect((await call('get', '/admin/users', person.token)).status).toBe(403);

      // Tick a feature: usable immediately (no new token needed).
      const edited = await call('put', `/admin/staff/${person.id}/permissions`, adm.token, {
        permissions: ['pandits.view', 'users.view'],
      });
      expect(edited.status).toBe(200);
      expect(edited.body.permissions).toEqual(['pandits.view', 'users.view']);
      expect((await call('get', '/admin/users', person.token)).status).toBe(200);

      // Untick it: refused on the very next call.
      await call('put', `/admin/staff/${person.id}/permissions`, adm.token, {
        permissions: ['pandits.view'],
      }).expect(200);
      expect((await call('get', '/admin/users', person.token)).status).toBe(403);

      const list = await call('get', '/admin/staff', adm.token).expect(200);
      expect(list.body.items.map((m: { userId: string }) => m.userId)).toContain(person.id);

      // Remove: every admin route is closed to them again, the account itself survives.
      await call('delete', `/admin/staff/${person.id}`, adm.token).expect(204);
      expect((await call('get', '/admin/pandits', person.token)).status).toBe(403);
      expect((await call('get', '/admin/permissions', person.token)).status).toBe(403);
      const me = await call('get', '/me', person.token).expect(200);
      expect(me.body).toMatchObject({ roles: ['customer'], permissions: [] });
      expect(
        (await call('get', '/admin/staff', adm.token)).body.items.map(
          (m: { userId: string }) => m.userId,
        ),
      ).not.toContain(person.id);
    });

    it('writes an audit row for every staff change, with the admin as actor', async () => {
      const adm = admin();
      const person = await signUp('audited');
      const before = h.identity.store.audit.length;
      await call('post', '/admin/staff', adm.token, {
        email: person.email,
        permissions: ['users.view'],
      }).expect(201);
      await call('put', `/admin/staff/${person.id}/permissions`, adm.token, {
        permissions: [],
      }).expect(200);
      await call('delete', `/admin/staff/${person.id}`, adm.token).expect(204);
      const rows = h.identity.store.audit.slice(before);
      expect(rows.map((r) => r.action)).toEqual([
        'staff.add',
        'staff.permissions.set',
        'staff.remove',
      ]);
      for (const r of rows) {
        expect(r.actorUserId).toBe(adm.id);
        expect(r.targetId).toBe(person.id);
      }
    });

    it('validates input and reports the right conflicts', async () => {
      const adm = admin();
      const person = await signUp('conf');

      // 400: permission set breaks the pandits.view rule, unknown feature, unknown key, bad email
      for (const body of [
        { email: person.email, permissions: ['pandits.approve'] },
        { email: person.email, permissions: ['root'] },
        { email: person.email, permissions: [], role: 'admin' },
        { email: 'nope', permissions: [] },
        { permissions: [] },
      ]) {
        const res = await call('post', '/admin/staff', adm.token, body);
        expect(res.status, JSON.stringify(body)).toBe(400);
        expect(res.body.error.code).toBe('VALIDATION_ERROR');
      }
      expect(
        (
          await call('post', '/admin/staff', adm.token, {
            email: 'ghost@example.com',
            permissions: [],
          })
        ).body.error.code,
      ).toBe('USER_NOT_FOUND');

      await call('post', '/admin/staff', adm.token, {
        email: person.email,
        permissions: [],
      }).expect(201);
      expect(
        (await call('post', '/admin/staff', adm.token, { email: person.email, permissions: [] }))
          .body.error.code,
      ).toBe('ALREADY_STAFF');

      // 409 ALREADY_ADMIN for a real admin who signed in with an email
      const boss = await signUp('boss');
      await h.identity.users.grantRole(boss.id, 'admin', adm.id);
      expect(
        (await call('post', '/admin/staff', adm.token, { email: boss.email, permissions: [] })).body
          .error.code,
      ).toBe('ALREADY_ADMIN');

      expect(
        (await call('put', `/admin/staff/${NIL}/permissions`, adm.token, { permissions: [] })).body
          .error.code,
      ).toBe('STAFF_NOT_FOUND');
      expect((await call('delete', `/admin/staff/${NIL}`, adm.token)).body.error.code).toBe(
        'STAFF_NOT_FOUND',
      );
      expect(
        (await call('put', '/admin/staff/not-a-uuid/permissions', adm.token, { permissions: [] }))
          .status,
      ).toBe(400);
      expect((await call('get', '/admin/staff?cursor=garbage', adm.token)).body.error.code).toBe(
        'INVALID_CURSOR',
      );
    });

    it('every /admin/staff route is default-deny without a token', async () => {
      for (const [method, path] of [
        ['get', '/admin/staff'],
        ['post', '/admin/staff'],
        ['put', `/admin/staff/${NIL}/permissions`],
        ['delete', `/admin/staff/${NIL}`],
        ['get', '/admin/permissions'],
        ['get', '/admin/training/modules'],
        ['post', '/admin/training/modules'],
        ['patch', `/admin/training/modules/${NIL}`],
        ['delete', `/admin/training/modules/${NIL}`],
        ['get', '/admin/policies'],
        ['post', '/admin/policies'],
      ] as const) {
        const res = await request(h.server)
          [method](`${API}${path}`)
          .set('X-Forwarded-For', freshIp());
        expect(res.status, `${method} ${path}`).toBe(401);
      }
    });
  });

  describe('staff actions are audited under the staff member', () => {
    it('a reviewer requests changes; an approver is refused review actions', async () => {
      const adm = admin();
      const reviewer = await makeStaff(adm, ['pandits.view', 'pandits.review'], 'reviewer');
      const approver = await makeStaff(adm, ['pandits.view', 'pandits.approve'], 'approver');
      const { panditId } = await submittedApplicant();

      const before = h.identity.store.audit.length;
      const res = await call('post', `/admin/pandits/${panditId}/transitions`, reviewer.token, {
        action: 'request_changes',
        note: 'Please upload a clearer photo',
      });
      expect(res.status).toBe(200);
      expect(res.body.status).toBe('pending');
      expect(h.identity.store.audit.slice(before).some((r) => r.actorUserId === reviewer.id)).toBe(
        true,
      );

      const refused = await call('post', `/admin/pandits/${panditId}/transitions`, approver.token, {
        action: 'reject',
        note: 'no',
      });
      expect(refused.status).toBe(403);
      expect(refused.body.error.details).toEqual({ required: ['pandits.review'] });
    });

    it('opening a KYC document needs pandits.documents and is audited as a view by that staff member', async () => {
      const adm = admin();
      const viewer = await makeStaff(adm, ['pandits.view', 'pandits.documents'], 'docs');
      const { panditId, docId } = await submittedApplicant();
      const before = h.identity.store.audit.length;
      const res = await call(
        'get',
        `/admin/pandits/${panditId}/documents/${docId}/url`,
        viewer.token,
      );
      expect(res.status).toBe(200);
      expect(res.body.url).toEqual(expect.any(String));
      const rows = h.identity.store.audit
        .slice(before)
        .filter((r) => r.action === 'pandit.document.view');
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ actorUserId: viewer.id, targetId: docId });
    });
  });

  describe('training and policy admin (training.manage / policies.manage)', () => {
    const quiz = [
      {
        id: 'q1',
        text: { en: 'Is punctuality important?' },
        options: [{ en: 'Yes' }, { en: 'No' }],
        correctIndex: 0,
      },
    ];

    it('a training manager creates, edits and retires a module; pandits never see the answers', async () => {
      const adm = admin();
      const trainer = await makeStaff(adm, ['training.manage'], 'trainer');

      const created = await call('post', '/admin/training/modules', trainer.token, {
        slug: 'punctuality',
        titleEn: 'Punctuality',
        videoUrl: 'https://videos.example.com/p.mp4',
        quiz,
      });
      expect(created.status).toBe(201);
      expect(created.body.quiz[0].correctIndex).toBe(0);

      expect(
        (
          await call('post', '/admin/training/modules', trainer.token, {
            slug: 'punctuality',
            titleEn: 'x',
            videoUrl: 'https://v.example.com/x.mp4',
          })
        ).body.error.code,
      ).toBe('SLUG_TAKEN');
      expect(
        (
          await call('post', '/admin/training/modules', trainer.token, {
            slug: 'bad-quiz',
            titleEn: 'x',
            videoUrl: 'https://v.example.com/x.mp4',
            quiz: [{ ...quiz[0], correctIndex: 5 }],
          })
        ).status,
      ).toBe(400);

      const list = await call('get', '/admin/training/modules', trainer.token).expect(200);
      expect(list.body.items).toHaveLength(1);

      // A pandit applicant sees the module without the answers.
      const pandit = await signUp('trainee');
      await call('post', '/pandit/application', pandit.token).expect(201);
      const quizView = await call(
        'get',
        `/pandit/training/modules/${created.body.id}/quiz`,
        pandit.token,
      ).expect(200);
      expect(JSON.stringify(quizView.body)).not.toContain('correctIndex');

      const patched = await call(
        'patch',
        `/admin/training/modules/${created.body.id}`,
        trainer.token,
        { titleEn: 'Being on time', passPercent: 90 },
      );
      expect(patched.body).toMatchObject({
        titleEn: 'Being on time',
        passPercent: 90,
        slug: 'punctuality',
      });
      expect(
        (await call('patch', `/admin/training/modules/${created.body.id}`, trainer.token, {}))
          .status,
      ).toBe(400);

      await call('delete', `/admin/training/modules/${created.body.id}`, trainer.token).expect(204);
      expect((await call('get', '/admin/training/modules', trainer.token)).body.items).toHaveLength(
        0,
      );
      expect(
        (await call('delete', `/admin/training/modules/${created.body.id}`, trainer.token)).body
          .error.code,
      ).toBe('MODULE_NOT_FOUND');

      // The trainer has no say over policies or pandits.
      expect((await call('get', '/admin/policies', trainer.token)).status).toBe(403);
      expect((await call('get', '/admin/pandits', trainer.token)).status).toBe(403);
    });

    it('a policy manager publishes versions; a trainer cannot', async () => {
      const adm = admin();
      const legal = await makeStaff(adm, ['policies.manage'], 'legal');
      const v1 = await call('post', '/admin/policies', legal.token, {
        kind: 'code_of_conduct',
        titleEn: 'Code of conduct',
        bodyEn: 'Be respectful.',
      });
      expect(v1.status).toBe(201);
      expect(v1.body.version).toBe(1);
      const v2 = await call('post', '/admin/policies', legal.token, {
        kind: 'code_of_conduct',
        titleEn: 'Code of conduct',
        bodyEn: 'Be respectful and punctual.',
      });
      expect(v2.body.version).toBe(2);
      expect(
        (
          await call('post', '/admin/policies', legal.token, {
            kind: 'unknown',
            titleEn: 'x',
            bodyEn: 'y',
          })
        ).status,
      ).toBe(400);
      const list = await call('get', '/admin/policies', legal.token).expect(200);
      expect(list.body.items.map((p: { version: number }) => p.version)).toEqual([2, 1]);

      // An admin always can.
      expect((await call('get', '/admin/policies', adm.token)).status).toBe(200);
      const trainer = await makeStaff(adm, ['training.manage'], 'trainer2');
      expect(
        (
          await call('post', '/admin/policies', trainer.token, {
            kind: 'privacy',
            titleEn: 'P',
            bodyEn: 'B',
          })
        ).status,
      ).toBe(403);
    });
  });

  describe('admins keep everything', () => {
    it('an admin passes every permission check and sees all features in /me', async () => {
      const adm = admin();
      const me = await call('get', '/me', adm.token).expect(200);
      expect(me.body.permissions).toEqual(ALL);
      for (const path of [
        '/admin/pandits',
        '/admin/pandits/counts',
        '/admin/users',
        '/admin/training/modules',
        '/admin/policies',
        '/admin/staff',
        '/admin/permissions',
      ]) {
        expect((await call('get', path, adm.token)).status, path).toBe(200);
      }
    });

    it('a customer sees no permissions', async () => {
      const u = await signUp('plain');
      expect((await call('get', '/me', u.token)).body.permissions).toEqual([]);
    });
  });
});
